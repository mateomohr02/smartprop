import { resolveLocalizedText } from "@smartprop/shared/site";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { splitParagraphs } from "@/modules/legal/components/legal-page";
import type { LegalPageViewProps, NotFoundViewProps } from "../types";
import { H1 } from "./parts";

/** Documento legal (terminos, privacidad, cookies): texto plano en parrafos de React, nunca HTML crudo (T5). */
export function EssentialLegalPage({ doc, locale, defaultLocale }: LegalPageViewProps) {
  const t = useTranslations("legal");
  const title = resolveLocalizedText(doc.title, locale, defaultLocale) ?? "";
  const body = resolveLocalizedText(doc.body, locale, defaultLocale) ?? "";
  return (
    <article className="mx-auto w-full max-w-[46rem] px-4 py-8 sm:px-6 sm:py-12">
      <h1 className={H1}>{title}</h1>
      <p className="text-muted ess-num border-foreground mt-3 border-b pb-3 text-sm">
        {t("version", { version: doc.version })}
      </p>
      <div className="mt-6 space-y-4 leading-relaxed">
        {splitParagraphs(body).map((paragraph, index) => (
          <p key={index} className="whitespace-pre-line">
            {paragraph}
          </p>
        ))}
      </div>
    </article>
  );
}

/** Aviso de publicacion cerrada (410): SOLO el aviso, sin propiedades similares ni motivo (D1.3). */
export function EssentialGoneNotice() {
  const t = useTranslations("gone");
  return (
    <div className="mx-auto w-full max-w-[46rem] px-4 py-20 sm:px-6 sm:py-28">
      <h1 className={`${H1} border-foreground border-t-2 pt-5 text-balance sm:text-5xl`}>
        {t("title")}
      </h1>
    </div>
  );
}

/** 404 dentro del layout del tenant: titulo, una linea y la vuelta al inicio. */
export function EssentialNotFound({ homeHref }: NotFoundViewProps) {
  const t = useTranslations("notFound");
  return (
    <div className="mx-auto w-full max-w-[46rem] px-4 py-20 sm:px-6 sm:py-28">
      <h1 className={`${H1} border-foreground border-t-2 pt-5 text-balance sm:text-5xl`}>
        {t("title")}
      </h1>
      <p className="text-muted mt-3 max-w-md text-lg">{t("body")}</p>
      <Link href={homeHref} className="sp-btn sp-btn-primary mt-8">
        {t("backHome")}
      </Link>
    </div>
  );
}
