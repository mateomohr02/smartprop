import { readFileSync } from "node:fs";
import {
  ARGENTINA_BOUNDS,
  CreateListingSchema,
  CreatePropertySchema,
  checkThemeContrast,
  contrastRatio,
  resolveSiteTemplate,
} from "@smartprop/shared";
import bcrypt from "bcryptjs";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { NO_ACCOUNTS, describeAccounts, resolveAccounts, sendsReal } from "./accounts.js";
import { demoFolderPrefix } from "./cloudinary.js";
import { portsFor, urlsFor } from "./config.js";
import { apiEnv, demoSiteUrlEnv, siteEnv, smartpropEnv, workerEnv } from "./env.js";
import { demoGoogleAccounts } from "./google.js";
import { ALTOS_DEL_VALLE_LOGO_SVG, COSTA_NORTE_LOGO_SVG } from "./public-demos-brand.js";
import {
  ALTOS_POSTS,
  ALTOS_PROPERTIES,
  COSTA_NORTE_POSTS,
  COSTA_NORTE_PROPERTIES,
} from "./public-demos-data.js";
import { ALTOS_PHOTOS, COSTA_NORTE_PHOTOS } from "./public-demos-photos.js";
import {
  DEMO_ALTOS_TENANT,
  DEMO_COSTA_TENANT,
  DEMO_PILOT_TENANT,
  DEMO_PUBLIC_TENANTS,
  DEMO_REAL_TENANT,
  DEMO_SITE_URL_ENV,
  DEMO_SMARTPROP_TENANT,
  DEMO_TENANTS,
  applyRealIdentities,
  seedAltosTenant,
  markComplimentary,
  seedCostaTenant,
  seedSmartpropTenant,
  seedTenants,
  sitePortOf,
  userEmail,
  waiveDemoSetup,
} from "./seed-db.js";
import { summaryLines } from "./summary.js";
import {
  ALTOS_SITE,
  COSTA_SITE,
  SMARTPROP_SITE,
  brandLogoPublicId,
  demoSiteConfig,
} from "./sitecfg.js";
import { buildListingBody, buildPropertyBody } from "./smartprop-data.js";
import { SMARTPROP_PHOTOS, type DemoPhoto } from "./smartprop-photos.js";
import { newState } from "./state.js";

const TENANT_ID = "3f2b8a2e-6c1d-4f0a-9b7e-1a2b3c4d5e6f";
const UUID_A = "7d1c5f0e-2a3b-4c4d-8e9f-0a1b2c3d4e5f";
const UUID_B = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const REPO = new URL("../../../", import.meta.url);

/** Direcciones de prueba (inventadas) que NO deben aparecer en el estado, la salida ni los logs. */
const REAL_SUPERADMIN = "Titular.Superadmin@Ejemplo-Real.test";
const REAL_OWNER = "titular.duenio@ejemplo-real.test";
const SENTINELS = [REAL_SUPERADMIN.toLowerCase(), REAL_OWNER];

const realIdentities = resolveAccounts({
  DEMO_SUPERADMIN_EMAIL: ` ${REAL_SUPERADMIN} `,
  DEMO_SMARTPROP_OWNER_EMAIL: REAL_OWNER,
});

