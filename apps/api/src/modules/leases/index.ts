// Modulo `leases` (D47, GM2-05): contratos de locacion, propietarios al firmar, garantes, cargos programados y deposito en garantia.
export {
  createLeasesService,
  type LeaseActor,
  type LeasesService,
  type LeasesServiceDeps,
} from "./leases.service.js";
export { registerLeasesRoutes, type LeasesRoutesDeps } from "./leases.routes.js";
export {
  contractOverlap,
  invalidLeaseTransition,
  insufficientThirdPartyFunds,
} from "./leases.errors.js";
export {
  createLeasesRepository,
  type LeasesRepository,
} from "../../db/repositories/management/leases.repository.js";
