import { resolveLocalizedText, type LegalDoc, type Locale } from "@smartprop/shared/site";
import { useTranslations } from "next-intl";

/** Parrafos de un texto plano: separados por una linea en blanco; los vacios se descartan. */
export function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

/**
 * Documento legal (terminos, privacidad, cookies). El texto es PLANO: se dibuja como parrafos de React (que
 * escapa todo), nunca como HTML crudo; un `<script>` en el texto se ve como texto (T5). Idioma pedido con respaldo
 * al principal. La version es la que se guarda como `Consent.textVersion` al aceptar el formulario (D6).
 */
export function LegalPage({
  doc,
  locale,
  defaultLocale,
}: {
  doc: LegalDoc;
  locale: Locale;
  defaultLocale: Locale;
}) {
  const t = useTranslations("legal");
  const title = resolveLocalizedText(doc.title, locale, defaultLocale) ?? "";
  const body = resolveLocalizedText(doc.body, locale, defaultLocale) ?? "";
  return (
    <article className="mx-auto max-w-3xl px-4 py-10 sm:py-16">
      <h1 className="text-3xl font-bold sm:text-4xl">{title}</h1>
      <p className="text-muted mt-2 text-sm">{t("version", { version: doc.version })}</p>
      <div className="border-line mt-8 space-y-4 border-t pt-8 text-base leading-relaxed">
        {splitParagraphs(body).map((paragraph, index) => (
          <p key={index} className="whitespace-pre-line">
            {paragraph}
          </p>
        ))}
      </div>
    </article>
  );
}
