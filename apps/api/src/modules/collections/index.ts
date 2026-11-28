// Modulo `collections` (D47, GM4-04): cobros de alquiler con imputacion, punitorios, honorarios y reparto (L17) y su reversa (L22).
export {
  createCollectionsService,
  type CollectionsService,
  type CollectionsServiceDeps,
  type PaymentActor,
} from "./collections.service.js";
export { registerCollectionsRoutes, type CollectionsRoutesDeps } from "./collections.routes.js";
export {
  conservativeSettlementLookup,
  type SettlementLookup,
  type SettlementState,
} from "./collections.settlements.js";
export {
  createPaymentsRepository,
  type PaymentsRepository,
} from "../../db/repositories/management/payments.repository.js";
