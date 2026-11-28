// Modulo `rent-adjustments` (D47, GM3-05): ajustes de alquiler por indice (L16). El job `adjustments-prepare` los crea; el panel los ve,
// aplica, omite y revierte.
export {
  createRentAdjustmentsService,
  type AdjustmentActor,
  type RentAdjustmentsService,
  type RentAdjustmentsServiceDeps,
} from "./rent-adjustments.service.js";
export {
  registerRentAdjustmentsRoutes,
  type RentAdjustmentsRoutesDeps,
} from "./rent-adjustments.routes.js";
export {
  createAdjustmentsPrepare,
  type AdjustmentsPrepare,
  type PrepareTenantResult,
} from "./rent-adjustments.prepare.js";
export {
  createRentAdjustmentsRepository,
  type RentAdjustmentsRepository,
} from "../../db/repositories/management/rent-adjustments.repository.js";
