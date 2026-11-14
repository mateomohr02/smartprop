"use client";

import { useTranslations } from "next-intl";

/**
 * Error de carga (S2 "Error de carga"): la API no respondio o el contrato se rompio. El layout (cabecera, pie) sigue
 * visible. No se indexa: si el error llegara con estado 200 (ya empezo el stream), `noindex` evita que quede en
 * el indice. El mensaje no incluye detalle del error (ni URL, ni firma, ni cuerpo).
 */
export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations("error");
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 text-center">
      <meta name="robots" content="noindex" />
      <h1 className="text-3xl font-semibold">{t("title")}</h1>
      <p className="mt-3">{t("body")}</p>
      <button
        type="button"
        onClick={reset}
        className="bg-primary text-on-primary mt-6 inline-flex min-h-11 items-center rounded-md px-4 font-semibold"
      >
        {t("retry")}
      </button>
    </div>
  );
}
