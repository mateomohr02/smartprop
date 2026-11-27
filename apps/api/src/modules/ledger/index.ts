// Modulo `ledger` (D47, GM1-03): el libro de partida doble. Unico camino hacia `LedgerTransaction` y `LedgerEntry`.
export {
  createLedgerService,
  LEDGER_BACKDATED_AUDIT_ACTION,
  LEDGER_VOLUME_LIMIT,
  ledgerCodeForCashAccount,
  type EnsureAccountInput,
  type LedgerService,
  type LedgerServiceDeps,
  type PostTransactionOptions,
  type ReverseTransactionInput,
  type StatementRange,
  type SubjectLabelResolver,
} from "./ledger.service.js";
export {
  alreadyReversed,
  backdateNotAllowed,
  currencyMismatch,
  IdempotencyConflictError,
  LedgerInputError,
  LedgerUnbalancedError,
  reversalNotAllowed,
} from "./ledger.errors.js";
export { registerLedgerRoutes, type LedgerRoutesDeps } from "./ledger.routes.js";
export {
  createLedgerRepository,
  type LedgerRepository,
} from "../../db/repositories/management/ledger.repository.js";
