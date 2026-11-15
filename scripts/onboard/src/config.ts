import { z } from "zod";
import { UsageError } from "./errors.js";
import { HttpCloudinaryStorage } from "./integrations/cloudinary.http.js";
import { ManualDns, ManualSearchConsole } from "./integrations/manual.js";
import { HttpResendDomains } from "./integrations/resend.http.js";
import type { Integrations } from "./integrations/types.js";
import { HttpVercelClient } from "./integrations/vercel.http.js";

export type IntegrationMode = "fakes" | "real";

const Url = z.url().transform((v) => v.replace(/\/+$/, ""));

const EnvSchema = z.object({
  /** Rol de migraciones (dueño de las tablas, BYPASSRLS): unica credencial con la que escribe este script. */
  MIGRATOR_DATABASE_URL: z.string().min(1).optional(),
  /** Clave maestra de cifrado (32 bytes en base64): la misma de la API. */
  DATA_ENCRYPTION_KEY: z.string().min(1).optional(),
  API_URL: Url.optional(),
  FAKES_URL: Url.default("http://127.0.0.1:4010"),
  INVITATION_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  PREVIEW_PASSWORD: z.string().min(8).optional(),
  /** Rama de la que sale la vista previa. */
  PREVIEW_REF: z.string().min(1).default("main"),
  VERCEL_TOKEN: z.string().min(1).optional(),
  VERCEL_TEAM_ID: z.string().min(1).optional(),
  /** `org/repo` de GitHub donde vive el monorepo. */
  VERCEL_GIT_REPO: z
    .string()
    .regex(/^[\w.-]+\/[\w.-]+$/)
    .optional(),
  CLOUDINARY_CLOUD_NAME: z.string().min(1).optional(),
  CLOUDINARY_API_KEY: z.string().min(1).optional(),
  CLOUDINARY_API_SECRET: z.string().min(1).optional(),
  RESEND_API_KEY: z.string().min(1).optional(),
});
export type OnboardEnv = z.infer<typeof EnvSchema>;

export function parseEnv(source: Record<string, string | undefined>): OnboardEnv {
  const parsed = EnvSchema.safeParse(
    Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined && v !== "")),
  );
  if (!parsed.success) {
    // Nombra las variables, nunca sus valores.
    const names = [...new Set(parsed.error.issues.map((i) => i.path.join(".")))];
    throw new UsageError(`Entorno invalido: revise ${names.join(", ")}`);
  }
  return parsed.data;
}

export interface Settings {
  mode: IntegrationMode;
  databaseUrl: string;
  /** Valor de la variable `API_URL` del sitio de cada tenant. */
  apiUrl: string;
  invitationTtlDays: number;
  previewPassword: string | null;
  /** En modo real la vista previa SIEMPRE se protege (D1.5). */
  requirePreviewProtection: boolean;
  previewRef: string;
  gitRepo: string | null;
  encryptionKey: string | null;
}

export interface Resolved {
  settings: Settings;
  integrations: Integrations;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** Valores de PRUEBA del servidor de fakes (publicos; sin valor fuera de el). Armados en runtime: no hay literales con forma de clave. */
function fakeCloudinaryCredentials(): { cloudName: string; apiKey: string; apiSecret: string } {
  return {
    cloudName: ["smartprop", "test"].join("-"),
    apiKey: "1".padEnd(14, "0") + "1",
    apiSecret: ["test", "cloudinary", "api", "secret"].join("-"),
  };
}

function need(env: OnboardEnv, names: (keyof OnboardEnv)[]): void {
  const missing = names.filter((n) => env[n] === undefined);
  if (missing.length > 0) {
    throw new UsageError(`Faltan variables de entorno: ${missing.join(", ")}`);
  }
}

/**
 * Arma ajustes e integraciones.
 *  - `fakes` (POR DEFECTO): HTTP contra el servidor de fakes de `infra/fakes`, que debe estar en loopback
 *    (`FAKES_URL`); credenciales de prueba fijas. Nada sale a Internet.
 *  - `real`: exige `--real` y TODAS las credenciales; sin ellas termina con error de uso antes de abrir una conexion.
 */
export function resolveSettings(
  mode: IntegrationMode,
  envSource: Record<string, string | undefined>,
): Resolved {
  const env = parseEnv(envSource);
  need(env, ["MIGRATOR_DATABASE_URL"]);
  const databaseUrl = env.MIGRATOR_DATABASE_URL!;

  if (mode === "fakes") {
    const host = new URL(env.FAKES_URL).hostname;
    if (!LOOPBACK.has(host)) {
      throw new UsageError(
        "FAKES_URL debe apuntar a esta maquina (localhost); para servicios reales use --real con sus credenciales",
      );
    }
    const cloud = fakeCloudinaryCredentials();
    return {
      settings: {
        mode,
        databaseUrl,
        apiUrl: env.API_URL ?? "http://localhost:3001",
        invitationTtlDays: env.INVITATION_TTL_DAYS,
        previewPassword: env.PREVIEW_PASSWORD ?? null,
        requirePreviewProtection: false,
        previewRef: env.PREVIEW_REF,
        gitRepo: env.VERCEL_GIT_REPO ?? null,
        encryptionKey: env.DATA_ENCRYPTION_KEY ?? null,
      },
      integrations: {
        vercel: new HttpVercelClient({ baseUrl: `${env.FAKES_URL}/vercel`, token: "fake-token" }),
        assets: new HttpCloudinaryStorage({ baseUrl: `${env.FAKES_URL}/cloudinary`, ...cloud }),
        emailDomain: new HttpResendDomains({
          baseUrl: `${env.FAKES_URL}/resend`,
          apiKey: "fake-key",
        }),
        dns: new ManualDns(),
        searchConsole: new ManualSearchConsole(),
      },
    };
  }

  need(env, [
    "API_URL",
    "DATA_ENCRYPTION_KEY",
    "VERCEL_TOKEN",
    "VERCEL_GIT_REPO",
    "PREVIEW_PASSWORD",
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
    "RESEND_API_KEY",
  ]);
  if (!env.API_URL!.startsWith("https://")) {
    throw new UsageError("Con --real, API_URL debe ser https");
  }
  return {
    settings: {
      mode,
      databaseUrl,
      apiUrl: env.API_URL!,
      invitationTtlDays: env.INVITATION_TTL_DAYS,
      previewPassword: env.PREVIEW_PASSWORD!,
      requirePreviewProtection: true,
      previewRef: env.PREVIEW_REF,
      gitRepo: env.VERCEL_GIT_REPO!,
      encryptionKey: env.DATA_ENCRYPTION_KEY!,
    },
    integrations: {
      vercel: new HttpVercelClient({
        baseUrl: "https://api.vercel.com",
        token: env.VERCEL_TOKEN!,
        teamId: env.VERCEL_TEAM_ID,
      }),
      assets: new HttpCloudinaryStorage({
        baseUrl: "https://api.cloudinary.com",
        cloudName: env.CLOUDINARY_CLOUD_NAME!,
        apiKey: env.CLOUDINARY_API_KEY!,
        apiSecret: env.CLOUDINARY_API_SECRET!,
      }),
      emailDomain: new HttpResendDomains({
        baseUrl: "https://api.resend.com",
        apiKey: env.RESEND_API_KEY!,
      }),
      dns: new ManualDns(),
      searchConsole: new ManualSearchConsole(),
    },
  };
}
