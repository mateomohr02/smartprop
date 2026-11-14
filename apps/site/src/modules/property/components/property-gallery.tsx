"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

export interface GalleryImage {
  /** URL base de Cloudinary (la entrega arma el ancho con el loader de `next/image`). */
  src: string;
  /** Texto alternativo ya resuelto al idioma; `null` = decorativa. */
  alt: string | null;
}

const THUMBNAILS = 4;

/**
 * Galeria del detalle (S3): la primera foto grande (es el LCP: `preload`), miniaturas y un dialogo accesible
 * (Radix: foco atrapado, Escape, retorno del foco) para ampliar con anterior/siguiente y flechas del teclado.
 * Cada foto tiene espacio reservado (`aspect-*`): sin salto de layout. El texto alternativo viene por idioma (D16).
 */
export function PropertyGallery({ images }: { images: readonly GalleryImage[] }) {
  const t = useTranslations("gallery");
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  // El dialogo no se abre con un `DialogTrigger`: el foco vuelve a mano al control que lo abrio.
  const openerRef = useRef<HTMLElement | null>(null);
  const total = images.length;

  if (total === 0) {
    return (
      <div className="bg-surface text-foreground flex aspect-[4/3] items-center justify-center rounded-md p-4 text-center">
        {t("none")}
      </div>
    );
  }

  const show = (next: number, opener: HTMLElement) => {
    openerRef.current = opener;
    setIndex(next);
    setOpen(true);
  };
  const step = (delta: number) => setIndex((current) => (current + delta + total) % total);
  const thumbs = images.slice(1, 1 + THUMBNAILS);
  const hidden = total - 1 - THUMBNAILS;
  const current = images[index] ?? images[0]!;

  return (
    <section aria-label={t("label")}>
      <button
        type="button"
        onClick={(event) => show(0, event.currentTarget)}
        aria-label={t("open", { index: 1, total })}
        className="bg-surface relative block aspect-[4/3] w-full overflow-hidden rounded-md"
      >
        <Image
          src={images[0]!.src}
          alt={images[0]!.alt ?? ""}
          fill
          sizes="(min-width: 1024px) 66vw, 100vw"
          preload
          className="object-cover"
        />
      </button>
      {thumbs.length > 0 ? (
        <ul className="mt-2 grid grid-cols-5 gap-2">
          {thumbs.map((image, position) => {
            const imageIndex = position + 1;
            const isLast = position === THUMBNAILS - 1 && hidden > 0;
            return (
              <li key={`${image.src}-${String(imageIndex)}`}>
                <button
                  type="button"
                  onClick={(event) => show(imageIndex, event.currentTarget)}
                  aria-label={t("open", { index: imageIndex + 1, total })}
                  className="bg-surface relative block aspect-square w-full overflow-hidden rounded-sm"
                >
                  <Image
                    src={image.src}
                    alt={image.alt ?? ""}
                    fill
                    sizes="(min-width: 1024px) 14vw, 20vw"
                    className="object-cover"
                  />
                  {isLast ? (
                    <span
                      aria-hidden="true"
                      className="bg-foreground/70 text-background absolute inset-0 flex items-center justify-center text-lg font-semibold"
                    >
                      +{hidden}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="inset-0 flex flex-col bg-black/95 p-4 text-white"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            openerRef.current?.focus();
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") step(-1);
            if (event.key === "ArrowRight") step(1);
          }}
        >
          <div className="flex items-center justify-between gap-4">
            <DialogTitle className="text-base font-semibold">{t("dialogTitle")}</DialogTitle>
            <DialogDescription className="sr-only">
              {t("counter", { index: index + 1, total })}
            </DialogDescription>
            <p aria-hidden="true" className="ml-auto text-sm">
              {t("counter", { index: index + 1, total })}
            </p>
            <DialogClose className="min-h-11 min-w-11 rounded-md border border-white px-3">
              {t("close")}
            </DialogClose>
          </div>
          <div className="relative my-4 min-h-0 flex-1">
            <Image
              key={current.src}
              src={current.src}
              alt={current.alt ?? ""}
              fill
              sizes="100vw"
              className="object-contain"
            />
          </div>
          {total > 1 ? (
            <div className="flex justify-between gap-4">
              <button
                type="button"
                onClick={() => step(-1)}
                className="min-h-11 rounded-md border border-white px-4"
              >
                {t("prev")}
              </button>
              <button
                type="button"
                onClick={() => step(1)}
                className="min-h-11 rounded-md border border-white px-4"
              >
                {t("next")}
              </button>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
