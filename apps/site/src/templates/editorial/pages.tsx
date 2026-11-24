import { resolveLocalizedText } from "@smartprop/shared/site";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { LegalPageViewProps, NotFoundViewProps } from "../types";
import { ED_H1, ED_LABEL, ED_RULE, ED_WRAP, splitParagraphs } from "./ui";

/**
 * Documento legal (terminos, privacidad, cookies): titular grande, version en versalitas y el texto en una columna de
 * lectura. El texto es PLANO: se dibuja como parrafos de React (que escapa todo), nunca como HTML crudo (T5). Idioma
 * pedido con respaldo al principal.
 */
export function EditorialLegalPage({ doc, locale, defaultLocale }: LegalPageViewProps) {
  const t = useTranslations("legal");
  const title = resolveLocalizedText(doc.title, locale, defaultLocale) ?? "";
  const body = resolveLocalizedText(doc.body, locale, defaultLocale) ?? "";
  return (
    <article className={`${ED_WRAP} pt-12 pb-24 sm:pt-16 lg:pb-32`}>
      <div className={`${ED_RULE} pt-8 sm:pt-10`}>
        <h1 className={`${ED_H1} max-w-[16ch] text-balance`}>{title}</h1>
        <p className="text-muted mt-6">{t("version", { version: doc.version })}</p>
      </div>
      <div className="border-line mt-10 grid border-t pt-10 lg:grid-cols-12">
        <div className="max-w-[44rem] space-y-6 text-lg leading-[1.7] lg:col-span-8 lg:col-start-3">
          {splitParagraphs(body).map((paragraph, index) => (
            <p key={index} className="whitespace-pre-line">
              {paragraph}
            </p>
          ))}
        </div>
      </div>
    </article>
  );
}

/** Aviso de publicacion cerrada (410): SOLO el aviso, en grande y sin propiedades similares (D1.3). */
export function EditorialGoneNotice() {
  const t = useTranslations("gone");
  return (
    <div className={`${ED_WRAP} py-24 sm:py-36`}>
      <div className={`${ED_RULE} pt-8`}>
        <h1 className={`${ED_H1} max-w-[14ch] text-balance`}>{t("title")}</h1>
      </div>
    </div>
  );
}

/** 404 dentro del layout del tenant: un 404 enorme en serif, el titulo, el texto y el enlace a la home. */
export function EditorialNotFound({ homeHref }: NotFoundViewProps) {
  const t = useTranslations("notFound");
  return (
    <div className={`${ED_WRAP} py-20 sm:py-32`}>
      <div className={`${ED_RULE} grid gap-x-12 gap-y-10 pt-8 lg:grid-cols-12`}>
        <p
          aria-hidden="true"
          className="font-heading text-[clamp(6rem,3rem+18vw,16rem)] leading-[0.8] font-light tracking-[-0.05em] pt-6 lg:col-span-6"
        >
          404
        </p>
        <div className="lg:col-span-5 lg:col-start-8 lg:self-end">
          <h1 className="font-heading text-[clamp(2rem,1.4rem+2.6vw,3.5rem)] leading-[1.05] font-light text-balance">
            {t("title")}
          </h1>
          <p className="text-muted mt-5 max-w-[40ch] text-lg">{t("body")}</p>
          <Link
            href={homeHref}
            className={`bg-foreground text-background hover:bg-foreground/85 mt-10 inline-flex min-h-12 items-center px-7 transition-colors active:translate-y-px ${ED_LABEL}`}
          >
            {t("backHome")}
          </Link>
        </div>
      </div>
    </div>
  );
}
