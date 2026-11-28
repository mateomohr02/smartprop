import { BcraIndexProvider } from "./bcra-index-provider.js";
import { IndecIndexProvider } from "./indec-index-provider.js";
import type { IndexProviders } from "./index-provider.js";

export { BcraIndexProvider, type BcraIndexProviderOptions } from "./bcra-index-provider.js";
export { parseBcraIclPage, type BcraPage } from "./bcra-icl-parser.js";
export { IndecIndexProvider, type IndecIndexProviderOptions } from "./indec-index-provider.js";
export { parseIndecIpc, parseCsvRows, type ParseIpcOptions } from "./indec-ipc-parser.js";
export { FakeIndexProvider } from "./fake-index-provider.js";
export { BOM, stripBom, isMissingCell, parseDecimalE6, jsonValueToE6 } from "./decimal.js";
export { addDays, addMonths, firstOfMonth, normalizeDate } from "./dates.js";
export {
  DEFAULT_ICL_LOOKBACK_DAYS,
  DEFAULT_IPC_LOOKBACK_MONTHS,
  ICL_EXPECTED_WITHIN_DAYS,
  IPC_EXPECTED_BY_DAY,
  expectedBy,
  isOverdue,
  overdueExpectedValues,
  type ExpectedIndexValue,
  type ExpectedValuesOptions,
} from "./expected-values.js";
export {
  INDEX_JUMP_MAX_PCT,
  INDEX_REVISION_MAX_PCT,
  INDEX_VALUE_SUSPECT_ALERT_TEMPLATE,
  assessIndexBatch,
  indexValueSuspectAlertIdempotencyKey,
  type PlausibilityStored,
  type PlausibilityVerdict,
} from "./plausibility.js";
export {
  IndexProviderError,
  isIndexProviderErrorCode,
  type IndexObservation,
  type IndexProvider,
  type IndexProviderRange,
  type IndexProviders,
} from "./index-provider.js";

/**
 * Proveedores reales de las series cuya URL esta configurada (`INDEX_ICL_SOURCE_URL`, `INDEX_IPC_SOURCE_URL`). Una serie sin URL no
 * tiene proveedor: el job no la sincroniza (los valores se cargan a mano desde el backoffice).
 */
export function createIndexProviders(
  urls: { icl?: string | undefined; ipc?: string | undefined },
  options: { fetchImpl?: typeof fetch } = {},
): IndexProviders {
  const fetchOption = options.fetchImpl ? { fetchImpl: options.fetchImpl } : {};
  return {
    ...(urls.icl ? { icl: new BcraIndexProvider({ sourceUrl: urls.icl, ...fetchOption }) } : {}),
    ...(urls.ipc ? { ipc: new IndecIndexProvider({ sourceUrl: urls.ipc, ...fetchOption }) } : {}),
  };
}
