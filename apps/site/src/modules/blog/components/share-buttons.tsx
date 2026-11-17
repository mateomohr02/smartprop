"use client";

import { useState, useSyncExternalStore } from "react";

/** La capacidad del navegador no cambia durante la visita: no hay nada a lo que suscribirse. */
const subscribeNever = (): (() => void) => () => undefined;

/** Textos ya traducidos en el servidor: el navegador no carga `next-intl`. */
export interface ShareLabels {
  share: string;
  whatsapp: string;
  copyLink: string;
  copied: string;
  copyFailed: string;
}

const BUTTON =
  "border-line hover:bg-surface inline-flex min-h-11 items-center rounded-md border px-5 font-semibold transition-colors";

/**
 * Compartir una nota (S5). Sin cookies ni storage: el beacon cuenta el clic por `data-track="post_share"` (ver
 * `metrics/lib/runtime.ts`). WhatsApp es un enlace comun (funciona sin JavaScript); "Compartir" (Web Share API)
 * solo aparece si el navegador la tiene; "Copiar link" usa el portapapeles y avisa el resultado en una region viva.
 */
export function ShareButtons({
  url,
  title,
  labels,
}: {
  url: string;
  title: string;
  labels: ShareLabels;
}) {
  // El servidor (y la hidratacion) no ven `navigator`: el boton aparece despues, sin desajuste de hidratacion.
  const canShare = useSyncExternalStore(
    subscribeNever,
    () => typeof navigator.share === "function",
    () => false,
  );
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}`;

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  async function share(): Promise<void> {
    try {
      await navigator.share({ title, url });
    } catch {
      // el visitante cerro el panel de compartir: no es un error
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <a
        href={whatsapp}
        target="_blank"
        rel="noopener noreferrer"
        data-track="post_share"
        className={BUTTON}
      >
        {labels.whatsapp}
      </a>
      {canShare ? (
        <button
          type="button"
          onClick={() => void share()}
          data-track="post_share"
          className={BUTTON}
        >
          {labels.share}
        </button>
      ) : null}
      <button type="button" onClick={() => void copy()} data-track="post_share" className={BUTTON}>
        {labels.copyLink}
      </button>
      <p role="status" className="text-sm">
        {status === "copied" ? labels.copied : status === "failed" ? labels.copyFailed : ""}
      </p>
    </div>
  );
}
