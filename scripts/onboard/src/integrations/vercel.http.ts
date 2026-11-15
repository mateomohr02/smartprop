import { IntegrationError } from "../errors.js";
import { asRecord, asString, callJson, type HttpOptions } from "./http.js";
import type { VercelClient, VercelEnvVar, VercelProjectSpec } from "./types.js";

export interface HttpVercelOptions extends HttpOptions {
  /** `https://api.vercel.com` (real) o `<fakes>/vercel` (servidor de fakes). */
  baseUrl: string;
  token: string;
  /** Equipo de Vercel (parametro `teamId`), si el proyecto vive en uno. */
  teamId?: string | undefined;
}

/**
 * Cliente de la API REST de Vercel. Los paths y la forma de los cuerpos siguen la API versionada; el fake de
 * `infra/fakes` los replica. NOTA: la implementacion real se escribio contra la documentacion y NO se ejecuto
 * contra la cuenta real (esta tarea no crea recursos externos): la primera corrida real es manual y esta
 * en la checklist de `docs/desarrollo/despliegue.md`.
 */
export class HttpVercelClient implements VercelClient {
  constructor(private readonly options: HttpVercelOptions) {}

  private url(path: string, query: Record<string, string> = {}): string {
    const params = new URLSearchParams(query);
    if (this.options.teamId) params.set("teamId", this.options.teamId);
    const qs = params.toString();
    return `${this.options.baseUrl.replace(/\/+$/, "")}${path}${qs === "" ? "" : `?${qs}`}`;
  }

  private call(
    operation: string,
    method: string,
    path: string,
    body?: unknown,
    extra: { query?: Record<string, string>; okStatuses?: readonly number[] } = {},
  ): Promise<{ status: number; body: unknown }> {
    return callJson(
      "vercel",
      operation,
      this.url(path, extra.query),
      {
        method,
        headers: {
          authorization: `Bearer ${this.options.token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      { ...this.options, ...(extra.okStatuses ? { okStatuses: extra.okStatuses } : {}) },
    );
  }

  private projectBody(spec: VercelProjectSpec): Record<string, unknown> {
    return {
      framework: "nextjs",
      rootDirectory: spec.rootDirectory,
      commandForIgnoringBuildStep: spec.ignoreCommand,
      productionBranch: spec.productionBranch,
      ...(spec.gitRepo ? { gitRepository: { type: "github", repo: spec.gitRepo } } : {}),
    };
  }

  async ensureProject(spec: VercelProjectSpec): Promise<{ id: string; created: boolean }> {
    const found = await this.call(
      "buscar el proyecto",
      "GET",
      `/v9/projects/${encodeURIComponent(spec.name)}`,
      undefined,
      { okStatuses: [200, 404] },
    );
    if (found.status === 200) {
      const id = asString(asRecord(found.body)["id"]);
      if (!id)
        throw new IntegrationError("vercel", "buscar el proyecto", 200, "VERCEL_BAD_RESPONSE");
      // Converge la configuracion (por si se creo a mano o cambio de tanda): idempotente.
      await this.call(
        "actualizar el proyecto",
        "PATCH",
        `/v9/projects/${encodeURIComponent(id)}`,
        this.projectBody(spec),
      );
      return { id, created: false };
    }
    const created = await this.call("crear el proyecto", "POST", "/v10/projects", {
      name: spec.name,
      ...this.projectBody(spec),
    });
    const id = asString(asRecord(created.body)["id"]);
    if (!id)
      throw new IntegrationError(
        "vercel",
        "crear el proyecto",
        created.status,
        "VERCEL_BAD_RESPONSE",
      );
    return { id, created: true };
  }

  async upsertEnvVars(projectId: string, vars: readonly VercelEnvVar[]): Promise<void> {
    for (const variable of vars) {
      await this.call(
        "cargar una variable de entorno",
        "POST",
        `/v10/projects/${encodeURIComponent(projectId)}/env`,
        {
          key: variable.key,
          value: variable.value,
          type: variable.type,
          target: [...variable.target],
        },
        { query: { upsert: "true" } },
      );
    }
  }

  async protectPreview(projectId: string, password: string): Promise<void> {
    await this.call(
      "proteger la vista previa",
      "PATCH",
      `/v9/projects/${encodeURIComponent(projectId)}`,
      { passwordProtection: { deploymentType: "preview", password } },
    );
  }

  async createPreviewDeployment(
    projectId: string,
    ref: string,
  ): Promise<{ id: string; url: string; readyState: string }> {
    const res = await this.call("crear la vista previa", "POST", "/v13/deployments", {
      project: projectId,
      name: projectId,
      target: "preview",
      gitSource: { type: "github", ref },
    });
    const body = asRecord(res.body);
    const id = asString(body["id"]);
    if (!id)
      throw new IntegrationError(
        "vercel",
        "crear la vista previa",
        res.status,
        "VERCEL_BAD_RESPONSE",
      );
    return {
      id,
      url: asString(body["url"]) ?? "",
      readyState: asString(body["readyState"]) ?? "QUEUED",
    };
  }

  async getDeployment(id: string): Promise<{ id: string; readyState: string }> {
    const res = await this.call(
      "consultar el despliegue",
      "GET",
      `/v13/deployments/${encodeURIComponent(id)}`,
    );
    return { id, readyState: asString(asRecord(res.body)["readyState"]) ?? "UNKNOWN" };
  }
}
