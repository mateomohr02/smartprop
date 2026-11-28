// Modulo `installments` (D47, GM3-04): cuotas mensuales (lineas, borradores, asiento A) y su generacion (L15).
export {
  createInstallmentsService,
  type FinishContractResult,
  type GenerationOutcome,
  type InstallmentActor,
  type InstallmentsService,
  type InstallmentsServiceDeps,
} from "./installments.service.js";
export { registerInstallmentsRoutes, type InstallmentsRoutesDeps } from "./installments.routes.js";
export {
  adjustmentBlocksPeriod,
  planInstallmentDraft,
  rentAmountForPeriod,
} from "./installments.generation.js";
export {
  createInstallmentsRepository,
  type InstallmentsRepository,
} from "../../db/repositories/management/installments.repository.js";
