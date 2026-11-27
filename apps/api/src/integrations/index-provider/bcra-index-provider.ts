import type { IndexSeries } from "@smartprop/shared";
import { parseBcraIclPage } from "./bcra-icl-parser.js";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_TIMEOUT_MS,
  fetchText,
  parseSourceUrl,
  type FetchTextOptions,
} from "./http.js";
import {
  IndexProviderError,
  type IndexObservation,
  type IndexProvider,
  type IndexProviderRange,
} from "./index-provider.js";

export interface BcraIndexProviderOptions {
  /** `INDEX_ICL_SOURCE_URL`: endpoint de la variable del ICL (https). Se le agregan `desde`, `hasta`, `limit` y `offset`. */
  sourceUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

const PAGE_LIMIT = 1000;
const MAX_PAGES = 20;

/**
 * ICL del BCRA (valores diarios). Solo atiende la serie `icl`. Pide el rango con `desde`/`hasta` y pagina mientras la fuente
 * declare mas filas; filtra al rango pedido. Cualquier falla de red es `unavailable`; un cuerpo que no se entiende, `invalid_response`.
 */
export class BcraIndexProvider implements IndexProvider {
  private readonly base: URL;
  private readonly http: FetchTextOptions;

  constructor(options: BcraIndexProviderOptions) {
    this.base = parseSourceUrl(options.sourceUrl);
    this.http = {
      fetchImpl: options.fetchImpl ?? fetch,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
    };
  }

  async fetch(series: IndexSeries, range: IndexProviderRange): Promise<IndexObservation[]> {
    if (series !== "icl") throw new TypeError("BcraIndexProvider solo atiende la serie icl");
    const byDate = new Map<string, IndexObservation>();
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const url = new URL(this.base);
      url.searchParams.set("desde", range.from);
      url.searchParams.set("hasta", range.to);
      url.searchParams.set("limit", String(PAGE_LIMIT));
      url.searchParams.set("offset", String(page * PAGE_LIMIT));
      const parsed = parseBcraIclPage(await fetchText(url, this.http));
      for (const observation of parsed.observations) {
        const existing = byDate.get(observation.valueDate);
        if (existing && existing.valueE6 !== observation.valueE6) {
          throw new IndexProviderError(
            "invalid_response",
            "el ICL trae dos valores distintos para un mismo dia",
          );
        }
        byDate.set(observation.valueDate, observation);
      }
      const fetchedSoFar = page * PAGE_LIMIT + parsed.rows;
      if (parsed.rows === 0 || parsed.count === undefined || fetchedSoFar >= parsed.count) break;
      if (page === MAX_PAGES - 1) {
        throw new IndexProviderError("invalid_response", "el ICL tiene demasiadas paginas");
      }
    }
    return [...byDate.values()]
      .filter((o) => o.valueDate >= range.from && o.valueDate <= range.to)
      .sort((a, b) => a.valueDate.localeCompare(b.valueDate));
  }
}
