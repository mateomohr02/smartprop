import type { IndexProviderErrorCode, IndexSeries } from "@smartprop/shared";
import {
  IndexProviderError,
  type IndexObservation,
  type IndexProvider,
  type IndexProviderRange,
} from "./index-provider.js";

/**
 * Proveedor FALSO en memoria (pruebas y desarrollo): series programables y fallas programables. Cumple el mismo contrato que
 * los reales: solo devuelve lo que hay dentro del rango y nunca inventa un valor.
 */
export class FakeIndexProvider implements IndexProvider {
  private readonly values = new Map<string, bigint>();
  readonly calls: Array<{ series: IndexSeries; range: IndexProviderRange }> = [];
  /** Si no es `null`, toda llamada falla con ese codigo. */
  failWith: IndexProviderErrorCode | null = null;
  /** Fallas por serie; tienen prioridad sobre `failWith`. */
  readonly failSeries = new Map<IndexSeries, IndexProviderErrorCode>();
  /** Si es `true`, devuelve una observacion invalida (valor 0) para probar que el job la rechaza. */
  returnInvalidValue = false;

  set(series: IndexSeries, valueDate: string, valueE6: bigint): this {
    this.values.set(`${series}|${valueDate}`, valueE6);
    return this;
  }

  remove(series: IndexSeries, valueDate: string): this {
    this.values.delete(`${series}|${valueDate}`);
    return this;
  }

  fetch(series: IndexSeries, range: IndexProviderRange): Promise<IndexObservation[]> {
    this.calls.push({ series, range });
    const code = this.failSeries.get(series) ?? this.failWith;
    if (code !== null) {
      return Promise.reject(new IndexProviderError(code, `falla programada (${code})`));
    }
    const result: IndexObservation[] = [];
    for (const [key, valueE6] of this.values) {
      const [s, valueDate] = key.split("|") as [IndexSeries, string];
      if (s === series && valueDate >= range.from && valueDate <= range.to) {
        result.push({ series, valueDate, valueE6: this.returnInvalidValue ? 0n : valueE6 });
      }
    }
    result.sort((a, b) => a.valueDate.localeCompare(b.valueDate));
    return Promise.resolve(result);
  }
}