describe("D44.2: las demos publicas son exactamente tres", () => {
  it("SmartProp, Costa Norte y Altos del Valle; norte, sur, piloto y real no lo son", () => {
    expect(DEMO_PUBLIC_TENANTS.map((t) => t.key)).toEqual(["smartprop", "costa", "altos"]);
    const all = [
      ...DEMO_TENANTS,
      DEMO_REAL_TENANT,
      DEMO_PILOT_TENANT,
      DEMO_SMARTPROP_TENANT,
      DEMO_COSTA_TENANT,
      DEMO_ALTOS_TENANT,
    ];
    expect(all.filter((t) => t.publicDemo === true).map((t) => t.key)).toEqual([
      "smartprop",
      "costa",
      "altos",
    ]);
    for (const key of ["norte", "sur", "real", "pilot"]) {
      expect(DEMO_PUBLIC_TENANTS.map((t) => t.key)).not.toContain(key);
    }
  });

  it("los nombres y slugs son los de la landing", () => {
    expect(DEMO_COSTA_TENANT.name).toBe("Costa Norte Propiedades");
    expect(DEMO_COSTA_TENANT.slug).toBe("costa-norte");
    expect(DEMO_ALTOS_TENANT.name).toBe("Altos del Valle");
    expect(DEMO_ALTOS_TENANT.slug).toBe("altos-del-valle");
    const demos = readFileSync(
      new URL("apps/smartprop/src/modules/commercial/content/demos.ts", REPO),
      "utf8",
    );
    expect(demos).toContain(`name: "${DEMO_COSTA_TENANT.name}"`);
    expect(demos).toContain(`name: "${DEMO_ALTOS_TENANT.name}"`);
    for (const key of Object.values(DEMO_SITE_URL_ENV)) expect(demos).toContain(key);
  });

  it("sus sitios van en los puertos base + 8 y + 9, sin chocar con ningun otro", () => {
    const p = portsFor(7100);
    expect(p.siteCosta).toBe(7108);
    expect(p.siteAltos).toBe(7109);
    expect(sitePortOf("costa", p)).toBe(7108);
    expect(sitePortOf("altos", p)).toBe(7109);
    expect(new Set(Object.values(p)).size).toBe(Object.values(p).length);
  });

  it("exponen a la landing las URLs de las tres demos (y solo esas) en el entorno de smartprop", () => {
    const state = newState(7100);
    const u = urlsFor(7100);
    const env = smartpropEnv(state);
    expect(env["NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC"]).toBe(u.siteSmartprop);
    expect(env["NEXT_PUBLIC_DEMO_SITE_URL_EDITORIAL"]).toBe(u.siteCosta);
    expect(env["NEXT_PUBLIC_DEMO_SITE_URL_ESSENTIAL"]).toBe(u.siteAltos);
    expect(Object.keys(demoSiteUrlEnv(state))).toHaveLength(3);
    const urls = Object.values(demoSiteUrlEnv(state)).join(" ");
    for (const test of [u.siteNorte, u.siteSur, u.siteReal]) expect(urls).not.toContain(test);
  });

  it("entran en CORS, la revalidacion del worker y el entorno de su sitio", () => {
    const state = newState(7100);
    expect(apiEnv(state).CORS_ORIGINS).toContain("costa-norte.localhost:7108");
    expect(apiEnv(state).CORS_ORIGINS).toContain("altos-del-valle.localhost:7109");
    const map = JSON.parse(workerEnv(state).DEMO_REVALIDATE_MAP ?? "{}") as Record<string, string>;
    expect(map[DEMO_COSTA_TENANT.domain]).toBe("http://127.0.0.1:7108");
    expect(map[DEMO_ALTOS_TENANT.domain]).toBe("http://127.0.0.1:7109");
    const costa = siteEnv(state, "costa");
    expect(costa.NEXT_PUBLIC_SITE_URL).toBe("http://costa-norte.localhost:7108");
    expect(costa.TENANT_ID).toBe(state.tenants.costa?.id);
    expect(siteEnv(state, "altos").SITE_API_KEY).toBe(state.tenants.altos?.siteApiKey);
  });

  it("el resumen lista aparte las demos publicas con la URL de su sitio y luego las de prueba", () => {
    const lines = summaryLines(newState(7100), NO_ACCOUNTS);
    const text = lines.join("\n");
    const publicAt = lines.findIndex((l) => l.startsWith("DEMOS PUBLICAS"));
    const testAt = lines.findIndex((l) => l.startsWith("INMOBILIARIAS DE PRUEBA"));
    expect(publicAt).toBeGreaterThanOrEqual(0);
    expect(testAt).toBeGreaterThan(publicAt);
    const publicBlock = lines.slice(publicAt, testAt).join("\n");
    expect(publicBlock).toContain("http://smartprop.localhost:7107");
    expect(publicBlock).toContain("http://costa-norte.localhost:7108");
    expect(publicBlock).toContain("http://altos-del-valle.localhost:7109");
    expect(publicBlock).not.toContain("norte.localhost:7101");
    expect(publicBlock).not.toContain("sur.localhost");
    const testBlock = lines.slice(testAt).join("\n");
    expect(testBlock).toContain("sur.localhost:7102");
    expect(text).toContain("Del Norte");
  });
});

