import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import pt from "@/messages/pt.json";

const MESSAGES = { es, pt, en } as const;

/** Renderiza un componente de servidor SINCRONO con los textos reales de la plantilla (es, pt o en). */
export function renderIntl(node: ReactNode, locale: "es" | "pt" | "en" = "es"): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]}>
      {node}
    </NextIntlClientProvider>,
  );
}

/** Quita los espacios no cortables de `Intl` para comparar montos. */
export const flat = (html: string): string => html.replace(/\s/g, " ");
