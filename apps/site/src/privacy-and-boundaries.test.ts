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
    expect(offenders(/document\.cookie/, ["modules/consent/lib/consent-store.ts"])).toEqual([]);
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
  it("fetch solo en el cliente de la API", () => {
    expect(offenders(/\bfetch\(/, ["lib/api/client.ts"])).toEqual([]);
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

describe("dependencias prohibidas", () => {
  const pkg = readFileSync(join(SRC, "..", "package.json"), "utf8");
  it.each(["redux", "@reduxjs/toolkit", "framer-motion", "motion", "zustand"])(
    "no depende de %s",
    (name) => {
      expect(pkg).not.toContain(`"${name}"`);
    },
  );
});
