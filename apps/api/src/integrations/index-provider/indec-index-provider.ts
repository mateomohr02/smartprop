import type { IndexSeries } from "@smartprop/shared";
import { firstOfMonth } from "./dates.js";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchText,
  parseSourceUrl,
  type FetchTextOptions,
} from "./http.js";
import type { IndexObservation, IndexProvider, IndexProviderRange } from "./index-provider.js";
import { parseIndecIpc } from "./indec-ipc-parser.js";

export interface IndecIndexProviderOptions {
  /** `INDEX_IPC_SOURCE_URL`: serie del nivel general del IPC (https). Se le agregan `format`, `start_date`, `end_date` y `limit`. */
  sourceUrl: string;
  /** Columna del nivel si el CSV trae mas de dos. */
  valueColumn?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

/**
 * IPC del INDEC (nivel general mensual, dia 1 de cada mes). Solo atiende la serie `ipc`. Los meses del rango se piden como
 * `YYYY-MM`; el resultado se filtra al rango. Falla de red: `unavailable`; cuerpo que no se entiende: `invalid_response`.
 */
export class IndecIndexProvider implements IndexProvider {
  private readonly base: URL;
  private readonly http: FetchTextOptions;
  private readonly valueColumn: string | undefined;

  constructor(options: IndecIndexProviderOptions) {
    this.base = parseSourceUrl(options.sourceUrl);
    this.valueColumn = options.valueColumn;
    this.http = {
      fetchImpl: options.fetchImpl ?? fetch,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
    };
  }

  async fetch(series: IndexSeries, range: IndexProviderRange): Promise<IndexObservation[]> {
    if (series !== "ipc") throw new TypeError("IndecIndexProvider solo atiende la serie ipc");
    const url = new URL(this.base);
    url.searchParams.set("format", "csv");
    url.searchParams.set("start_date", range.from.slice(0, 7));
    url.searchParams.set("end_date", range.to.slice(0, 7));
    url.searchParams.set("limit", "1000");
    const parsed = parseIndecIpc(
      await fetchText(url, this.http),
      this.valueColumn === undefined ? {} : { valueColumn: this.valueColumn },
    );
    // El IPC de un mes vive en su dia 1: el mes de `from` entra aunque `from` no sea dia 1.
    const from = firstOfMonth(range.from);
    return parsed
      .filter((o) => o.valueDate >= from && o.valueDate <= range.to)
      .sort((a, b) => a.valueDate.localeCompare(b.valueDate));
  }
}
