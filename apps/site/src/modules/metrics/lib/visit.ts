import type { BeaconEvent } from "@smartprop/shared/metrics";
import { isEntryVisit, readEntrySignals, type EntrySignals } from "./entry-signals";

/**
 * La visita de la carga de documento actual (D33, D34). Todo vive en MEMORIA del modulo (nunca cookies ni storage): al
 * recargar o abrir otra carga se vuelve a calcular. Las senales de origen (UTM, tipo de click id, host del referrer)
 * se calculan una sola vez, en la pagina de entrada, y acompanan a los eventos posteriores de esa misma carga para que
 * la API atribuya tambien las vistas del detalle a su campania u origen.
 */
export interface Visit {
  /** `true` solo si la carga es una entrada al sitio (`isEntryVisit`). */
  entry: boolean;
  /** Las senales de la entrada; `undefined` si la carga no fue una entrada (no hay nada que atribuir: no se inventa). */
  signals: EntrySignals | undefined;
}

export interface VisitEnv {
  /** `true` solo para la primera pagina que el beacon ve en esta carga del documento. */
  initialPage: boolean;
  search: string;
  referrer: string;
  hostname: string;
  navigationType: string | undefined;
}

export function resolveVisit(env: VisitEnv): Visit {
  const entry = isEntryVisit(env);
  if (!entry) return { entry: false, signals: undefined };
  // Una entrada directa (sin UTM ni referrer externo) lleva `{}`: es una entrada sin origen que informar.
  return { entry: true, signals: readEntrySignals(env) ?? {} };
}

/** Tipos que llevan las senales de la entrada despues de ella. `search_impression` NO (D34): no se atribuye. */
export const SIGNAL_CARRIER_TYPES: ReadonlySet<BeaconEvent["type"]> = new Set([
  "page_view",
  "property_view",
  "property_share",
  "section_view",
  "post_view",
  "post_share",
  "post_interaction",
]);

/**
 * Agrega las senales de la entrada a un evento posterior de la misma carga. No pisa unas senales que el evento ya
 * lleva, ni agrega un objeto vacio, ni toca los tipos que no las llevan.
 */
export function withVisitSignals(event: BeaconEvent, visit: Visit | undefined): BeaconEvent {
  const signals = visit?.signals;
  if (!signals || Object.keys(signals).length === 0) return event;
  if (event.signals !== undefined || !SIGNAL_CARRIER_TYPES.has(event.type)) return event;
  return { ...event, signals };
}
