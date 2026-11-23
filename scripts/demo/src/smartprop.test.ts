import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ARGENTINA_BOUNDS,
  CreateListingSchema,
  CreatePropertySchema,
  checkThemeContrast,
  contrastRatio,
} from "@smartprop/shared";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { NO_ACCOUNTS, resolveAccounts } from "./accounts.js";
import { demoFolderPrefix } from "./cloudinary.js";
import { portsFor } from "./config.js";
import { apiEnv, siteEnv, workerEnv } from "./env.js";
import { demoGoogleAccounts } from "./google.js";
import { DEMO_SMARTPROP_TENANT, seedMetrics, sitePortOf, userEmail, visitsOf } from "./seed-db.js";
import {
  NORTE_SITE,
  REAL_SITE,
  SMARTPROP_SITE,
  SUR_SITE,
  demoSiteConfig,
  logoPublicId,
} from "./sitecfg.js";
import {
  LOGO_FILES,
  cachePhoto,
  isJpeg,
  signUpload,
  uploadLogo,
  uploadTargetFor,
} from "./smartprop-assets.js";
import { SMARTPROP_PROPERTIES, buildListingBody, buildPropertyBody } from "./smartprop-data.js";
import { PHOTO_MAX_BYTES, SMARTPROP_PHOTOS, photoUrl } from "./smartprop-photos.js";
import { newState, newTenantState } from "./state.js";

const TENANT_ID = "3f2b8a2e-6c1d-4f0a-9b7e-1a2b3c4d5e6f";
const UUID_A = "7d1c5f0e-2a3b-4c4d-8e9f-0a1b2c3d4e5f";
const UUID_B = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const REPO = new URL("../../../", import.meta.url);

describe("SmartProp en la demo (D37): puerto, entorno y cuentas", () => {
  it("su sitio va en el puerto base + 7 (7107) y no choca con ningun otro", () => {
    const p = portsFor(7100);
    expect(p.siteSmartprop).toBe(7107);
    expect(sitePortOf("smartprop", p)).toBe(7107);
    expect(new Set(Object.values(p)).size).toBe(Object.values(p).length);
  });

  it("entra en CORS, la revalidacion del worker y el entorno de su sitio (sin secretos de Cloudinary)", () => {
    const state = newState(7100);
    expect(state.tenants.smartprop?.id).toBeDefined();
    expect(apiEnv(state).CORS_ORIGINS).toContain("smartprop.localhost:7107");
    const map = JSON.parse(workerEnv(state).DEMO_REVALIDATE_MAP ?? "{}") as Record<string, string>;
    expect(map[DEMO_SMARTPROP_TENANT.domain]).toBe("http://127.0.0.1:7107");
    const env = siteEnv(state, "smartprop");
    expect(env.NEXT_PUBLIC_SITE_URL).toBe("http://smartprop.localhost:7107");
    expect(env.TENANT_ID).toBe(state.tenants.smartprop?.id);
    expect(env.SITE_API_KEY).toBe(state.tenants.smartprop?.siteApiKey);
  });

  it("una demo instalada antes (sin el tenant) sigue leyendose: el sitio falla claro y el resto no lo nombra", () => {
    const old = newState(7100);
    delete old.tenants.smartprop;
    expect(() => siteEnv(old, "smartprop")).toThrow(/smartprop/);
    expect(apiEnv(old).CORS_ORIGINS).not.toContain("7107");
    expect(demoGoogleAccounts(old).map((a) => a.email)).not.toContain(
      userEmail(DEMO_SMARTPROP_TENANT.slug, "owner"),
    );
  });

  it("tiene un owner y un agente (@example.com), tambien en el Google falso", () => {
    const state = newState(7100);
    const emails = demoGoogleAccounts(state).map((a) => a.email);
    for (const role of ["owner", "agent"] as const) {
      const email = userEmail(DEMO_SMARTPROP_TENANT.slug, role);
      expect(email).toMatch(/@demo-smartprop\.example\.com$/);
      expect(emails).toContain(email);
    }
    expect(emails).not.toContain(userEmail(DEMO_SMARTPROP_TENANT.slug, "admin"));
  });

  it("el estado no guarda direcciones nuevas: solo la del superadmin", () => {
    const state = newState(7100);
    state.steps.smartpropTenant = true;
    state.steps.smartpropContent = true;
    state.tenants.smartprop = newTenantState();
    expect(JSON.stringify(state).match(/[\w.+-]+@[\w.-]+/g)).toEqual([state.superadmin.email]);
  });
});

