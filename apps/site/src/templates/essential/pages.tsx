import { resolveLocalizedText } from "@smartprop/shared/site";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { splitParagraphs } from "@/modules/legal/components/legal-page";
import type { LegalPageViewProps, NotFoundViewProps } from "../types";
import { Dim, H1, WRAP } from "./parts";

/** Documento legal (terminos, privacidad, cookies): texto plano en parrafos de React, nunca HTML crudo (T5). */
export function EssentialLegalPage({ doc, locale, defaultLocale }: LegalPageViewProps) {
  const t = useTranslations("legal");
  const title = resolveLocalizedText(doc.title, locale, defaultLocale) ?? "";
  const body = resolveLocalizedText(doc.body, locale, defaultLocale) ?? "";
  return (
    <article className={`${WRAP} pt-8 pb-8 sm:pt-12`}>
      <h1 className={`${H1} max-w-[46rem]`}>{title}</h1>
      <p className="text-muted ess-num border-foreground mt-4 max-w-[46rem] border-t-2 pt-3 text-sm">
        {t("version", { version: doc.version })}
      </p>
      <div className="mt-6 max-w-[46rem] space-y-4 text-[1.0625rem] leading-relaxed">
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
    <div className={`${WRAP} py-16 sm:py-28`}>
      <h1
        className={`${H1} border-foreground max-w-[20ch] border-t-2 pt-5 text-balance sm:text-[4.5rem] sm:leading-[0.95]`}
      >
        {t("title")}
      </h1>
    </div>
  );
}

/** 404 dentro del layout del tenant: la cifra enorme (decorativa), su linea de medida, el titulo y la vuelta al inicio. */
export function EssentialNotFound({ homeHref }: NotFoundViewProps) {
  const t = useTranslations("notFound");
  return (
    <div className={`${WRAP} py-14 sm:py-24`}>
      <p
        aria-hidden="true"
        className="ess-num text-[clamp(6rem,2rem+24vw,17rem)] leading-[0.8] font-bold tracking-[-0.04em]"
      >
        404
      </p>
      <Dim className="text-foreground mt-6 w-full" />
      <h1 className={`${H1} mt-8 max-w-[20ch] text-balance`}>{t("title")}</h1>
      <p className="text-muted mt-3 max-w-md text-lg">{t("body")}</p>
      <Link href={homeHref} className="sp-btn sp-btn-primary mt-8">
        {t("backHome")}
      </Link>
    </div>
  );
}
