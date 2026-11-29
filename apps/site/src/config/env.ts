import "server-only";
import { isDemoSiteHost } from "@smartprop/shared/site";
import { z } from "zod";
import { isSafeHost } from "./security-headers";
import { CLIENT_IP_HEADERS, type VisitorConfig } from "@/lib/visitor/request-info";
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
  .transform((env) => {
    const siteUrl = (env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
    return {
      ...env,
      NEXT_PUBLIC_SITE_URL: siteUrl,
      isProduction: isProductionEnv(env.VERCEL_ENV),
      // D44: un sitio de demo (`<slug>.demo.smartbusiness.ar`) nunca se indexa, ni en produccion. El host sale de la
      // variable de entorno del despliegue, nunca de la cabecera `Host` del pedido.
      isDemoSite: isDemoSiteHost(new URL(siteUrl).host),
    };
  });

/** Variables solo de servidor. `SITE_API_KEY` jamas se expone al cliente. */
const ServerOnlyEnvSchema = z.object({
  API_URL: z.url().transform((v) => v.replace(/\/+$/, "")),
  TENANT_ID: z.uuid(),
  SITE_API_KEY: z.string().min(32, "SITE_API_KEY debe tener al menos 32 caracteres"),
});

/** Espera por defecto de la segunda invalidacion (cabe en el `maxDuration` de `app/api/revalidate/route.ts`). */
export const DEFAULT_REVALIDATE_FOLLOW_UP_MS = 15_000;
export const MAX_REVALIDATE_FOLLOW_UP_MS = 25_000;

/**
 * Solo para `POST /api/revalidate`: el secreto que usa el worker (distinto de `SITE_API_KEY`). Va aparte de
 * `ServerOnlyEnvSchema` para que una variable ausente rompa la revalidacion (fail closed) y no el render.
 */
const RevalidateEnvSchema = z.object({
  TENANT_ID: z.uuid(),
  REVALIDATE_SECRET: z.string().min(32, "REVALIDATE_SECRET debe tener al menos 32 caracteres"),
  /**
   * Milisegundos que espera la segunda invalidacion de cada pedido (ver `handle-revalidate.ts`). `0` la apaga.
   * Opcional: por defecto `DEFAULT_REVALIDATE_FOLLOW_UP_MS`.
   */
  REVALIDATE_FOLLOW_UP_MS: z
    .string()
    .regex(/^\d{1,6}$/, "REVALIDATE_FOLLOW_UP_MS debe ser un entero de milisegundos")
    .optional()
    .transform((value) => (value === undefined ? DEFAULT_REVALIDATE_FOLLOW_UP_MS : Number(value)))
    .pipe(z.number().max(MAX_REVALIDATE_FOLLOW_UP_MS)),
});

export type PublicEnv = z.output<typeof PublicEnvSchema>;

/** Ruta de teselas: empieza con `/`, lleva `{z}`, `{x}` y `{y}` y ningun espacio ni caracter de marcado. */
function isTilePath(path: string): boolean {
  return (
    path.startsWith("/") &&
    !/[\s<>"'`\\]/.test(path) &&
    ["{z}", "{x}", "{y}"].every((placeholder) => path.includes(placeholder))
  );
}

export interface MapConfig {
  /** Plantilla de teselas lista para Leaflet (`https://host/{z}/{x}/{y}.png`). */
  tileUrl: string;
  /** Atribucion del proveedor (texto plano: el sitio la dibuja, Leaflet no interpreta HTML). */
  attribution: string;
}

export interface MediaConfig {
  /** Nombre publico de la cuenta de Cloudinary; sin el, las fotos no se dibujan. */
  cloudinaryCloudName: string | undefined;
  /** `null` si no hay proveedor de teselas configurado: el sitio no muestra el mapa. */
  map: MapConfig | null;
}

/**
 * Configuracion de medios y mapa, de lectura en runtime (valores PUBLICOS: nombre de cuenta y origen de teselas).
 * Falla cerrado sin romper el render: un valor invalido se trata como no configurado.
 *  - `CLOUDINARY_CLOUD_NAME`: nombre de la cuenta.
 *  - `MAP_TILES_ORIGIN` (`https://host`, el mismo que usa la CSP), `MAP_TILES_PATH` (por defecto
 *    `/{z}/{x}/{y}.png`) y `MAP_TILES_ATTRIBUTION` (por defecto la de OpenStreetMap).
 */
export function parseMediaEnv(source: Source): MediaConfig {
  const cloud = source.CLOUDINARY_CLOUD_NAME?.trim();
  const cloudinaryCloudName =
    cloud && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(cloud) ? cloud : undefined;

  let map: MapConfig | null = null;
  const rawOrigin = source.MAP_TILES_ORIGIN?.trim();
  if (rawOrigin) {
    try {
      const url = new URL(rawOrigin);
      const path = source.MAP_TILES_PATH?.trim() || "/{z}/{x}/{y}.png";
      if (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        isSafeHost(url.host) &&
        isTilePath(path)
      ) {
        map = {
          tileUrl: `${url.origin}${path}`,
          attribution: (
            source.MAP_TILES_ATTRIBUTION?.trim() || "© OpenStreetMap contributors"
          ).slice(0, 200),
        };
      }
    } catch {
      map = null;
    }
  }
  return { cloudinaryCloudName, map };
}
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

export function getMediaConfig(): MediaConfig {
  return parseMediaEnv(process.env);
}

/**
 * De donde sale la IP del visitante (formulario y beacon), de lectura en runtime. Un valor invalido o ausente cae
 * al defecto seguro (la cabecera que fija Vercel, sin Cloudflare): nunca amplia la confianza.
 *  - `CLIENT_IP_HEADER`: `x-vercel-forwarded-for` (defecto) o `x-real-ip`. NUNCA `x-forwarded-for`.
 *  - `CF_ORIGIN_SECRET` (>= 32 caracteres): si Cloudflare hace de proxy delante del sitio, el secreto que su regla de
 *    transformacion agrega en `x-sp-cf-secret`; solo con el, `cf-connecting-ip` es de fiar.
 */
export function parseVisitorEnv(source: Source): VisitorConfig {
  const header = source.CLIENT_IP_HEADER?.trim().toLowerCase();
  const secret = source.CF_ORIGIN_SECRET?.trim();
  return {
    clientIpHeader: CLIENT_IP_HEADERS.find((h) => h === header) ?? "x-vercel-forwarded-for",
    cfOriginSecret: secret && secret.length >= 32 ? secret : undefined,
  };
}

/**
 * Aviso de arranque (sin el valor): `CF_ORIGIN_SECRET` existe pero es corto, asi que `parseVisitorEnv` lo ignora y
 * `cf-connecting-ip` NUNCA se usara; sin el aviso la mala configuracion pasaria desapercibida.
 */
export function visitorEnvWarnings(source: Source): string[] {
  const secret = source.CF_ORIGIN_SECRET?.trim();
  return secret && secret.length < 32
    ? ["CF_ORIGIN_SECRET tiene menos de 32 caracteres: se ignora y no se usara la IP de Cloudflare"]
    : [];
}

export function getVisitorConfig(): VisitorConfig {
  return parseVisitorEnv(process.env);
}

/**
 * Clave de SITIO de Cloudflare Turnstile (publica: va al navegador). Una por despliegue, de lectura en runtime. Sin
 * ella el formulario no se ofrece (queda el respaldo de WhatsApp y telefono): no hay forma de pasar el control.
 */
export function parseTurnstileSiteKey(source: Source): string | undefined {
  const key = source.TURNSTILE_SITE_KEY?.trim();
  return key && /^[0-9A-Za-z_-]{10,64}$/.test(key) ? key : undefined;
}

export function getTurnstileSiteKey(): string | undefined {
  return parseTurnstileSiteKey(process.env);
}

/** Entorno de la revalidacion, validado en cada llamada (el handler responde 500 generico si falta). */
export function getRevalidateEnv(): RevalidateEnv {
  return parseRevalidateEnv(process.env);
}
