import { isAbsolute, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  NewTenantSlugSchema,
  TenantDomainSchema,
  TenantSlugSchema,
  TenantTimezoneSchema,
  WaveSchema,
} from "@smartprop/shared";
import { z } from "zod";
import type { IntegrationMode } from "./config.js";
import { UsageError } from "./errors.js";

export interface OnboardInput {
  slug: string;
  timezone: string | null;
  domain: string | null;
  /** 0 = piloto (sigue `main`), 1 = resto (sigue `release`). */
  wave: number;
  siteConfigPath: string | null;
  assetsDir: string | null;
  /** Solo se usa para invitar; nunca se guarda en `OnboardingRun`. */
  owner: { email: string; name: string } | null;
  dryRun: boolean;
  mode: IntegrationMode;
}

export const ONBOARD_USAGE = `Uso: pnpm onboard <slug> [opciones]

  --timezone <IANA>        zona horaria (America/Argentina/Cordoba); obligatoria si el tenant todavia no existe
  --domain <host>          dominio propio del cliente (inmobiliaria.com.ar); obligatorio si el tenant todavia no existe
  --wave <0|1>             0 = piloto (sigue main), 1 = resto (sigue release). Por defecto 1
  --site-config <archivo>  JSON de TenantSite; obligatorio si el tenant todavia no tiene borrador
  --assets <carpeta>       imagenes a subir a Cloudinary (png, jpg, jpeg, webp, svg, gif)
  --owner-email <email>    email del dueño (solo para invitarlo; NO se guarda en OnboardingRun)
  --owner-name <nombre>    nombre del dueño
  --dry-run                muestra que haria cada paso sin ejecutar nada ni escribir
  --real                   usa Vercel, Cloudinary y Resend REALES (exige todas las credenciales); por defecto, los fakes locales

Codigos de salida: 0 completo (o dry-run) · 1 un paso fallo (reintentable: vuelva a ejecutar) · 2 uso o entorno invalido
· 3 ya hay otro onboard de ese slug en curso · 4 el tenant no esta en provisioning`;

const EmailSchema = z.email().max(254);
const OwnerNameSchema = z.string().trim().min(1).max(120);

function fromCwd(path: string, cwd: string): string {
  return isAbsolute(path) ? path : resolve(cwd, path);
}

function first(issue: z.ZodError): string {
  return issue.issues[0]?.message ?? "valor invalido";
}

export function parseOnboardArgs(argv: readonly string[], cwd: string): OnboardInput {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        timezone: { type: "string" },
        domain: { type: "string" },
        wave: { type: "string" },
        "site-config": { type: "string" },
        assets: { type: "string" },
        "owner-email": { type: "string" },
        "owner-name": { type: "string" },
        "dry-run": { type: "boolean", default: false },
        real: { type: "boolean", default: false },
      },
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : "argumentos invalidos");
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) throw new UsageError("Falta el slug del tenant");
  const slugRaw = positionals[0]!;
  const slug = TenantSlugSchema.safeParse(slugRaw);
  if (!slug.success || slugRaw.startsWith("-")) throw new UsageError("El slug no es valido");

  const str = (name: string): string | null => {
    const v = values[name];
    return typeof v === "string" ? v : null;
  };

  const timezoneRaw = str("timezone");
  let timezone: string | null = null;
  if (timezoneRaw !== null) {
    const r = TenantTimezoneSchema.safeParse(timezoneRaw);
    if (!r.success) throw new UsageError(`--timezone: ${first(r.error)}`);
    timezone = r.data;
  }
  const domainRaw = str("domain");
  let domain: string | null = null;
  if (domainRaw !== null) {
    const r = TenantDomainSchema.safeParse(domainRaw);
    if (!r.success) throw new UsageError(`--domain: ${first(r.error)}`);
    domain = r.data;
  }
  const waveRaw = str("wave");
  const wave = waveRaw === null ? 1 : Number(waveRaw);
  if (!WaveSchema.safeParse(wave).success)
    throw new UsageError("--wave debe ser 0 (piloto) o 1 (resto)");

  const emailRaw = str("owner-email");
  const nameRaw = str("owner-name");
  let owner: OnboardInput["owner"] = null;
  if (emailRaw !== null || nameRaw !== null) {
    if (emailRaw === null || nameRaw === null) {
      throw new UsageError("--owner-email y --owner-name van juntos");
    }
    const email = EmailSchema.safeParse(emailRaw);
    if (!email.success) throw new UsageError("--owner-email no es un email valido");
    const name = OwnerNameSchema.safeParse(nameRaw);
    if (!name.success) throw new UsageError("--owner-name debe tener entre 1 y 120 caracteres");
    owner = { email: email.data, name: name.data };
  }

  const siteConfig = str("site-config");
  const assets = str("assets");
  return {
    slug: slug.data,
    timezone,
    domain,
    wave,
    siteConfigPath: siteConfig === null ? null : fromCwd(siteConfig, cwd),
    assetsDir: assets === null ? null : fromCwd(assets, cwd),
    owner,
    dryRun: values["dry-run"] === true,
    mode: values.real === true ? "real" : "fakes",
  };
}

/** El slug de un tenant NUEVO es mas estricto (reservados, etc.). */
export function assertNewSlug(slug: string): void {
  const r = NewTenantSlugSchema.safeParse(slug);
  if (!r.success)
    throw new UsageError(`El slug no es valido para un tenant nuevo: ${first(r.error)}`);
}
