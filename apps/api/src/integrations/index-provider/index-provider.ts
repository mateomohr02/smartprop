import {
  INDEX_PROVIDER_ERROR_CODES,
  type IndexProvider,
  type IndexProviderErrorCode,
} from "@smartprop/shared";

/**
 * Interfaz de los proveedores de indices (D47.4, arquitectura «Gestion»). El contrato (`IndexProvider`, `IndexObservation`)
 * vive en `packages/shared`; aca estan el error tipado y los helpers comunes de las tres implementaciones (BCRA, INDEC y el
 * falso). Un proveedor NUNCA inventa un valor: ante una falla de red o de formato lanza `IndexProviderError`.
 */
export type { IndexProvider, IndexObservation, IndexProviderRange } from "@smartprop/shared";

export class IndexProviderError extends Error {
  readonly code: IndexProviderErrorCode;
  constructor(code: IndexProviderErrorCode, message: string) {
    super(message);
    this.name = "IndexProviderError";
    this.code = code;
  }
}

export function isIndexProviderErrorCode(value: unknown): value is IndexProviderErrorCode {
  return (INDEX_PROVIDER_ERROR_CODES as readonly unknown[]).includes(value);
}

/** Un proveedor por serie; el job recibe solo los configurados. */
export type IndexProviders = Partial<Record<"icl" | "ipc", IndexProvider>>;
