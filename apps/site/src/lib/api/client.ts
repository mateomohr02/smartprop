import "server-only";
import { getServerEnv } from "@/config/env";
import { createStubSigner, type RequestSigner } from "./signer";

const API_PREFIX = "/api/v1";

/** Error de la API o de red. El mensaje nunca incluye headers ni el cuerpo enviado. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  /** Tags de ISR bajo demanda: deben tener la forma `tenant:<id>:*`. */
  tags?: string[];
  /** Segundos de revalidacion por tiempo; `false` = sin cache. */
  revalidate?: number | false;
}

export interface ApiClientDeps {
  apiUrl: string;
  tenantId: string;
  signer: RequestSigner;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

/** Envelope de la API: `{ status, data, message? }`. TODO: reemplazar por el schema de `@smartprop/shared` cuando exista. */
interface ApiEnvelope<T> {
  status: string;
  data: T;
  message?: string;
}

/**
 * Cliente de API del servidor del sitio. Es el unico lugar que hace `fetch` a la API.
 * El `tenantId` sale de `TENANT_ID` (entorno del servidor), nunca del navegador.
 */
export function createApiClient(deps: ApiClientDeps) {
  const doFetch = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;

  return async function apiFetch<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
    if (!path.startsWith("/")) throw new Error("La ruta de la API debe empezar con '/'");
    const tagPrefix = `tenant:${deps.tenantId}:`;
    if (options.tags?.some((t) => !t.startsWith(tagPrefix))) {
      throw new Error(`Los tags de cache deben empezar con "${tagPrefix}"`);
    }
    const method = options.method ?? "GET";
    const body = options.body === undefined ? "" : JSON.stringify(options.body);
    const fullPath = `${API_PREFIX}${path}`;
    const authHeaders = deps.signer.sign({
      method,
      path: fullPath,
      body,
      tenantId: deps.tenantId,
      timestamp: now(),
    });

    const nextOptions: { tags?: string[]; revalidate?: number | false } = {};
    if (options.tags) nextOptions.tags = options.tags;
    if (options.revalidate !== undefined) nextOptions.revalidate = options.revalidate;

    let res: Response;
    try {
      res = await doFetch(`${deps.apiUrl}${fullPath}`, {
        method,
        headers: {
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
          // TODO(M4): nombres finales de header acordados con la API.
          "X-Tenant-Id": deps.tenantId,
          ...authHeaders,
        },
        ...(body ? { body } : {}),
        next: nextOptions,
      } as RequestInit);
    } catch {
      throw new ApiError("No se pudo conectar con la API", 0);
    }

    if (!res.ok) throw new ApiError(`La API respondio ${res.status}`, res.status);
    const json = (await res.json()) as ApiEnvelope<T>;
    return json.data;
  };
}

type ApiFetch = ReturnType<typeof createApiClient>;
let defaultClient: ApiFetch | undefined;

/** Cliente por defecto, armado perezosamente con el entorno del servidor. */
export const apiFetch: ApiFetch = (path, options) => {
  if (!defaultClient) {
    const env = getServerEnv();
    defaultClient = createApiClient({
      apiUrl: env.API_URL,
      tenantId: env.TENANT_ID,
      signer: createStubSigner(),
    });
  }
  return defaultClient(path, options);
};
