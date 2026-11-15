/**
 * Interfaces de TODA integracion externa del script (CLAUDE.md: "toda integracion vive detras de una
 * interfaz con una implementacion real y una falsa"). Cada una tiene:
 *  - implementacion HTTP (`*.http.ts`): contra la API real o contra el servidor de fakes de `infra/fakes`
 *    segun la base URL y las credenciales que arme `factory.ts`;
 *  - implementacion en memoria (`memory.ts`): para las pruebas unitarias de la maquina de pasos.
 * Las reales NUNCA se llaman sin `--real` y credenciales explicitas (ver `factory.ts`).
 */

export interface VercelProjectSpec {
  /** `smartprop-<slug>`. */
  name: string;
  /** `apps/site` (D4). */
  rootDirectory: string;
  /** `main` (pilotos) o `release` (resto). */
  productionBranch: "main" | "release";
  /** `npx turbo-ignore @smartprop/site` (D4). */
  ignoreCommand: string;
  /** `org/repo` de GitHub; `null` = el proyecto se crea sin repositorio conectado (solo fakes). */
  gitRepo: string | null;
}

export interface VercelEnvVar {
  key: string;
  value: string;
  /** `sensitive`: Vercel no vuelve a mostrar el valor. */
  type: "plain" | "sensitive";
  target: readonly ("production" | "preview")[];
}

export interface VercelClient {
  /** Crea el proyecto si no existe (por nombre) o converge su configuracion. Idempotente. */
  ensureProject(spec: VercelProjectSpec): Promise<{ id: string; created: boolean }>;
  /** `upsert` de variables de entorno del proyecto. Idempotente. */
  upsertEnvVars(projectId: string, vars: readonly VercelEnvVar[]): Promise<void>;
  /** Protege las vistas previas con contrasena (el valor nunca se guarda ni se imprime). */
  protectPreview(projectId: string, password: string): Promise<void>;
  /** Despliegue de VISTA PREVIA (nunca produccion). */
  createPreviewDeployment(
    projectId: string,
    ref: string,
  ): Promise<{ id: string; url: string; readyState: string }>;
  getDeployment(id: string): Promise<{ id: string; readyState: string }>;
}

export interface AssetUpload {
  /** Ruta completa `smartprop/<tenantId>/site/<nombre>` (sin extension). */
  publicId: string;
  bytes: Uint8Array;
  /** Nombre de archivo con extension (define el formato). */
  filename: string;
}

export interface AssetStorage {
  exists(publicId: string): Promise<boolean>;
  /** Sube sin pisar (`overwrite=false`): repetirlo no duplica ni cambia el recurso. */
  upload(asset: AssetUpload): Promise<void>;
}

export type EmailDomainState = "not_registered" | "not_started" | "pending" | "verified" | "failed";

/** Solo LECTURA del estado del dominio en el proveedor de email: registrarlo y verificarlo es la checklist guiada (RT-18). */
export interface EmailDomainProvider {
  getStatus(domain: string): Promise<EmailDomainState>;
}

export interface ManualSetupStatus {
  /** `false` en el MVP-A (RT-18): lo hace una persona con la checklist guiada. */
  automated: boolean;
  state: "unknown" | "configured" | "missing";
}

/** Cloudflare (DNS de los clientes). En el MVP-A es checklist guiada: sin automatizacion. */
export interface DnsProvider {
  status(domain: string): Promise<ManualSetupStatus>;
}

/** Search Console (propiedad por TXT y sitemap). En el MVP-A es checklist guiada: sin automatizacion. */
export interface SearchConsoleProvider {
  status(domain: string): Promise<ManualSetupStatus>;
}

export interface Integrations {
  vercel: VercelClient;
  assets: AssetStorage;
  emailDomain: EmailDomainProvider;
  dns: DnsProvider;
  searchConsole: SearchConsoleProvider;
}
