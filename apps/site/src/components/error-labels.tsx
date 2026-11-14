"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Messages } from "@/i18n/messages";

/**
 * Textos de la pagina de error. `error.tsx` no recibe props, y como el navegador no carga `next-intl` (su runtime pesa
 * ~14 KiB gzip y retrasa el LCP), el layout los entrega por un contexto liviano. Sin proveedor (nunca en el sitio:
 * el layout siempre lo monta) cae a texto neutro.
 */
const ErrorLabelsContext = createContext<Messages["error"] | null>(null);

export function ErrorLabelsProvider({
  labels,
  children,
}: {
  labels: Messages["error"];
  children: ReactNode;
}) {
  return <ErrorLabelsContext.Provider value={labels}>{children}</ErrorLabelsContext.Provider>;
}

export function useErrorLabels(): Messages["error"] {
  return (
    useContext(ErrorLabelsContext) ?? { title: "Error", body: "Intenta de nuevo.", retry: "OK" }
  );
}