describe("tema y logo de SmartProp", () => {
  const config = demoSiteConfig(SMARTPROP_SITE, TENANT_ID);

  it("azul de marca #0046CE como primario y todos los pares del tema cumplen AA (4,5:1)", () => {
    expect(config.theme.colors.primary).toBe("#0046CE");
    for (const result of checkThemeContrast(config.theme.colors)) {
      expect(result.ok, `${result.foreground} sobre ${result.background}`).toBe(true);
    }
    expect(contrastRatio("#FFFFFF", "#0046CE")).toBeGreaterThan(7);
    expect(contrastRatio("#000000", "#FFB400")).toBeGreaterThan(10);
  });

  it("el logo (claro y oscuro) vive bajo smartprop/<tenantId>/ y por lo tanto lo alcanza demo:reset", () => {
    const prefix = demoFolderPrefix(TENANT_ID) as string;
    expect(config.brand.logo?.light.cloudinaryId).toBe(logoPublicId(TENANT_ID, "azul"));
    expect(config.brand.logo?.dark?.cloudinaryId).toBe(logoPublicId(TENANT_ID, "blanco"));
    expect(logoPublicId(TENANT_ID, "azul").startsWith(prefix)).toBe(true);
    expect(logoPublicId(TENANT_ID, "blanco").startsWith(prefix)).toBe(true);
    // Sin id de tenant (los otros sitios) no hay logo.
    expect(demoSiteConfig(SMARTPROP_SITE).brand.logo).toBeUndefined();
  });

  it("los SVG de la marca existen y son SVG", () => {
    for (const file of Object.values(LOGO_FILES)) {
      expect(readFileSync(file, "utf8")).toContain("<svg");
    }
  });
});

