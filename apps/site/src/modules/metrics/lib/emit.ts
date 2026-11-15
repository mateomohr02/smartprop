/**
 * Puente liviano entre los componentes de la pagina (formulario de consulta) y el beacon de metricas. El beacon
 * (`runtime.ts`) se descarga despues de que la pagina carga y escucha este evento; si no esta corriendo (preview,
 * desarrollo, todavia no cargo) el evento se pierde sin efecto: las metricas son "mejor esfuerzo" (L05). Asi el
 * formulario no importa el beacon ni este el formulario.
 */
export const TRACK_EVENT = "sp:track";

/** Tipos que la interfaz puede reportar a mano. Los clicks de WhatsApp, telefono, etc. salen de `data-track`. */
export type TrackedType = "lead_submit";

export interface TrackRequest {
  type: TrackedType;
  listingId?: string | undefined;
}

export function track(request: TrackRequest): void {
  try {
    window.dispatchEvent(new CustomEvent<TrackRequest>(TRACK_EVENT, { detail: request }));
  } catch {
    // un fallo de metricas jamas rompe la pagina
  }
}
