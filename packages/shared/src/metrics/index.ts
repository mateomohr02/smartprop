// Métricas (M6-01): beacon, clasificación de canales, resumen diario, rangos, búsquedas, demanda insatisfecha,
// celdas ocultas (RT-12) y gating por plan. Los enums de dominio viven en ../enums (una sola definición); se
// reexportan por comodidad.
export {
  METRIC_EVENT_TYPES,
  MetricEventTypeSchema,
  BEACON_EVENT_TYPES,
  BeaconEventTypeSchema,
  type MetricEventType,
  type BeaconEventType,
} from "../enums/metric-event-type.enum.js";
export {
  METRIC_PAGE_TYPES,
  MetricPageTypeSchema,
  type MetricPageType,
} from "../enums/metric-page-type.enum.js";
export {
  TRAFFIC_CHANNELS,
  TrafficChannelSchema,
  type TrafficChannel,
} from "../enums/traffic-channel.enum.js";
export {
  TRAFFIC_PLATFORMS,
  TrafficPlatformSchema,
  type TrafficPlatform,
} from "../enums/traffic-platform.enum.js";
export { DEVICE_TYPES, DeviceTypeSchema, type DeviceType } from "../enums/device-type.enum.js";
export {
  METRIC_REJECTION_REASONS,
  METRIC_REJECTION_LAYER,
  MetricRejectionReasonSchema,
  type MetricRejectionReason,
} from "../enums/metric-rejection-reason.enum.js";

export * from "./day-key.js";
export * from "./range.schema.js";
export * from "./beacon.schema.js";
export * from "./traffic-classification.js";
export * from "./utm-link.js";
export * from "./summary.schema.js";
export * from "./gating.js";
export * from "./small-cells.js";
export * from "./source-series.js";
export * from "./metrics.dto.js";
