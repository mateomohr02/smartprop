"use client";

import { useErrorLabels } from "@/components/error-labels";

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
  const t = useErrorLabels();
  return (
    <div data-slot="error-state" className="mx-auto max-w-3xl px-4 py-20 text-center sm:py-28">
      <meta name="robots" content="noindex" />
      <h1 className="text-3xl font-bold sm:text-4xl">{t.title}</h1>
      <p className="text-muted mt-3">{t.body}</p>
      <button
        type="button"
        onClick={reset}
        className="bg-foreground text-background hover:bg-foreground/85 mt-8 inline-flex min-h-12 items-center rounded-md px-6 font-semibold transition-colors"
      >
        {t.retry}
      </button>
    </div>
  );
}
