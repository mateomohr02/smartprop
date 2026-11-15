import { z } from "zod";

export const EnvSchema = z.object({
  NEXT_PUBLIC_API_URL: z.url(),
  NEXT_PUBLIC_APP_URL: z.url(),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

export type Env = z.infer<typeof EnvSchema>;

/** Valida un objeto de entorno; lanza un error legible si falta algo. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const fields = result.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Variables de entorno invalidas: ${fields}`);
  }
  return result.data;
}

let cached: Env | undefined;

/**
 * Entorno validado. Es lazy para no romper el build cuando las variables aun no estan
 * definidas; Next solo inlinea `process.env.NEXT_PUBLIC_*` con acceso literal.
 */
export function getEnv(): Env {
  cached ??= parseEnv({
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NODE_ENV: process.env.NODE_ENV,
  });
  return cached;
}

/**
 * Variables SOLO de servidor. Nunca llevan el prefijo NEXT_PUBLIC_ y se leen solo desde codigo de
 * servidor (proxy, server actions, route handlers): una prueba verifica que ningun componente de
 * cliente importe los modulos que las usan.
 */
export const ServerEnvSchema = z.object({
  /** Secreto compartido con la API para firmar la IP real del visitante (condicion de seguridad A1). */
  SMARTPROP_SERVER_SECRET: z
    .string("SMARTPROP_SERVER_SECRET es obligatoria")
    .min(32, "SMARTPROP_SERVER_SECRET debe tener al menos 32 caracteres"),
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

/** Nombra solo la variable que falla; nunca repite su valor. */
export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = ServerEnvSchema.safeParse(source);
  if (!result.success) {
    const fields = result.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Variables de entorno de servidor invalidas: ${fields}`);
  }
  return result.data;
}

/**
 * Clave de SITIO de Cloudflare Turnstile (publica: va al navegador). Una por despliegue, leida en runtime por la
 * pagina de contacto. Sin clave, el formulario no se ofrece y queda el contacto por WhatsApp y email.
 */
export function getTurnstileSiteKey(
  source: Record<string, string | undefined> = process.env,
): string | undefined {
  const key = source.TURNSTILE_SITE_KEY?.trim();
  return key ? key : undefined;
}

let cachedServer: ServerEnv | undefined;

export function getServerEnv(): ServerEnv {
  cachedServer ??= parseServerEnv({
    SMARTPROP_SERVER_SECRET: process.env.SMARTPROP_SERVER_SECRET,
  });
  return cachedServer;
}
