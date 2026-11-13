import "server-only";
import { z } from "zod";
import { isProductionEnv } from "./indexing";

const VercelEnv = z.enum(["production", "preview", "development"]);

const NodeEnv = z.enum(["development", "test", "production"]).default("development");

/** Variables que el navegador puede ver. Nunca van secretos aca. */
const PublicEnvSchema = z
  .object({
    NEXT_PUBLIC_SITE_URL: z.url().optional(),
    VERCEL_ENV: VercelEnv.optional(),
    NODE_ENV: NodeEnv,
  })
  .superRefine((env, ctx) => {
    if (isProductionEnv(env.VERCEL_ENV) && !env.NEXT_PUBLIC_SITE_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["NEXT_PUBLIC_SITE_URL"],
        message: "Obligatoria en produccion (dominio propio del tenant)",
      });
    }
  })
  .transform((env) => ({
    ...env,
    NEXT_PUBLIC_SITE_URL: (env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/+$/, ""),
    isProduction: isProductionEnv(env.VERCEL_ENV),
  }));

/** Variables solo de servidor. `SITE_API_KEY` jamas se expone al cliente. */
const ServerOnlyEnvSchema = z.object({
  API_URL: z.url().transform((v) => v.replace(/\/+$/, "")),
  TENANT_ID: z.uuid(),
  SITE_API_KEY: z.string().min(32, "SITE_API_KEY debe tener al menos 32 caracteres"),
});

/**
 * Solo para `POST /api/revalidate`: el secreto que usa el worker (distinto de `SITE_API_KEY`). Va aparte de
 * `ServerOnlyEnvSchema` para que una variable ausente rompa la revalidacion (fail closed) y no el render.
 */
const RevalidateEnvSchema = z.object({
  TENANT_ID: z.uuid(),
  REVALIDATE_SECRET: z.string().min(32, "REVALIDATE_SECRET debe tener al menos 32 caracteres"),
});

export type PublicEnv = z.output<typeof PublicEnvSchema>;
export type ServerEnv = PublicEnv & z.output<typeof ServerOnlyEnvSchema>;

export type RevalidateEnv = z.output<typeof RevalidateEnvSchema>;

type Source = Record<string, string | undefined>;

function formatIssues(error: z.ZodError): string {
  // Solo rutas y mensajes: nunca los valores recibidos (podrian ser secretos).
  return error.issues.map((i) => `${i.path.join(".") || "(env)"}: ${i.message}`).join("; ");
}

export function parsePublicEnv(source: Source): PublicEnv {
  const result = PublicEnvSchema.safeParse(source);
  if (!result.success) throw new Error(`Entorno invalido: ${formatIssues(result.error)}`);
  return result.data;
}

export function parseServerEnv(source: Source): ServerEnv {
  const pub = PublicEnvSchema.safeParse(source);
  const priv = ServerOnlyEnvSchema.safeParse(source);
  if (!pub.success || !priv.success) {
    const issues = [pub, priv].flatMap((r) => (r.success ? [] : [formatIssues(r.error)]));
    throw new Error(`Entorno invalido: ${issues.join("; ")}`);
  }
  return { ...pub.data, ...priv.data };
}

export function parseRevalidateEnv(source: Source): RevalidateEnv {
  const result = RevalidateEnvSchema.safeParse(source);
  if (!result.success) throw new Error(`Entorno invalido: ${formatIssues(result.error)}`);
  return result.data;
}

/** Entorno publico (layout, metadata, robots). No exige secretos, asi el build no los necesita. */
export function getPublicEnv(): PublicEnv {
  return parsePublicEnv(process.env);
}

let cachedServerEnv: ServerEnv | undefined;

/** Entorno completo, validado de forma perezosa en el primer uso del servidor. */
export function getServerEnv(): ServerEnv {
  cachedServerEnv ??= parseServerEnv(process.env);
  return cachedServerEnv;
}

/** Entorno de la revalidacion, validado en cada llamada (el handler responde 500 generico si falta). */
export function getRevalidateEnv(): RevalidateEnv {
  return parseRevalidateEnv(process.env);
}