describe("D44.1: plantillas de las dos demos nuevas", () => {
  const costa = demoSiteConfig(COSTA_SITE, TENANT_ID, brandLogoPublicId);
  const altos = demoSiteConfig(ALTOS_SITE, TENANT_ID, brandLogoPublicId);
  const smartprop = demoSiteConfig(SMARTPROP_SITE, TENANT_ID);

  it("Costa Norte es editorial y Altos del Valle es essential; SmartProp sigue classic (sin dato)", () => {
    expect(costa.template).toBe("editorial");
    expect(altos.template).toBe("essential");
    expect(resolveSiteTemplate(smartprop)).toBe("classic");
    expect(smartprop.template).toBeUndefined();
    expect(demoSiteConfig(SMARTPROP_SITE).template).toBeUndefined();
  });

  it("tienen las mismas secciones que SmartProp y un tema propio (cuatro colores) con todos los pares AA", () => {
    const types = (c: typeof costa): string[] => c.sections.map((s) => s.type);
    expect(types(costa)).toEqual(types(smartprop));
    expect(types(altos)).toEqual(types(smartprop));
    for (const config of [costa, altos]) {
      expect(config.theme.colors.primary).not.toBe(smartprop.theme.colors.primary);
      for (const result of checkThemeContrast(config.theme.colors)) {
        expect(result.ok, `${result.foreground} sobre ${result.background}`).toBe(true);
      }
      expect(
        contrastRatio(config.theme.colors.onTertiary, config.theme.colors.tertiary),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(config.theme.colors.onContrast, config.theme.colors.contrast),
      ).toBeGreaterThanOrEqual(4.5);
    }
    expect(costa.theme.fontHeading).toBe("playfair-display");
    expect(altos.theme.radius).toBe("none");
    // Alto contraste en la minimalista.
    expect(contrastRatio(altos.theme.colors.onPrimary, altos.theme.colors.primary)).toBeGreaterThan(
      15,
    );
  });

  it("el logo es un SVG propio bajo smartprop/<tenantId>/ (lo alcanza demo:reset)", () => {
    const prefix = demoFolderPrefix(TENANT_ID) as string;
    for (const config of [costa, altos]) {
      expect(config.brand.logo?.light.cloudinaryId).toBe(brandLogoPublicId(TENANT_ID));
      expect(brandLogoPublicId(TENANT_ID).startsWith(prefix)).toBe(true);
    }
    for (const svg of [COSTA_NORTE_LOGO_SVG, ALTOS_DEL_VALLE_LOGO_SVG]) {
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg).not.toMatch(/<script|onload|href=/i);
    }
  });

  it("los tenants nuevos tienen plan Premium y su config publicada lleva el template correcto", async () => {
    const state = newState(7100);
    const queries: { sql: string; params: unknown[] }[] = [];
    const db = fakeDb(queries);
    await seedCostaTenant(db, state);
    await seedAltosTenant(db, state);
    const sites = queries.filter((q) => q.sql.includes('INSERT INTO "TenantSite"'));
    expect(sites).toHaveLength(2);
    const templates = sites.map(
      (q) => (JSON.parse(q.params[1] as string) as { template?: string }).template,
    );
    expect(templates).toEqual(["editorial", "essential"]);
    const subs = queries.filter((q) => q.sql.includes('INSERT INTO "Subscription"'));
    expect(subs).toHaveLength(2);
    expect(DEMO_COSTA_TENANT.plan).toBe("premium");
    expect(DEMO_ALTOS_TENANT.plan).toBe("premium");
    const tenants = queries.filter((q) => q.sql.includes('INSERT INTO "Tenant"'));
    expect(tenants.map((q) => q.params[1])).toEqual(["costa-norte", "altos-del-valle"]);
  });

  it("la configuracion de cobro queda `waived` (D43) tambien para las dos nuevas", async () => {
    const state = newState(7100);
    const queries: { sql: string; params: unknown[] }[] = [];
    await waiveDemoSetup(fakeDb(queries), state);
    const insert = queries.find((q) => q.sql.includes('INSERT INTO "Charge"'));
    const ids = insert?.params[0] as string[];
    expect(ids).toContain(state.tenants.costa?.id);
    expect(ids).toContain(state.tenants.altos?.id);
    expect(ids).not.toContain(state.tenants.pilot?.id);
    expect(insert?.sql).toContain("'waived'");
  });
});

