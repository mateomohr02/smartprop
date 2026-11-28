import "server-only";
import {
  AlertListDtoSchema,
  AlertSummaryDtoSchema,
  type AlertListDto,
  type AlertSummaryDto,
} from "@smartprop/shared";
import { authedRequest } from "@/lib/api/server/authed";
import { load, type Loaded } from "@/modules/management/shared/server/load";

/** Lecturas de las alertas (G12). Solo dueño y admin: para un agente la API responde 403. */

export function loadAlerts(queryString: string, returnTo: string): Promise<Loaded<AlertListDto>> {
  return load(() =>
    authedRequest(`/management/alerts${queryString}`, {
      schema: AlertListDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}

export function loadAlertSummary(returnTo: string): Promise<Loaded<AlertSummaryDto>> {
  return load(() =>
    authedRequest("/management/alerts/summary", {
      schema: AlertSummaryDtoSchema,
      context: "render",
      returnTo,
    }),
  );
}
