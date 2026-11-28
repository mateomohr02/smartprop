// Modulo `management-alerts` (D47, GM3-06): alertas de gestion (L21). El job `management-alerts` las calcula; el panel las lee y descarta.
export {
  createManagementAlertsService,
  type AlertActor,
  type ManagementAlertsService,
  type ManagementAlertsServiceDeps,
} from "./management-alerts.service.js";
export {
  registerManagementAlertsRoutes,
  type ManagementAlertsRoutesDeps,
} from "./management-alerts.routes.js";
export {
  createManagementAlertsRun,
  type AlertsRunResult,
  type AlertsRunSettings,
  type ManagementAlertsRun,
} from "./management-alerts.run.js";
export {
  computeDesiredAlerts,
  planAlertActions,
  type AlertAction,
  type DesiredAlert,
} from "./management-alerts.compute.js";
export {
  createAlertsRepository,
  type AlertsRepository,
} from "../../db/repositories/management/alerts.repository.js";