describe("D44: publicaciones y fotos de las dos demos nuevas", () => {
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
  const localityCount = new Map<string, number>();
  for (const province of geo.countries[0]?.provinces ?? []) {
    for (const dept of province.departments) {
      for (const l of dept.localities) {
        const key = `${l.name}|${province.name}`;
        localityCount.set(key, (localityCount.get(key) ?? 0) + 1);
      }
    }
  }
  const sets = [
    ["Costa Norte", COSTA_NORTE_PROPERTIES, COSTA_NORTE_PHOTOS],
    ["Altos del Valle", ALTOS_PROPERTIES, ALTOS_PHOTOS],
  ] as const;

  it.each(sets)("%s: 10 publicaciones variadas, con 2 a 3 destacadas", (_name, props) => {
    expect(props).toHaveLength(10);
    expect(new Set(props.map((p) => p.operation))).toEqual(new Set(["sale", "rent"]));
    expect(new Set(props.map((p) => p.currency))).toEqual(new Set(["USD", "ARS"]));
    expect(new Set(props.map((p) => p.typeSlug)).size).toBeGreaterThanOrEqual(6);
    const featured = props.filter((p) => p.featured).length;
    expect(featured).toBeGreaterThanOrEqual(2);
    expect(featured).toBeLessThanOrEqual(3);
    expect(new Set(props.map((p) => p.key)).size).toBe(10);
  });

  it.each(sets)(
    "%s: tipo, amenities y localidad del catalogo y del seed de Georef",
    (_n, props) => {
      for (const prop of props) {
        expect(catalogSlugs.has(prop.typeSlug), prop.key).toBe(true);
        for (const slug of prop.amenities) expect(catalogSlugs.has(slug), prop.key).toBe(true);
        // Una sola localidad con ese nombre en la provincia: la siembra no tiene que adivinar.
        expect(localityCount.get(`${prop.locality[0]}|${prop.locality[1]}`), prop.key).toBe(1);
        expect(prop.geo.lat).toBeGreaterThan(ARGENTINA_BOUNDS.latMin);
        expect(prop.geo.lat).toBeLessThan(ARGENTINA_BOUNDS.latMax);
        expect(prop.geo.lng).toBeGreaterThan(ARGENTINA_BOUNDS.lngMin);
        expect(prop.geo.lng).toBeLessThan(ARGENTINA_BOUNDS.lngMax);
      }
    },
  );

  it.each(sets)(
    "%s: los cuerpos pasan los esquemas compartidos, con datos completos",
    (_n, props) => {
      for (const prop of props) {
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
        expect(property.geo, prop.key).toBeDefined();
        expect(property.amenityIds.length, prop.key).toBeGreaterThan(0);
        const listing = CreateListingSchema.parse(buildListingBody(prop, UUID_A, UUID_B));
        expect(listing.priceAmount, prop.key).toBeGreaterThan(0);
        expect(listing.translations[0]?.description.length, prop.key).toBeGreaterThanOrEqual(50);
        if (prop.typeSlug !== "terreno") {
          expect(prop.coveredM2, prop.key).toBeDefined();
          expect(prop.rooms, prop.key).toBeGreaterThan(0);
          expect(prop.bathrooms, prop.key).toBeGreaterThan(0);
          expect(prop.ageYears, prop.key).toBeDefined();
          expect(prop.condition, prop.key).toBeDefined();
          expect(prop.coveredM2 as number, prop.key).toBeLessThanOrEqual(prop.totalM2);
        }
        if (prop.financing) expect(prop.financing.detail.length).toBeLessThanOrEqual(500);
      }
    },
  );

  it.each(sets)(
    "%s: 3 a 6 fotos por publicacion, con autor, enlace de Unsplash y alt",
    (_n, props, photos) => {
      expect(Object.keys(photos).sort()).toEqual(props.map((p) => p.key).sort());
      for (const prop of props) {
        const list = (photos as Record<string, readonly DemoPhoto[]>)[prop.key] ?? [];
        expect(list.length, prop.key).toBeGreaterThanOrEqual(3);
        expect(list.length, prop.key).toBeLessThanOrEqual(6);
        for (const photo of list) {
          expect(photo.id, prop.key).toMatch(/^\d{10,}-[0-9a-f]{12}$|^\d{10}-[0-9a-f]{12}$/);
          expect(photo.author.length).toBeGreaterThan(0);
          expect(photo.page).toMatch(/^https:\/\/unsplash\.com\/photos\/[A-Za-z0-9_-]{11}$/);
          expect(photo.alt.length).toBeGreaterThan(10);
        }
      }
    },
  );

  it("ninguna foto se repite entre las tres demos publicas (SmartProp incluida)", () => {
    const ids = [
      ...Object.values(SMARTPROP_PHOTOS),
      ...Object.values(COSTA_NORTE_PHOTOS),
      ...Object.values(ALTOS_PHOTOS),
    ]
      .flat()
      .map((photo) => photo.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("hay notas de blog que apuntan a publicaciones existentes", () => {
    for (const [posts, props] of [
      [COSTA_NORTE_POSTS, COSTA_NORTE_PROPERTIES],
      [ALTOS_POSTS, ALTOS_PROPERTIES],
    ] as const) {
      expect(posts.length).toBeGreaterThanOrEqual(2);
      for (const post of posts) {
        expect(props.map((p) => p.key as string)).toContain(post.coverOf);
        expect(post.paragraphs.length).toBeGreaterThanOrEqual(2);
      }
    }
  });
});

describe("D44.4: cuentas reales (DEMO_SUPERADMIN_EMAIL y DEMO_SMARTPROP_OWNER_EMAIL)", () => {
  it("se validan y pasan a minusculas; sin variables, nada cambia", () => {
    expect(realIdentities.identities).toEqual({
      superadminEmail: REAL_SUPERADMIN.toLowerCase(),
      smartpropOwnerEmail: REAL_OWNER,
    });
    expect(NO_ACCOUNTS.identities).toEqual({ superadminEmail: null, smartpropOwnerEmail: null });
    const bad = resolveAccounts({
      DEMO_SUPERADMIN_EMAIL: "no-es-un-email",
      DEMO_SMARTPROP_OWNER_EMAIL: "dueno@ejemplo.test",
    });
    expect(bad.identities.superadminEmail).toBeNull();
    expect(bad.identitiesInvalid).toEqual(["DEMO_SUPERADMIN_EMAIL (no es un email)"]);
    expect(bad.identities.smartpropOwnerEmail).toBe("dueno@ejemplo.test");
    // Cada una es independiente de la otra; repetidas, no.
    const same = resolveAccounts({
      DEMO_SUPERADMIN_EMAIL: "a@ejemplo.test",
      DEMO_SMARTPROP_OWNER_EMAIL: "A@ejemplo.test",
    });
    expect(same.identities.smartpropOwnerEmail).toBeNull();
    expect(same.identitiesInvalid).toHaveLength(1);
  });

  it("no aparecen en state.json (tampoco con todo sembrado) ni en la salida del CLI: solo «configurada»", () => {
    const state = newState(7100);
    for (const flag of Object.keys(state.steps))
      (state.steps as Record<string, boolean>)[flag] = true;
    const saved = JSON.stringify(state);
    const output = [
      ...summaryLines(state, realIdentities),
      ...describeAccounts(realIdentities),
    ].join("\n");
    for (const address of SENTINELS) {
      expect(saved.toLowerCase()).not.toContain(address);
      expect(output.toLowerCase()).not.toContain(address);
    }
    expect(saved.match(/[\w.+-]+@[\w.-]+/g)).toEqual([state.superadmin.email]);
    expect(output).toContain("DEMO_SUPERADMIN_EMAIL): configurada");
    expect(output).toContain("DEMO_SMARTPROP_OWNER_EMAIL): configurada");
    expect(describeAccounts(NO_ACCOUNTS).join("\n")).toContain(
      "DEMO_SUPERADMIN_EMAIL): no configurada",
    );
    expect(summaryLines(state, NO_ACCOUNTS).join("\n")).toContain(state.superadmin.email);
  });

  it("el otpauth del resumen no lleva la direccion real y el secreto TOTP sigue en el estado", () => {
    const state = newState(7100);
    const lines = summaryLines(state, realIdentities).filter((l) => l.includes("otpauth"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(state.superadmin.totpSecret);
    expect(lines[0]).toContain("SmartProp%20Demo:superadmin?");
  });

  it("D45: la demo local SmartProp lleva la marca de bonificada (motivo fijo, solo si no tenia)", async () => {
    const state = newState(7100);
    const queries: { sql: string; params: unknown[] }[] = [];
    await seedSmartpropTenant(fakeDb(queries), state);
    const marks = queries.filter((q) => q.sql.includes(`"complimentaryReason"`));
    expect(marks).toHaveLength(1);
    expect(marks[0]?.params).toEqual([
      state.tenants.smartprop!.id,
      "Demo de SmartBusiness",
      "demo-smartprop",
    ]);
    expect(marks[0]?.sql).toMatch(/"complimentaryReason" IS NULL/);
    // La guarda: con cualquier otro slug falla y no toca la base.
    const refused: { sql: string; params: unknown[] }[] = [];
    for (const slug of ["demo-costa", "demo-norte", "", "DEMO-SMARTPROP", "demo-smartprop-2"]) {
      await expect(
        markComplimentary(fakeDb(refused), { id: state.tenants.smartprop!.id, slug }),
      ).rejects.toThrow(/solo marca a demo-smartprop/);
    }
    expect(refused).toEqual([]);
    // Las demas demos no se marcan.
    const others: { sql: string; params: unknown[] }[] = [];
    await seedCostaTenant(fakeDb(others), state);
    expect(others.some((q) => q.sql.includes(`"complimentaryReason"`))).toBe(false);
  });

  it("el superadmin y el dueno de SmartProp se crean con la direccion real y una contrasena que nadie conoce", async () => {
    const state = newState(7100);
    const queries: { sql: string; params: unknown[] }[] = [];
    const db = fakeDb(queries);
    await seedTenants(db, state, realIdentities);
    await seedSmartpropTenant(db, state, realIdentities);
    const users = queries.filter((q) => q.sql.includes('INSERT INTO "User"'));
    const superadmin = users.find((q) => q.sql.includes("'superadmin'"));
    expect(superadmin?.params[0]).toBe(REAL_SUPERADMIN.toLowerCase());
    expect(await bcrypt.compare(state.password, superadmin?.params[1] as string)).toBe(false);
    const owner = users.find((q) => q.params[2] === REAL_OWNER);
    expect(owner?.params[1]).toBe("owner");
    expect(await bcrypt.compare(state.password, owner?.params[4] as string)).toBe(false);
    // El agente de SmartProp y las demas cuentas siguen con la contrasena de ejemplo.
    const agent = users.find((q) => q.params[2] === userEmail("demo-smartprop", "agent"));
    expect(await bcrypt.compare(state.password, agent?.params[4] as string)).toBe(true);
    // Sin variables, todo como antes.
    const plain: { sql: string; params: unknown[] }[] = [];
    await seedSmartpropTenant(fakeDb(plain), state);
    const plainOwner = plain.find((q) => q.params[2] === userEmail("demo-smartprop", "owner"));
    expect(await bcrypt.compare(state.password, plainOwner?.params[4] as string)).toBe(true);
  });

  it("en una demo ya instalada, pasa las cuentas a la direccion real sin pisar la contrasena ya elegida", async () => {
    const state = newState(7100);
    const queries: { sql: string; params: unknown[] }[] = [];
    const db = fakeDb(queries, 1);
    expect(await applyRealIdentities(db, state, realIdentities)).toBe(2);
    expect(queries).toHaveLength(2);
    for (const query of queries) {
      expect(query.sql).toMatch(/"emailNorm" <> \$\d/); // solo si todavia es otra direccion
    }
    expect(queries[0]?.params[0]).toBe(REAL_SUPERADMIN.toLowerCase());
    expect(queries[1]?.params[1]).toBe(REAL_OWNER);
    // Sin variables no toca nada.
    const none: { sql: string; params: unknown[] }[] = [];
    expect(await applyRealIdentities(fakeDb(none, 1), state, NO_ACCOUNTS)).toBe(0);
    expect(none).toHaveLength(0);
  });

  it("el Google falso acepta las direcciones configuradas (y ya no la ficticia del dueno)", () => {
    const state = newState(7100);
    const emails = demoGoogleAccounts(state, realIdentities).map((a) => a.email);
    expect(emails).toContain(REAL_OWNER);
    expect(emails).toContain(REAL_SUPERADMIN.toLowerCase());
    expect(emails).not.toContain(userEmail("demo-smartprop", "owner"));
    expect(emails).toContain(userEmail("demo-smartprop", "agent"));
    // Sin variables, las cuentas de ejemplo.
    const plain = demoGoogleAccounts(state).map((a) => a.email);
    expect(plain).toContain(userEmail("demo-smartprop", "owner"));
    expect(plain).toContain(state.superadmin.email);
    expect(plain).not.toContain(REAL_OWNER);
  });

  it("el Google falso ofrece tambien los owners y agentes de las dos demos nuevas", () => {
    const emails = demoGoogleAccounts(newState(7100)).map((a) => a.email);
    for (const tenant of [DEMO_COSTA_TENANT, DEMO_ALTOS_TENANT]) {
      expect(emails).toContain(userEmail(tenant.slug, "owner"));
      expect(emails).toContain(userEmail(tenant.slug, "agent"));
    }
  });

  it("con Resend real, las dos direcciones se suman a la lista permitida (D30); sin Resend, no hay lista", () => {
    const withResend = resolveAccounts({
      RESEND_API_KEY: "re-fake",
      EMAIL_FALLBACK_FROM_ADDRESS: "demo@dominio-real.test",
      EMAIL_ALLOWED_RECIPIENTS: "otra@ejemplo.test",
      DEMO_SUPERADMIN_EMAIL: REAL_SUPERADMIN,
      DEMO_SMARTPROP_OWNER_EMAIL: REAL_OWNER,
    });
    expect(withResend.resend?.allowedRecipients).toEqual([
      "otra@ejemplo.test",
      REAL_SUPERADMIN.toLowerCase(),
      REAL_OWNER,
    ]);
    expect(sendsReal(withResend, REAL_OWNER)).toBe(true);
    expect(sendsReal(withResend, userEmail("demo-smartprop", "owner"))).toBe(false);
    expect(realIdentities.resend).toBeNull();
    expect(sendsReal(realIdentities, REAL_OWNER)).toBe(false);
  });
});

/** Cliente de base de datos de mentira: registra cada consulta y responde lo minimo que necesita la siembra. */
function fakeDb(log: { sql: string; params: unknown[] }[], rowCount = 0): pg.Client {
  return {
    query: (sql: string, params: unknown[] = []) => {
      log.push({ sql, params });
      if (sql.includes('FROM "Plan"')) {
        return Promise.resolve({ rows: [{ id: UUID_A, priceAmount: 222_200 }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount });
    },
  } as unknown as pg.Client;
}
