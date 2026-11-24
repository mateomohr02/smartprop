import { deliverMpEvent } from "./routes/mercadopago.js";
import { MercadoPagoSimulator, type MpPayment, type MpPreapproval } from "./mp-sim.js";
import type { ServiceName } from "./services.js";

export type { MpPayment, MpPreapproval };

export interface Fault {
  service: ServiceName;
  status: number;
  /** Cuantas respuestas fallar; null = hasta que se limpie. */
  remaining: number | null;
  /** Si se indica, solo aplica a rutas que contengan este texto. */
  pathContains?: string | undefined;
  body?: unknown;
}

export interface MpWebhookDelivery {
  url: string;
  status: number | null;
  error: string | null;
  headers: Record<string, string>;
  body: unknown;
}

export interface VercelDomain {
  name: string;
  projectId: string;
  verified: boolean;
}
export interface VercelDeployment {
  id: string;
  projectId: string;
  readyState: string;
  target: string;
  createdAt: number;
}
export interface VercelProject {
  id: string;
  name: string;
  env: { key: string; value: string; target: string[] }[];
  productionDeploymentId: string | null;
  /** Configuracion que el script `onboard` fija (Root Directory, rama de produccion, Ignored Build Step, repo...). */
  settings?: Record<string, unknown>;
  /** La vista previa esta protegida con contrasena (el valor nunca se guarda). */
  previewPasswordProtected?: boolean;
}

export interface CloudinaryUpload {
  public_id: string;
  bytes: number;
  format: string;
  folder: string;
  /** Tipo de recurso REAL (el que Cloudinary deduce del archivo), no el de la URL (`auto` incluido). */
  resource_type: "image" | "video" | "raw";
}

export interface CloudinaryDestroy {
  public_id: string;
  resource_type: "image" | "video" | "raw";
  /** `ok` si el recurso existia; `not found` si no (la API real responde 200 con ese texto). */
  result: "ok" | "not found";
}

export interface SentEmail {
  id: string;
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  receivedAt: string;
}
export interface ResendDomain {
  id: string;
  name: string;
  status: "not_started" | "pending" | "verified" | "failed";
}

/** Cuenta que ofrece la pantalla "elegir cuenta" del proveedor OIDC falso (D28). */
export interface GoogleAccount {
  sub: string;
  email: string;
  name: string;
  emailVerified: boolean;
}
export interface GoogleCode {
  account: GoogleAccount;
  nonce: string;
  codeChallenge: string;
  redirectUri: string;
  expiresAt: number;
}
/** Defecto que se aplica al proximo `id_token` que firme el fake. */
export type GoogleTokenFault =
  "bad_signature" | "wrong_nonce" | "wrong_audience" | "expired" | "email_unverified";

/** Estado en memoria de todos los fakes. `reset()` lo deja como recien arrancado. */
export class FakeState {
  faults: Fault[] = [];
  latencyMs: Partial<Record<ServiceName, number>> = {};
  counters: Record<string, number> = {};
  requestLog: { service: ServiceName; method: string; path: string; status: number }[] = [];

  /** Simulador de Mercado Pago (D43): preferencias, preaprobaciones, pagos y sus webhooks. */
  mp: MercadoPagoSimulator = new MercadoPagoSimulator({
    deliver: (event) => deliverMpEvent(this, event),
  });
  mpWebhooks: MpWebhookDelivery[] = [];

  get mpPreapprovals(): Map<string, MpPreapproval> {
    return this.mp.preapprovals;
  }
  get mpPayments(): Map<string, MpPayment> {
    return this.mp.payments;
  }

  vercelProjects = new Map<string, VercelProject>();
  vercelDomains = new Map<string, VercelDomain>();
  vercelDeployments = new Map<string, VercelDeployment>();

  cloudinaryUploads: CloudinaryUpload[] = [];
  cloudinaryRejected: { reason: string }[] = [];
  cloudinaryDestroyed: CloudinaryDestroy[] = [];
  /**
   * Modo de carpetas de la cuenta. `fixed`: `folder` se antepone al `public_id` (lo que SmartProp exige).
   * `dynamic`: `folder` solo fija la carpeta de ubicacion (`asset_folder`) y el `public_id` NO lleva prefijo.
   */
  cloudinaryFolderMode: "fixed" | "dynamic" = "fixed";
  /** Consultas de la Admin API (`resources/...`) que llegaron con credenciales validas. */
  cloudinaryLookups: { public_id: string; resource_type: string; found: boolean }[] = [];

  emails: SentEmail[] = [];
  /** `Idempotency-Key` de Resend -> id y huella del primer envio (misma clave y mismo cuerpo = mismo id, sin reenviar). */
  emailIdempotency = new Map<string, { id: string; fingerprint: string }>();
  resendDomains = new Map<string, ResendDomain>();

  googleAccounts: GoogleAccount[] = [];
  googleCodes = new Map<string, GoogleCode>();
  googleTokenFaults: GoogleTokenFault[] = [];

  reset(): void {
    this.googleAccounts = [];
    this.googleCodes.clear();
    this.googleTokenFaults = [];
    this.faults = [];
    this.latencyMs = {};
    this.counters = {};
    this.requestLog = [];
    this.mp.reset();
    this.mpWebhooks = [];
    this.vercelProjects.clear();
    this.vercelDomains.clear();
    this.vercelDeployments.clear();
    this.cloudinaryUploads = [];
    this.cloudinaryRejected = [];
    this.cloudinaryDestroyed = [];
    this.cloudinaryFolderMode = "fixed";
    this.cloudinaryLookups = [];
    this.emails = [];
    this.emailIdempotency.clear();
    this.resendDomains.clear();
  }

  /** Ids deterministas (`prefix_1`, `prefix_2`...) para que las pruebas sean repetibles. */
  nextId(prefix: string): string {
    const n = (this.counters[prefix] ?? 0) + 1;
    this.counters[prefix] = n;
    return `${prefix}_${n}`;
  }

  /** Devuelve la falla que aplica a esta request (consumiendo un uso) o undefined. */
  takeFault(service: ServiceName, path: string): Fault | undefined {
    const fault = this.faults.find(
      (f) =>
        f.service === service &&
        (f.remaining === null || f.remaining > 0) &&
        (!f.pathContains || path.includes(f.pathContains)),
    );
    if (fault && fault.remaining !== null) fault.remaining -= 1;
    return fault;
  }
}
