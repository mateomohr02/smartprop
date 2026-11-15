import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TenantSiteSchema, type TenantSite } from "@smartprop/shared";
import type { OnboardInput } from "../args.js";
import type { Settings } from "../config.js";
import { createAesGcmCipher } from "../crypto.js";
import { memoryIntegrations } from "../integrations/memory.js";
import { MemoryOnboardingStore } from "../store.memory.js";
import type { OnboardDeps } from "../steps.js";

/** `TenantSite` valido y minimo para pruebas (mismo contenido que el seed de desarrollo de la API). */
export function sampleSiteConfig(brandName = "Inmobiliaria de prueba"): TenantSite {
  return TenantSiteSchema.parse({
    schemaVersion: 1,
    brand: { name: brandName },
    theme: {
      colors: {
        primary: "#0B3D5C",
        onPrimary: "#FFFFFF",
        secondary: "#E8A33D",
        onSecondary: "#1A1A1A",
        background: "#FFFFFF",
        foreground: "#1A1A1A",
        surface: "#F3F5F7",
      },
      fontHeading: "montserrat",
    },
    locales: { default: "es", enabled: ["es"] },
    contact: {
      phone: "+5493430000000",
      address: "Calle de prueba 123",
      hours: { es: "Lunes a viernes de 9 a 18" },
      social: {},
    },
    tracking: {},
    sections: [
      { type: "hero", enabled: true, props: { headline: { es: `Bienvenidos a ${brandName}` } } },
      {
        type: "featured_listings",
        enabled: true,
        props: { title: { es: "Destacadas" }, maxItems: 6 },
      },
    ],
    legal: {
      terms: { version: 1, title: { es: "Terminos" }, body: { es: "Texto de prueba." } },
      privacy: { version: 1, title: { es: "Privacidad" }, body: { es: "Texto de prueba." } },
    },
  });
}

export interface Workspace {
  dir: string;
  siteConfigPath: string;
  assetsDir: string;
}

/** Carpeta temporal FUERA del repo con la config del sitio y dos imagenes de mentira. */
export function makeWorkspace(): Workspace {
  const dir = mkdtempSync(join(tmpdir(), "onboard-test-"));
  const siteConfigPath = join(dir, "site.json");
  writeFileSync(siteConfigPath, JSON.stringify(sampleSiteConfig()));
  const assetsDir = join(dir, "assets");
  mkdirSync(assetsDir);
  writeFileSync(join(assetsDir, "Hero Principal.JPG"), Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]));
  writeFileSync(join(assetsDir, "logo.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  writeFileSync(join(assetsDir, "notas.txt"), "no es una imagen");
  return { dir, siteConfigPath, assetsDir };
}

/** Clave maestra de prueba, distinta en cada corrida (32 bytes en base64). */
export function randomEncryptionKey(): string {
  return randomBytes(32).toString("base64");
}

export function baseSettings(overrides: Partial<Settings> = {}): Settings {
  return {
    mode: "fakes",
    databaseUrl: "postgresql://unused",
    apiUrl: "http://localhost:3001",
    invitationTtlDays: 7,
    previewPassword: null,
    requirePreviewProtection: false,
    previewRef: "main",
    gitRepo: null,
    encryptionKey: null,
    ...overrides,
  };
}

export function baseInput(ws: Workspace, overrides: Partial<OnboardInput> = {}): OnboardInput {
  return {
    slug: "inmo-ejemplo",
    timezone: "America/Argentina/Cordoba",
    domain: "inmobiliaria-ejemplo.com.ar",
    wave: 1,
    siteConfigPath: ws.siteConfigPath,
    assetsDir: ws.assetsDir,
    owner: { email: "Dueno.Ejemplo@Example.com", name: "Dueño Ejemplo" },
    dryRun: false,
    mode: "fakes",
    ...overrides,
  };
}

export function memoryDeps(): {
  deps: OnboardDeps;
  store: MemoryOnboardingStore;
  integrations: ReturnType<typeof memoryIntegrations>;
  key: string;
  clock: { current: Date };
} {
  const store = new MemoryOnboardingStore();
  const integrations = memoryIntegrations();
  const key = randomEncryptionKey();
  const clock = { current: new Date("2026-11-15T12:00:00.000Z") };
  const deps: OnboardDeps = {
    store,
    integrations,
    cipher: createAesGcmCipher(key),
    settings: baseSettings({ encryptionKey: key }),
    // Cada lectura avanza un segundo: los pasos tienen fechas distintas y ordenadas.
    now: () => {
      clock.current = new Date(clock.current.getTime() + 1000);
      return clock.current;
    },
    sleep: () => Promise.resolve(),
  };
  return { deps, store, integrations, key, clock };
}
