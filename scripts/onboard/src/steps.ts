import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import {
  TenantSiteSchema,
  onboardStepIdempotencyKey,
  releaseBranchForWave,
  type OnboardingStep,
  type OnboardingStepProgress,
  type TenantSite,
} from "@smartprop/shared";
import { isDeepStrictEqual } from "node:util";
import type { OnboardInput } from "./args.js";
import type { Settings } from "./config.js";
import { generateSecret, type Cipher } from "./crypto.js";
import { StepError } from "./errors.js";
import type { Integrations } from "./integrations/types.js";
import type { OnboardingStore, TenantRow } from "./store.js";
import { SITE_ENV_VARS, VERCEL_PROJECT_SETTINGS, type SiteEnvKey } from "./vercel-template.js";

export interface OnboardDeps {
  store: OnboardingStore;
  integrations: Integrations;
  cipher: Cipher | null;
  settings: Settings;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
}

export interface StepContext {
  tenant: TenantRow;
  input: OnboardInput;
  progress: OnboardingStepProgress;
  deps: OnboardDeps;
}

export interface StepOutcome {
  resourceId?: string | null;
  /** Texto corto para la salida (sin secretos ni datos personales). */
  note?: string;
}

export type StepHandler = (ctx: StepContext) => Promise<StepOutcome>;

/** Que hace cada paso (salida del `--dry-run` y de la corrida). */
export const STEP_DESCRIPTIONS: Readonly<Record<OnboardingStep, string>> = {
  create_tenant: "Tenant en provisioning",
  create_site: "TenantSite (borrador) validado con TenantSiteSchema",
  generate_secrets: "REVALIDATE_SECRET y SITE_API_KEY generados y guardados cifrados",
  upload_assets: "Imagenes a Cloudinary (smartprop/<tenantId>/site/)",
  invite_owner: "Invitacion del dueño (email por outbox)",
  create_vercel_project: "Proyecto de Vercel (apps/site, rama segun la tanda, Ignored Build Step)",
  set_env_vars: "Variables de entorno del proyecto de Vercel",
  deploy_preview: "Vista previa protegida (sin produccion)",
};

export const ASSET_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif"] as const;
export const MAX_ASSET_BYTES = 10 * 1024 * 1024;
export const MAX_ASSETS = 100;
export const SITE_ASSETS_FOLDER = (tenantId: string): string => `smartprop/${tenantId}/site`;
const DEPLOY_POLL_MS = 3_000;
const DEPLOY_MAX_POLLS = 100;

/** Nombre de recurso de Cloudinary a partir del archivo: minusculas, `a-z0-9-_`. */
export function assetName(filename: string): string {
  const base = basename(filename, extname(filename)).toLowerCase();
  return base.replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
}

export function listAssets(dir: string): { file: string; publicName: string }[] {
  const files = readdirSync(dir)
    .filter((f) => (ASSET_EXTENSIONS as readonly string[]).includes(extname(f).toLowerCase()))
    .sort();
  if (files.length > MAX_ASSETS) {
    throw new StepError(
      "ASSETS_TOO_MANY",
      `Hay mas de ${String(MAX_ASSETS)} imagenes en la carpeta`,
    );
  }
  const seen = new Set<string>();
  return files.map((file) => {
    const publicName = assetName(file);
    if (publicName === "" || seen.has(publicName)) {
      throw new StepError(
        "ASSET_NAME_CONFLICT",
        "Dos imagenes tienen el mismo nombre o un nombre vacio",
      );
    }
    seen.add(publicName);
    return { file, publicName };
  });
}

/** Lee y valida el JSON de `TenantSite`. Los mensajes nombran campos, nunca valores. */
export function readSiteConfigFile(path: string): TenantSite {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new StepError(
      "SITE_CONFIG_UNREADABLE",
      "El archivo de configuracion del sitio no se pudo leer o no es JSON",
    );
  }
  const parsed = TenantSiteSchema.safeParse(raw);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((i) => i.path.join(".") || "(raiz)"))]
      .slice(0, 5)
      .join(", ");
    throw new StepError(
      "SITE_CONFIG_INVALID",
      `La configuracion del sitio no es valida (campos: ${fields})`,
    );
  }
  return parsed.data;
}

