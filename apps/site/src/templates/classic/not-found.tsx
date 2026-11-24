import Link from "next/link";
import { useTranslations } from "next-intl";
import { SparkIcon } from "@/modules/ui/icons";
import type { NotFoundViewProps } from "../types";

/** 404 (S4): icono, titulo, texto y enlace a la home. Se renderiza dentro del layout del tenant. */
export function ClassicNotFound({ homeHref }: NotFoundViewProps) {
  const t = useTranslations("notFound");
  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center px-4 py-20 text-center sm:py-28">
      <span className="bg-primary text-on-primary inline-flex size-16 items-center justify-center rounded-full">
        <SparkIcon width={30} height={30} />
      </span>
      <h1 className="mt-6 text-3xl font-bold sm:text-4xl">{t("title")}</h1>
      <p className="text-muted mt-3 max-w-md">{t("body")}</p>
      <Link
        href={homeHref}
        className="bg-foreground text-background hover:bg-foreground/85 mt-8 inline-flex min-h-12 items-center rounded-md px-6 font-semibold transition-colors"
      >
        {t("backHome")}
      </Link>
    </div>
  );
}
