import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Reglas estructurales de apps/site que se rompen con un cambio "inocente" en cualquier archivo, por eso se
 * verifican sobre el codigo fuente: privacidad (D3), proxy firmado unico, el tenant solo desde el servidor y
 * secretos fuera del navegador.
 */
const SRC = fileURLToPath(new URL(".", import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

const files = sourceFiles(SRC).map((path) => ({
  path: relative(SRC, path).split(sep).join("/"),
  text: readFileSync(path, "utf8"),
}));

const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const offenders = (pattern: RegExp, allowed: string[] = []) =>
  files
    .filter((f) => !allowed.some((a) => f.path.startsWith(a)) && pattern.test(code(f.text)))
    .map((f) => f.path);

describe("privacidad: sin cookies ni storage para analitica", () => {
  it("localStorage y sessionStorage no se usan en ningun lado", () => {
    expect(offenders(/\b(localStorage|sessionStorage|indexedDB)\b/)).toEqual([]);
  });

  it("document.cookie solo se toca en el almacen del consentimiento (cookie tecnica sp_consent)", () => {
    // El script temprano (consent-early-script.ts) lee y escribe SOLO la cookie tecnica sp_consent (banner operable antes de hidratar).
    expect(
      offenders(/document\.cookie/, [
        "modules/consent/lib/consent-store.ts",
        "modules/consent/lib/consent-early-script.ts",
      ]),
    ).toEqual([]);
  });

  it("los scripts de terceros (GA4, GTM, Pixel) solo se nombran en el modulo de consentimiento y en la CSP", () => {
    expect(
      offenders(/googletagmanager|google-analytics|connect\.facebook\.net|fbevents|gtag\(/, [
        "modules/consent/lib/trackers.ts",
        "config/security-headers.ts",
      ]),
    ).toEqual([]);
  });

  it("nada importa next/script ni inyecta <script> de terceros fuera del consentimiento", () => {
    expect(offenders(/from "next\/script"|<Script\b/)).toEqual([]);
  });
});

describe("proxy firmado: unico lugar que llama a la API", () => {
  it("fetch solo en el cliente de la API, la subpeticion al propio sitio del proxy y el transporte del beacon (mismo origen)", () => {
    expect(
      offenders(/\bfetch\(/, ["lib/api/client.ts", "proxy.ts", "modules/metrics/lib/transport.ts"]),
    ).toEqual([]);
  });

  it("el navegador solo le habla al propio sitio: los destinos de formulario y beacon son rutas relativas /api/...", () => {
    const body = (path: string) => code(files.find((f) => f.path === path)!.text);
    for (const [path, endpoints] of [
      ["modules/inquiry/lib/submit.ts", ['LEADS_ENDPOINT = "/api/leads"']],
      [
        "modules/metrics/lib/transport.ts",
        ['EVENTS_ENDPOINT = "/api/e"', 'SEARCH_ENDPOINT = "/api/e/s"'],
      ],
    ] as const) {
      for (const endpoint of endpoints) expect(body(path), path).toContain(endpoint);
      expect(body(path), path).not.toMatch(/https?:\/\//);
    }
  });

  it("apiSend (envio firmado de formularios y eventos) solo lo llaman los Route Handlers del sitio", () => {
    expect(offenders(/\bapiSend\b/, ["lib/api/client.ts", "app/api/"])).toEqual([]);
  });

  it("la IP del visitante NUNCA sale de x-forwarded-for, y cf-connecting-ip solo se lee con el secreto de origen (request-info)", () => {
    expect(offenders(/x-forwarded-for/i)).toEqual([]);
    expect(offenders(/cf-connecting-ip/i, ["lib/visitor/request-info.ts"])).toEqual([]);
  });

  it("el user-agent y la IP firmados salen del request real: ningun modulo del navegador los lee ni los manda", () => {
    const browser = files.filter(
      (f) => f.path.startsWith("modules/metrics/") || f.path.startsWith("modules/inquiry/"),
    );
    for (const file of browser) {
      expect(code(file.text), file.path).not.toMatch(
        /navigator\.userAgent|userAgent|clientIp|x-sp-client-ip|x-sp-user-agent/,
      );
    }
  });

  it("Cloudflare Turnstile solo se nombra en su modulo del formulario y en la CSP", () => {
    expect(
      offenders(/challenges\.cloudflare\.com/, [
        "modules/inquiry/lib/turnstile.ts",
        "config/security-headers.ts",
      ]),
    ).toEqual([]);
  });

  it("el unico fetch del proxy va al origen del propio sitio tomado del ENTORNO, nunca del Host del visitante (sin SSRF)", () => {
    const proxy = code(files.find((f) => f.path === "proxy.ts")!.text);
    expect(proxy.match(/\bfetch\(/g)).toHaveLength(1);
    expect(proxy).toContain("const origin = getPublicEnv().NEXT_PUBLIC_SITE_URL;");
    expect(proxy).toContain("crypto.randomUUID()"); // marca interna secreta, no un valor fijo
    expect(proxy).toContain("fetch(`${origin}${noticePath}`");
    // `noticePath` sale de `goneNoticePath` (tabla cerrada), no de la URL pedida.
    expect(proxy).not.toMatch(/fetch\([^)]*(request\.url|nextUrl|headers\.get)/);
  });

  it("solo el firmador y el entorno leen SITE_API_KEY / REVALIDATE_SECRET", () => {
    expect(offenders(/SITE_API_KEY/, ["config/env.ts", "lib/api/"])).toEqual([]);
    expect(offenders(/REVALIDATE_SECRET/, ["config/env.ts", "lib/revalidate/"])).toEqual([]);
  });

  it("ningun secreto es NEXT_PUBLIC_ ni esta en un componente de cliente", () => {
    expect(offenders(/NEXT_PUBLIC_[A-Z_]*(KEY|SECRET|TOKEN)/)).toEqual([]);
    const clients = files.filter((f) => /^\s*["']use client["']/.test(f.text));
    for (const file of clients) {
      expect(file.text, file.path).not.toMatch(/process\.env|SITE_API_KEY|REVALIDATE_SECRET/);
    }
  });
});

describe("el navegador no decide el tenant", () => {
  it("TENANT_ID solo lo leen el entorno, el cliente de la API y los handlers de servidor", () => {
    expect(
      offenders(/TENANT_ID/, [
        "config/env.ts",
        "lib/api/",
        "lib/revalidate/handle-revalidate.ts",
        "app/api/",
      ]),
    ).toEqual([]);
  });

  it("ningun codigo lee tenantId de searchParams, headers o cookies del visitante", () => {
    expect(
      offenders(/(searchParams|headers\(\)|cookies\(\)|request\.headers)[^\n]*tenant/i, [
        "lib/revalidate/",
      ]),
    ).toEqual([]);
  });
});

describe("lecturas de datos y HTML (M4-04)", () => {
  it("apiFetch solo lo llaman la capa de lecturas cacheadas (lib/api) y el proxy: ninguna pagina ni componente", () => {
    expect(offenders(/\bapiFetch\(/, ["lib/api/", "proxy.ts"])).toEqual([]);
  });

  it("ningun fetch lleva `next: { tags }`: el Data Cache de fetch no acierta con firmas distintas", () => {
    expect(offenders(/next:\s*\{\s*tags/, ["lib/api/client.ts"])).toEqual([]);
  });

  it("HTML crudo solo en el JSON-LD (escapado) y en el <style> del tema; nunca con texto del tenant", () => {
    expect(
      offenders(/dangerouslySetInnerHTML/, ["components/json-ld.tsx", "app/[locale]/layout.tsx"]),
    ).toEqual([]);
  });

  it("los componentes de cliente no importan la capa de la API ni el entorno del servidor", () => {
    const clients = files.filter((f) => /^\s*["']use client["']/.test(f.text));
    for (const file of clients) {
      expect(file.text, file.path).not.toMatch(/@\/lib\/api|@\/config\/env/);
    }
  });
});

describe("peso del JavaScript del navegador (NF-02, BUG-M4-05-1)", () => {
  // El barril de `@smartprop/shared` arrastra Zod (~40 KiB gzip): importarlo en tiempo de ejecucion desde el codigo
  // que va al navegador retrasa el LCP de TODAS las paginas. En el navegador solo se importan TIPOS de shared.
  const runtimeSharedImport = /^import\s+(?!type\b)[^;]*from\s+["']@smartprop\/shared/m;
  const browserModules = [
    "modules/consent/lib/consent.ts",
    "modules/consent/lib/consent-store.ts",
    "modules/consent/lib/consent-early-script.ts",
    "modules/consent/lib/trackers.ts",
    // Formulario de consulta (M5-04) y beacon de metricas (M6-04): codigo que corre en el navegador.
    "modules/inquiry/lib/form.ts",
    "modules/inquiry/lib/submit.ts",
    "modules/inquiry/lib/turnstile.ts",
    "modules/metrics/lib/emit.ts",
    "modules/metrics/lib/entry-signals.ts",
    "modules/metrics/lib/idle.ts",
    "modules/metrics/lib/queue.ts",
    "modules/metrics/lib/runtime.ts",
    "modules/metrics/lib/transport.ts",
  ];

  it("los componentes de cliente y los modulos del consentimiento no importan valores de shared (solo tipos)", () => {
    const clients = files.filter(
      (f) => /^\s*["']use client["']/.test(f.text) || browserModules.includes(f.path),
    );
    for (const file of clients) {
      const withoutTypeImports = file.text.replace(/import\s+type\s[^;]*;/g, "");
      expect(withoutTypeImports, file.path).not.toMatch(runtimeSharedImport);
    }
  });

  it("el navegador no carga next-intl (~14 KiB gzip): los componentes de cliente reciben los textos como props", () => {
    const clients = files.filter((f) => /^\s*["']use client["']/.test(f.text));
    for (const file of clients) {
      expect(file.text, file.path).not.toMatch(/from\s+["']next-intl/);
    }
    const layout = files.find((f) => f.path === "app/[locale]/layout.tsx")!.text;
    expect(layout).not.toContain("NextIntlClientProvider");
  });

  it("Radix (Dialog) y Leaflet no entran al JavaScript inicial: se cargan al usarlos", () => {
    const eager = (name: string) =>
      files.find((f) => f.path === name)!.text.includes("@/components/ui/dialog");
    expect(eager("modules/site-shell/components/mobile-menu.tsx")).toBe(false);
    expect(eager("modules/property/components/property-gallery.tsx")).toBe(false);
  });
});

describe("dependencias prohibidas", () => {
  const pkg = readFileSync(join(SRC, "..", "package.json"), "utf8");
  it.each(["redux", "@reduxjs/toolkit", "framer-motion", "motion", "zustand"])(
    "no depende de %s",
    (name) => {
      expect(pkg).not.toContain(`"${name}"`);
    },
  );
});

describe("vista previa protegida (M9-05, L07)", () => {
  const body = (path: string) => code(files.find((f) => f.path === path)!.text);

  it("las paginas y el layout solo leen la config por el request (borrador o publicada), nunca `getPublicSite` directo", () => {
    expect(
      offenders(/\bgetPublicSite\b/, ["lib/api/", "lib/preview/request-site.ts", "app/sitemap.ts"]),
    ).toEqual([]);
  });

  it("el borrador nunca pasa por las caches compartidas ni por los tags: se lee de la sesion de la API, sin cache", () => {
    for (const file of files.filter((f) => f.path.startsWith("lib/preview/"))) {
      expect(code(file.text), file.path).not.toMatch(
        /unstable_cache|cachedApiCall|revalidateTag|revalidatePath|next:\s*\{/,
      );
    }
    expect(body("lib/api/public-preview.ts")).not.toMatch(
      /unstable_cache|cachedApiCall|tags|revalidate/,
    );
    // Las tres llamadas de la vista previa (canje, lectura, revocacion) piden `noStore` (cache: "no-store").
    expect(body("lib/api/public-preview.ts").match(/noStore: true/g)).toHaveLength(3);
  });

  it("solo la resolucion del request lee `cookies()` y el draft mode se activa solo en los handlers de la vista previa", () => {
    expect(offenders(/\bcookies\(\)/)).toEqual(["lib/preview/request-site.ts"]);
    expect(offenders(/\.enable\(\)/)).toEqual(["lib/preview/preview-deps.ts"]);
  });

  it("el borrador ya no vive en el servidor del sitio: no hay almacen en memoria de sesiones", () => {
    expect(offenders(/PreviewSessionStore|session-store|getPreviewStore/)).toEqual([]);
  });

  it("el token no se escribe en logs: ni la vista previa ni su canje usan console", () => {
    const watched = files.filter(
      (f) =>
        f.path.startsWith("lib/preview/") ||
        f.path === "lib/api/public-preview.ts" ||
        f.path.startsWith("app/api/preview/"),
    );
    expect(watched.length).toBeGreaterThan(4);
    for (const file of watched) expect(code(file.text), file.path).not.toMatch(/\bconsole\./);
  });

  it("las rutas /api/preview solo exponen GET y la barra de vista previa es un componente de servidor", () => {
    for (const path of ["app/api/preview/route.ts", "app/api/preview/exit/route.ts"]) {
      const text = body(path);
      expect(text, path).toMatch(/export async function GET\b/);
      expect(text, path).not.toMatch(/export (async )?function (POST|PUT|PATCH|DELETE)\b/);
    }
    const bar = body("modules/preview/components/preview-bar.tsx");
    expect(bar).not.toMatch(/^\s*["']use client["']/);
    expect(bar).not.toMatch(/next\/link/);
  });
});