function requireCipher(deps: OnboardDeps): Cipher {
  if (!deps.cipher) {
    throw new StepError(
      "ENCRYPTION_KEY_MISSING",
      "Falta DATA_ENCRYPTION_KEY para manejar los secretos del tenant",
    );
  }
  return deps.cipher;
}

function aad(tenantId: string): string {
  return tenantId.toLowerCase();
}

export function createStepHandlers(): Record<OnboardingStep, StepHandler> {
  return {
    // El Tenant (y la corrida) ya los dejo listos `ensureTenant`/`openRun`; el paso confirma el estado.
    create_tenant({ tenant }) {
      if (tenant.status !== "provisioning") {
        throw new StepError("TENANT_NOT_PROVISIONING", "El tenant no esta en provisioning");
      }
      return Promise.resolve({ resourceId: tenant.id });
    },

    async create_site({ tenant, input, deps }) {
      const current = await deps.store.readSiteDraft(tenant.id);
      if (input.siteConfigPath !== null) {
        const config = readSiteConfigFile(input.siteConfigPath);
        if (current !== null && !isDeepStrictEqual(current, JSON.parse(JSON.stringify(config)))) {
          // No se pisa un borrador distinto (puede venir del editor): lo resuelve una persona.
          throw new StepError(
            "SITE_CONFIG_CONFLICT",
            "El tenant ya tiene un borrador distinto del archivo; editelo desde el backoffice o quite --site-config",
          );
        }
        if (current === null) await deps.store.writeSiteDraft(tenant.id, config);
        return { note: current === null ? "borrador creado" : "borrador ya cargado" };
      }
      if (current === null) {
        throw new StepError(
          "SITE_CONFIG_MISSING",
          "El tenant no tiene configuracion del sitio: pase --site-config",
        );
      }
      const parsed = TenantSiteSchema.safeParse(current);
      if (!parsed.success) {
        throw new StepError("SITE_CONFIG_INVALID", "El borrador del sitio guardado no es valido");
      }
      return { note: "borrador existente validado" };
    },

    async generate_secrets({ tenant, deps }) {
      const cipher = requireCipher(deps);
      // Releer: nunca se regenera un secreto existente (el sitio desplegado dejaria de funcionar).
      const fresh = (await deps.store.findTenant(tenant.slug)) ?? tenant;
      const secrets: { revalidateSecretEnc?: string; siteApiKeyEnc?: string } = {};
      if (!fresh.revalidateSecretEnc) {
        secrets.revalidateSecretEnc = cipher.encrypt(generateSecret(), aad(tenant.id));
      }
      if (!fresh.siteApiKeyEnc)
        secrets.siteApiKeyEnc = cipher.encrypt(generateSecret(), aad(tenant.id));
      if (Object.keys(secrets).length > 0) await deps.store.saveSecrets(tenant.id, secrets);
      return {
        note: Object.keys(secrets).length > 0 ? "secretos generados" : "secretos ya existian",
      };
    },

    async upload_assets({ tenant, input, deps }) {
      if (input.assetsDir === null) return { note: "sin imagenes (--assets no indicado)" };
      const folder = SITE_ASSETS_FOLDER(tenant.id);
      const assets = listAssets(input.assetsDir);
      let uploaded = 0;
      for (const { file, publicName } of assets) {
        const publicId = `${folder}/${publicName}`;
        if (await deps.integrations.assets.exists(publicId)) continue;
        const path = join(input.assetsDir, file);
        if (statSync(path).size > MAX_ASSET_BYTES) {
          throw new StepError("ASSET_TOO_LARGE", "Una imagen supera los 10 MB");
        }
        await deps.integrations.assets.upload({
          publicId,
          bytes: readFileSync(path),
          filename: file,
        });
        uploaded += 1;
      }
      return {
        resourceId: folder,
        note: `${String(assets.length)} imagenes (${String(uploaded)} subidas, ${String(assets.length - uploaded)} ya estaban)`,
      };
    },

    async invite_owner({ tenant, input, deps }) {
      if (input.owner === null) {
        throw new StepError(
          "OWNER_REQUIRED",
          "Faltan --owner-email y --owner-name para invitar al dueño",
        );
      }
      const expiresAt = new Date(
        deps.now().getTime() + deps.settings.invitationTtlDays * 86_400_000,
      );
      const { resourceId, created } = await deps.store.inviteOwner({
        tenantId: tenant.id,
        email: input.owner.email,
        name: input.owner.name,
        idempotencyKey: onboardStepIdempotencyKey(tenant.id, "invite_owner"),
        expiresAt,
      });
      return {
        resourceId,
        note: created ? "invitacion creada y email encolado" : "invitacion ya existia",
      };
    },

    async create_vercel_project({ tenant, deps }) {
      const { id, created } = await deps.integrations.vercel.ensureProject({
        name: `smartprop-${tenant.slug}`,
        rootDirectory: VERCEL_PROJECT_SETTINGS.rootDirectory,
        productionBranch: releaseBranchForWave(tenant.wave),
        ignoreCommand: VERCEL_PROJECT_SETTINGS.commandForIgnoringBuildStep,
        gitRepo: deps.settings.gitRepo,
      });
      if (tenant.vercelProjectId !== id) await deps.store.saveVercelProject(tenant.id, id);
      return {
        resourceId: id,
        note: created ? "proyecto creado" : "proyecto ya existia (configuracion convergida)",
      };
    },

    async set_env_vars({ tenant, deps }) {
      const cipher = requireCipher(deps);
      const fresh = await deps.store.findTenant(tenant.slug);
      if (!fresh?.vercelProjectId || !fresh.revalidateSecretEnc || !fresh.siteApiKeyEnc) {
        throw new StepError(
          "TENANT_INCOMPLETE",
          "Faltan el proyecto de Vercel o los secretos del tenant",
        );
      }
      // Valores de cada variable de la plantilla (`SITE_ENV_VARS`). Los secretos se descifran solo aca, en memoria.
      const values: Record<SiteEnvKey, string | null> = {
        TENANT_ID: tenant.id,
        API_URL: deps.settings.apiUrl,
        REVALIDATE_SECRET: cipher.decrypt(fresh.revalidateSecretEnc, aad(tenant.id)),
        SITE_API_KEY: cipher.decrypt(fresh.siteApiKeyEnc, aad(tenant.id)),
        // El sitio la exige en produccion (dominio propio del tenant); la vista previa no la usa.
        NEXT_PUBLIC_SITE_URL: tenant.domain ? `https://${tenant.domain}` : null,
      };
      const vars = SITE_ENV_VARS.flatMap((spec) => {
        const value = values[spec.key];
        return value === null
          ? []
          : [{ key: spec.key, value, type: spec.type, target: spec.target }];
      });
      await deps.integrations.vercel.upsertEnvVars(fresh.vercelProjectId, vars);
      return { note: vars.map((v) => v.key).join(", ") };
    },

    async deploy_preview({ tenant, deps }) {
      const projectId = (await deps.store.findTenant(tenant.slug))?.vercelProjectId;
      if (!projectId)
        throw new StepError("TENANT_INCOMPLETE", "El tenant no tiene proyecto de Vercel");
      const { vercel } = deps.integrations;
      if (deps.settings.previewPassword !== null) {
        await vercel.protectPreview(projectId, deps.settings.previewPassword);
      } else if (deps.settings.requirePreviewProtection) {
        throw new StepError(
          "PREVIEW_PROTECTION_MISSING",
          "La vista previa debe quedar protegida con contraseña",
        );
      }
      // Una vista previa fallida no tiene efecto en produccion: cada reintento crea una nueva.
      const deploymentId = (
        await vercel.createPreviewDeployment(projectId, deps.settings.previewRef)
      ).id;
      for (let poll = 0; poll < DEPLOY_MAX_POLLS; poll += 1) {
        const state = (await vercel.getDeployment(deploymentId)).readyState;
        if (state === "READY") return { resourceId: deploymentId, note: "vista previa lista" };
        if (state === "ERROR" || state === "CANCELED") {
          throw new StepError("DEPLOY_FAILED", "El despliegue de la vista previa fallo en Vercel");
        }
        await deps.sleep(DEPLOY_POLL_MS);
      }
      throw new StepError("DEPLOY_TIMEOUT", "La vista previa no estuvo lista a tiempo");
    },
  };
}
