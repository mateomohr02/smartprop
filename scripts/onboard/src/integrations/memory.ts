import { StepError } from "../errors.js";
import type {
  AssetStorage,
  AssetUpload,
  DnsProvider,
  EmailDomainProvider,
  EmailDomainState,
  Integrations,
  ManualSetupStatus,
  SearchConsoleProvider,
  VercelClient,
  VercelEnvVar,
  VercelProjectSpec,
} from "./types.js";

/**
 * Fakes EN MEMORIA de cada integracion (pruebas unitarias de la maquina de pasos). Registran las llamadas y
 * permiten inyectar fallas. La variante HTTP contra `infra/fakes` es la de `factory.ts` (modo por defecto).
 */
export class MemoryVercel implements VercelClient {
  projects = new Map<
    string,
    { id: string; spec: VercelProjectSpec; env: Map<string, VercelEnvVar>; passwordSet: boolean }
  >();
  deployments = new Map<string, { id: string; projectId: string; readyState: string }>();
  calls: string[] = [];
  /** Falla la proxima llamada a esta operacion (una vez). */
  failNext = new Set<string>();
  /** Estados por los que pasa un despliegue nuevo antes de `READY`. */
  deploymentStates: string[] = ["READY"];
  private counter = 0;

  private maybeFail(operation: string): void {
    this.calls.push(operation);
    if (this.failNext.delete(operation)) {
      throw new StepError("VERCEL_UNAVAILABLE", `vercel: fallo ${operation} (HTTP 503)`);
    }
  }

  ensureProject(spec: VercelProjectSpec): Promise<{ id: string; created: boolean }> {
    this.maybeFail("ensureProject");
    const found = [...this.projects.values()].find((p) => p.spec.name === spec.name);
    if (found) {
      found.spec = spec;
      return Promise.resolve({ id: found.id, created: false });
    }
    this.counter += 1;
    const id = `prj_mem${String(this.counter)}`;
    this.projects.set(id, { id, spec, env: new Map(), passwordSet: false });
    return Promise.resolve({ id, created: true });
  }

  upsertEnvVars(projectId: string, vars: readonly VercelEnvVar[]): Promise<void> {
    this.maybeFail("upsertEnvVars");
    const project = this.projects.get(projectId);
    if (!project) throw new StepError("VERCEL_FAILED", "vercel: proyecto inexistente");
    for (const variable of vars) project.env.set(variable.key, variable);
    return Promise.resolve();
  }

  protectPreview(projectId: string, password: string): Promise<void> {
    this.maybeFail("protectPreview");
    const project = this.projects.get(projectId);
    if (!project || password === "")
      throw new StepError("VERCEL_FAILED", "vercel: no se pudo proteger");
    project.passwordSet = true;
    return Promise.resolve();
  }

  createPreviewDeployment(
    projectId: string,
    _ref: string,
  ): Promise<{ id: string; url: string; readyState: string }> {
    this.maybeFail("createPreviewDeployment");
    this.counter += 1;
    const id = `dpl_mem${String(this.counter)}`;
    this.deployments.set(id, { id, projectId, readyState: this.deploymentStates[0] ?? "READY" });
    this.polls.set(id, 0);
    return Promise.resolve({ id, url: `${id}.preview.test`, readyState: "QUEUED" });
  }

  private polls = new Map<string, number>();

  getDeployment(id: string): Promise<{ id: string; readyState: string }> {
    this.maybeFail("getDeployment");
    const deployment = this.deployments.get(id);
    if (!deployment) throw new StepError("VERCEL_FAILED", "vercel: despliegue inexistente");
    const n = this.polls.get(id) ?? 0;
    this.polls.set(id, n + 1);
    const states = this.deploymentStates;
    return Promise.resolve({ id, readyState: states[Math.min(n, states.length - 1)] ?? "READY" });
  }
}

export class MemoryAssets implements AssetStorage {
  stored = new Map<string, number>();
  uploads = 0;
  failOnUploadNumber: number | null = null;

  exists(publicId: string): Promise<boolean> {
    return Promise.resolve(this.stored.has(publicId));
  }

  upload(asset: AssetUpload): Promise<void> {
    this.uploads += 1;
    if (this.failOnUploadNumber === this.uploads) {
      throw new StepError(
        "CLOUDINARY_UNAVAILABLE",
        "cloudinary: fallo subir un recurso (HTTP 503)",
      );
    }
    this.stored.set(asset.publicId, asset.bytes.length);
    return Promise.resolve();
  }
}

export class MemoryEmailDomains implements EmailDomainProvider {
  states = new Map<string, EmailDomainState>();
  getStatus(domain: string): Promise<EmailDomainState> {
    return Promise.resolve(this.states.get(domain) ?? "not_registered");
  }
}

export class MemoryManual implements DnsProvider, SearchConsoleProvider {
  status(_domain: string): Promise<ManualSetupStatus> {
    return Promise.resolve({ automated: false, state: "unknown" });
  }
}

export function memoryIntegrations(): Integrations & {
  vercel: MemoryVercel;
  assets: MemoryAssets;
  emailDomain: MemoryEmailDomains;
} {
  return {
    vercel: new MemoryVercel(),
    assets: new MemoryAssets(),
    emailDomain: new MemoryEmailDomains(),
    dns: new MemoryManual(),
    searchConsole: new MemoryManual(),
  };
}