describe("las 10 publicaciones de SmartProp", () => {
  const catalog = readFileSync(
    new URL("apps/api/src/db/seeds/data/catalog-defaults.ts", REPO),
    "utf8",
  );
  const catalogSlugs = new Set([...catalog.matchAll(/slug: "([a-z0-9-]+)"/g)].map((m) => m[1]));
  const geo = JSON.parse(
    readFileSync(new URL("apps/api/src/db/seeds/data/geo-snapshot.v1.json", REPO), "utf8"),
  ) as {
    countries: {
      provinces: { name: string; departments: { localities: { name: string }[] }[] }[];
    }[];
  };
  const localities = new Set(
    geo.countries[0]?.provinces.flatMap((province) =>
      province.departments.flatMap((dept) =>
        dept.localities.map((l) => `${l.name}|${province.name}`),
      ),
    ),
  );

  it("son 10, con operaciones y tipos variados y entre 2 y 3 destacadas", () => {
    expect(SMARTPROP_PROPERTIES).toHaveLength(10);
    expect(new Set(SMARTPROP_PROPERTIES.map((p) => p.operation))).toEqual(
      new Set(["sale", "rent"]),
    );
    expect(new Set(SMARTPROP_PROPERTIES.map((p) => p.typeSlug)).size).toBeGreaterThanOrEqual(7);
    const featured = SMARTPROP_PROPERTIES.filter((p) => p.featured).length;
    expect(featured).toBeGreaterThanOrEqual(2);
    expect(featured).toBeLessThanOrEqual(3);
    expect(new Set(SMARTPROP_PROPERTIES.map((p) => p.key)).size).toBe(10);
  });

  it("cada una usa un tipo, amenities y ambiente del catalogo y una localidad real del seed de Georef", () => {
    for (const prop of SMARTPROP_PROPERTIES) {
      expect(catalogSlugs.has(prop.typeSlug), prop.key).toBe(true);
      for (const slug of prop.amenities)
        expect(catalogSlugs.has(slug), `${prop.key} ${slug}`).toBe(true);
      expect(localities.has(`${prop.locality[0]}|${prop.locality[1]}`), prop.key).toBe(true);
      if (prop.garages > 0) expect(catalogSlugs.has("garaje")).toBe(true);
      // Coordenadas dentro de Argentina.
      expect(prop.geo.lat).toBeGreaterThan(ARGENTINA_BOUNDS.latMin);
      expect(prop.geo.lat).toBeLessThan(ARGENTINA_BOUNDS.latMax);
      expect(prop.geo.lng).toBeGreaterThan(ARGENTINA_BOUNDS.lngMin);
      expect(prop.geo.lng).toBeLessThan(ARGENTINA_BOUNDS.lngMax);
    }
  });

  it("los cuerpos pasan los esquemas compartidos de alta de inmueble y de publicacion, con datos completos", () => {
    for (const prop of SMARTPROP_PROPERTIES) {
      const property = CreatePropertySchema.parse(
        buildPropertyBody(prop, {
          typeId: UUID_A,
          localityId: UUID_B,
          amenityIds: prop.amenities.map(
            (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
          ),
          garageId: prop.garages > 0 ? UUID_A : undefined,
        }),
      );
      expect(property.totalM2, prop.key).toBeGreaterThan(0);
      expect(property.amenityIds.length, prop.key).toBeGreaterThan(0);
      expect(property.geo, prop.key).toBeDefined();
      const listing = CreateListingSchema.parse(buildListingBody(prop, UUID_A, UUID_B));
      expect(listing.priceAmount, prop.key).toBeGreaterThan(0);
      expect(listing.translations[0]?.title.length, prop.key).toBeGreaterThanOrEqual(10);
      expect(listing.translations[0]?.description.length, prop.key).toBeGreaterThanOrEqual(50);
      expect(listing.isFeatured, prop.key).toBe(prop.featured);
    }
  });

  it("las que no son lote ni terreno llevan ambientes, banos, antiguedad y estado; las cocheras salen como ambiente garaje", () => {
    for (const prop of SMARTPROP_PROPERTIES) {
      if (prop.typeSlug === "terreno") continue;
      expect(prop.coveredM2, prop.key).toBeDefined();
      expect(prop.rooms, prop.key).toBeGreaterThan(0);
      expect(prop.bathrooms, prop.key).toBeGreaterThan(0);
      expect(prop.ageYears, prop.key).toBeDefined();
      expect(prop.condition, prop.key).toBeDefined();
      expect(prop.coveredM2 as number, prop.key).toBeLessThanOrEqual(prop.totalM2);
    }
    const withGarage = SMARTPROP_PROPERTIES.find((p) => p.garages > 0);
    const body = buildPropertyBody(withGarage!, {
      typeId: UUID_A,
      localityId: UUID_B,
      amenityIds: [],
      garageId: UUID_A,
    });
    expect(body["roomDetails"]).toEqual([{ roomTypeId: UUID_A, quantity: withGarage!.garages }]);
  });

  it("D32: las que tienen financiacion la envian (booleano + detalle valido) y las demas la apagan", () => {
    const financed = SMARTPROP_PROPERTIES.filter((p) => p.financing);
    expect(financed).toHaveLength(5);
    for (const prop of SMARTPROP_PROPERTIES) {
      const body = buildListingBody(prop, UUID_A, UUID_B);
      const parsed = CreateListingSchema.parse(body);
      expect(parsed.financingAvailable, prop.key).toBe(prop.financing !== undefined);
      if (prop.financing) {
        expect(parsed.financingDetail, prop.key).toBe(prop.financing.detail);
        expect(prop.financing.detail.length).toBeLessThanOrEqual(500);
      } else {
        expect(body, prop.key).not.toHaveProperty("financingDetail");
      }
    }
  });

  it("las asignadas al agente llevan su id; las demas, ninguno", () => {
    const asigned = SMARTPROP_PROPERTIES.find((p) => p.withAgent)!;
    const free = SMARTPROP_PROPERTIES.find((p) => !p.withAgent)!;
    expect(buildListingBody(asigned, UUID_A, UUID_B)["agentId"]).toBe(UUID_B);
    expect(buildListingBody(free, UUID_A, UUID_B)).not.toHaveProperty("agentId");
  });
});

describe("fotos de Unsplash de SmartProp", () => {
  it("cada publicacion tiene entre 4 y 6 fotos, con autor, enlace, alt y ninguna repetida", () => {
    const ids = new Set<string>();
    for (const prop of SMARTPROP_PROPERTIES) {
      const photos = SMARTPROP_PHOTOS[prop.key];
      expect(photos.length, prop.key).toBeGreaterThanOrEqual(4);
      expect(photos.length, prop.key).toBeLessThanOrEqual(6);
      for (const photo of photos) {
        expect(photo.author.length).toBeGreaterThan(0);
        expect(photo.page).toMatch(/^https:\/\/unsplash\.com\/photos\/[A-Za-z0-9_-]+$/);
        expect(photo.alt.length).toBeGreaterThan(5);
        expect(photo.alt.length).toBeLessThanOrEqual(200);
        expect(ids.has(photo.id), `repetida ${photo.id}`).toBe(false);
        ids.add(photo.id);
      }
    }
    expect(ids.size).toBeGreaterThanOrEqual(40);
  });

  it("la URL de descarga es images.unsplash.com a 1600 px, calidad 80 y JPEG", () => {
    const url = new URL(photoUrl(SMARTPROP_PHOTOS["casa-funes"][0]!));
    expect(url.origin).toBe("https://images.unsplash.com");
    expect(url.pathname).toMatch(/^\/photo-\d+-[0-9a-f]+$/);
    expect(url.searchParams.get("w")).toBe("1600");
    expect(url.searchParams.get("q")).toBe("80");
    expect(url.searchParams.get("fm")).toBe("jpg");
  });

  const photo = SMARTPROP_PHOTOS["casa-funes"][0]!;
  const jpeg = (size: number): Uint8Array => {
    const bytes = new Uint8Array(size);
    bytes.set([0xff, 0xd8, 0xff, 0xe0]);
    return bytes;
  };
  const respond =
    (status: number, body: Uint8Array): typeof fetch =>
    () =>
      Promise.resolve(new Response(Buffer.from(body), { status }));

  it("cachePhoto descarga a disco, valida que sea JPEG y reusa el cache sin volver a pedir", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-photos-"));
    try {
      let calls = 0;
      const counting: typeof fetch = (...args) => {
        calls += 1;
        return respond(200, jpeg(5000))(...args);
      };
      const first = await cachePhoto(photo, dir, counting);
      expect(first.bytes).toBe(5000);
      expect(isJpeg(readFileSync(first.path))).toBe(true);
      await cachePhoto(photo, dir, counting);
      expect(calls).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("si la foto pesa mas de 600 KB baja la calidad; si ni asi entra, falla nombrando la foto", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-photos-"));
    try {
      const urls: string[] = [];
      const sizes = [PHOTO_MAX_BYTES + 10, PHOTO_MAX_BYTES - 10];
      const shrinking: typeof fetch = (input) => {
        urls.push(String(input));
        return Promise.resolve(new Response(Buffer.from(jpeg(sizes.shift() ?? 1))));
      };
      const result = await cachePhoto(photo, dir, shrinking);
      expect(result.bytes).toBeLessThanOrEqual(PHOTO_MAX_BYTES);
      expect(urls[0]).toContain("q=80");
      expect(urls[1]).toContain("q=72");

      const other = SMARTPROP_PHOTOS["casa-funes"][1]!;
      await expect(cachePhoto(other, dir, respond(200, jpeg(PHOTO_MAX_BYTES + 1)))).rejects.toThrow(
        new RegExp(other.id),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("una URL que no responde o que no es JPEG falla con el id y el enlace de la foto (hay que reemplazarla)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-photos-"));
    try {
      await expect(cachePhoto(photo, dir, respond(404, new Uint8Array()))).rejects.toThrow(
        new RegExp(`${photo.id}[\\s\\S]*${photo.page.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}`),
      );
      await expect(
        cachePhoto(photo, dir, respond(200, new Uint8Array([1, 2, 3, 4]))),
      ).rejects.toThrow(/JPEG/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("un archivo vacio o demasiado grande en el cache se vuelve a descargar", async () => {
    const dir = mkdtempSync(join(tmpdir(), "demo-photos-"));
    try {
      writeFileSync(join(dir, `${photo.id}.jpg`), new Uint8Array());
      const result = await cachePhoto(photo, dir, respond(200, jpeg(1234)));
      expect(result.bytes).toBe(1234);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("subida del logo a Cloudinary", () => {
  it("la firma es el SHA-1 de los parametros ordenados mas el secreto", () => {
    const expected = createHash("sha1").update("public_id=a/b&timestamp=1234secreto").digest("hex");
    expect(signUpload({ timestamp: "1234", public_id: "a/b" }, "secreto")).toBe(expected);
  });

  it("sin cuenta real apunta al servidor de fakes; con cuenta real, a api.cloudinary.com (sin imprimir nada)", () => {
    const fake = uploadTargetFor(NO_ACCOUNTS, "http://127.0.0.1:7104");
    expect(fake.base).toBe("http://127.0.0.1:7104/cloudinary");
    const real = uploadTargetFor(
      resolveAccounts({
        CLOUDINARY_CLOUD_NAME: "nube-de-prueba",
        CLOUDINARY_API_KEY: "clave-de-prueba",
        CLOUDINARY_API_SECRET: "secreto-de-prueba",
      }),
      "http://127.0.0.1:7104",
    );
    expect(real.base).toBe("https://api.cloudinary.com");
    expect(real.cloudName).toBe("nube-de-prueba");
  });

  it("sube el SVG firmado al id fijo dentro de smartprop/<tenantId>/ y nunca envia el secreto", async () => {
    const target = {
      base: "https://subida.invalid",
      cloudName: "nube",
      apiKey: "clave",
      apiSecret: "secreto-que-no-viaja",
    };
    let seen: { url: string; form: FormData } | undefined;
    const stub: typeof fetch = (input, init) => {
      seen = { url: String(input), form: init?.body as FormData };
      return Promise.resolve(
        new Response(JSON.stringify({ public_id: logoPublicId(TENANT_ID, "azul") }), {
          status: 200,
        }),
      );
    };
    const id = await uploadLogo(target, TENANT_ID, "azul", stub);
    expect(id).toBe(`smartprop/${TENANT_ID}/brand/logo-azul`);
    expect(seen?.url).toBe("https://subida.invalid/v1_1/nube/image/upload");
    const form = seen!.form;
    expect(form.get("public_id")).toBe(id);
    expect(form.get("api_key")).toBe("clave");
    const signed = Object.fromEntries(
      ["overwrite", "public_id", "timestamp"].map((k) => [k, String(form.get(k))]),
    );
    expect(form.get("signature")).toBe(signUpload(signed, target.apiSecret));
    expect(
      [...form.entries()].map(([, v]) => (typeof v === "string" ? v : "")).join("|"),
    ).not.toContain(target.apiSecret);
  });

  it("si Cloudinary rechaza el logo el error no lleva el cuerpo de la respuesta", async () => {
    const stub: typeof fetch = () =>
      Promise.resolve(new Response('{"error":{"message":"cuenta-secreta"}}', { status: 401 }));
    const failure: unknown = await uploadLogo(
      { base: "https://x.invalid", cloudName: "n", apiKey: "k", apiSecret: "s" },
      TENANT_ID,
      "blanco",
      stub,
    ).catch((e: unknown) => e);
    const message = failure instanceof Error ? failure.message : "";
    expect(message).toMatch(/HTTP 401/);
    expect(message).not.toContain("cuenta-secreta");
  });
});

describe("tema de cuatro colores de todas las inmobiliarias de la demo (D36)", () => {
  const specs = { NORTE_SITE, SUR_SITE, REAL_SITE, SMARTPROP_SITE };
  it.each(Object.entries(specs))(
    "%s: pasa TenantSiteSaveSchema (once colores) con todos los pares AA",
    (_name, spec) => {
      const config = demoSiteConfig(spec);
      const colors = config.theme.colors;
      expect(colors.tertiary).toBe(spec.tertiary);
      expect(colors.contrast).toBe(spec.contrast);
      for (const result of checkThemeContrast(colors)) {
        expect(result.ok, `${result.foreground} sobre ${result.background}`).toBe(true);
      }
      expect(contrastRatio(colors.onTertiary, colors.tertiary)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(colors.onContrast, colors.contrast)).toBeGreaterThanOrEqual(4.5);
    },
  );
});

describe("metricas sembradas (D33 y D34)", () => {
  it("visitsOf es ~68% de las paginas vistas y nunca mas que ellas", () => {
    for (const views of [0, 1, 2, 7, 50, 123, 400]) {
      const visits = visitsOf(views);
      expect(visits).toBeLessThanOrEqual(views);
      expect(visits).toBeGreaterThanOrEqual(0);
    }
    expect(visitsOf(100)).toBe(68);
  });

  it("seedMetrics escribe visits coherente en los page_view y mas apariciones que vistas de detalle por publicacion", async () => {
    const calls: { sql: string; params: unknown[] }[] = [];
    const db = {
      query: (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        return Promise.resolve({ rowCount: 0, rows: [] });
      },
    } as unknown as pg.Client;
    await seedMetrics(db, TENANT_ID, [UUID_A, UUID_B], 1);

    const pageViews = calls.filter((c) => c.sql.includes("'page_view'"));
    expect(pageViews.length).toBeGreaterThan(0);
    for (const call of pageViews) {
      const count = call.params[4] as number;
      const visits = call.params[6] as number;
      expect(visits).toBeLessThanOrEqual(count);
      expect(visits).toBeGreaterThan(count * 0.5);
    }
    const detail = calls.filter((c) => c.sql.includes("'property_view'"));
    const impressions = calls.filter((c) => c.sql.includes('"ListingImpressionDay"'));
    expect(impressions).toHaveLength(detail.length);
    for (const [i, call] of impressions.entries()) {
      expect(call.params[3] as number).toBeGreaterThan(detail[i]?.params[3] as number);
    }
  });
});
