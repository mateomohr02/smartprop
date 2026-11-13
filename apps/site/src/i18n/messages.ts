import type { Locale } from "@smartprop/shared/site";
import type es from "../messages/es.json";

export type Messages = typeof es;

/** Textos de la interfaz de la plantilla (D1.4: archivos de mensajes `es`, `en`, `pt`). El contenido del tenant va en `TenantSite`. */
export async function loadMessages(locale: Locale): Promise<Messages> {
  switch (locale) {
    case "pt":
      return (await import("../messages/pt.json")).default;
    case "en":
      return (await import("../messages/en.json")).default;
    case "es":
      return (await import("../messages/es.json")).default;
  }
}
