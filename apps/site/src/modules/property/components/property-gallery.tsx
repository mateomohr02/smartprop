"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import dynamic from "next/dynamic";
import { fillMessage } from "@/i18n/fill-message";
import type { Messages } from "@/i18n/messages";

export interface GalleryImage {
  /** URL base de Cloudinary (la entrega arma el ancho con el loader de `next/image`). */
  src: string;
  /** Texto alternativo ya resuelto al idioma; `null` = decorativa. */
  alt: string | null;
}

const THUMBNAILS = 4;

const GalleryLightbox = dynamic(() => import("./gallery-lightbox"), { ssr: false });

/**
 * Galeria del detalle (S3): la primera foto grande (es el LCP: `preload`), miniaturas y un dialogo accesible
 * (Radix: foco atrapado, Escape, retorno del foco) para ampliar con anterior/siguiente y flechas del teclado.
 * Cada foto tiene espacio reservado (`aspect-*`): sin salto de layout. El texto alternativo viene por idioma (D16).
 */
export function PropertyGallery({
  images,
  labels,
}: {
  images: readonly GalleryImage[];
  labels: Messages["gallery"];
}) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const [index, setIndex] = useState(0);
  // El dialogo no se abre con un `DialogTrigger`: el foco vuelve a mano al control que lo abrio.
  const openerRef = useRef<HTMLElement | null>(null);
  const total = images.length;

  if (total === 0) {
    return (
      <div className="bg-surface text-muted flex aspect-[4/3] items-center justify-center rounded-lg p-4 text-center">
        {labels.none}
      </div>
    );
  }

  const show = (next: number, opener: HTMLElement) => {
    openerRef.current = opener;
    setIndex(next);
    setOpened(true);
    setOpen(true);
  };
  const step = (delta: number) => setIndex((current) => (current + delta + total) % total);
  const thumbs = images.slice(1, 1 + THUMBNAILS);
  const hidden = total - 1 - THUMBNAILS;
  // La grilla se adapta a la cantidad de miniaturas para no dejar huecos: 0 (foto sola), 1-2 (columna lateral de
  // 3 columnas) y 3-4 (2 columnas de portada y miniaturas de a una; con 3, la ultima ocupa el ancho de dos).
  const sideColumn = thumbs.length === 1 || thumbs.length === 2;
  const gridCols = sideColumn ? "md:grid-cols-3" : "md:grid-cols-4";
  const mainCols = thumbs.length === 0 ? "md:col-span-4" : "md:col-span-2";
  const thumbClass = (position: number): string =>
    thumbs.length === 1 || (thumbs.length === 3 && position === 2)
      ? thumbs.length === 1
        ? "md:row-span-2"
        : "md:col-span-2"
      : "";
  const thumbHeight = (): string =>
    thumbs.length === 1 ? "md:h-[var(--gh)]" : "md:h-[calc(var(--gh)/2-0.125rem)]";

  return (
    <section
      aria-label={labels.label}
      className={`md:grid ${gridCols} md:grid-rows-2 md:gap-1 md:overflow-hidden md:rounded-xl md:[--gh:30rem]`}
    >
      <button
        type="button"
        onClick={(event) => show(0, event.currentTarget)}
        aria-label={fillMessage(labels.open, { index: 1, total })}
        className={`sp-card-photo bg-surface relative block aspect-[4/3] w-full overflow-hidden rounded-xl ${mainCols} md:row-span-2 md:aspect-auto md:h-[var(--gh)] md:rounded-none`}
      >
        <Image
          src={images[0]!.src}
          alt={images[0]!.alt ?? ""}
          fill
          sizes="(min-width: 1024px) 40vw, 100vw"
          preload
          className="object-cover"
        />
        {total > 1 ? (
          <span
            aria-hidden="true"
            className="bg-foreground/75 text-background sp-num absolute right-3 bottom-3 rounded-full px-3 py-1 text-xs font-semibold md:hidden"
          >
            {fillMessage(labels.counter, { index: 1, total })}
          </span>
        ) : null}
      </button>
      {thumbs.length > 0 ? (
        <ul className="mt-2 grid grid-cols-4 gap-2 md:contents">
          {thumbs.map((image, position) => {
            const imageIndex = position + 1;
            const isLast = position === THUMBNAILS - 1 && hidden > 0;
            return (
              <li
                key={`${image.src}-${String(imageIndex)}`}
                className={`md:min-h-0 ${thumbClass(position)}`}
              >
                <button
                  type="button"
                  onClick={(event) => show(imageIndex, event.currentTarget)}
                  aria-label={fillMessage(labels.open, { index: imageIndex + 1, total })}
                  className={`sp-card-photo bg-surface relative block aspect-square w-full overflow-hidden rounded-md md:aspect-auto ${thumbHeight()} md:rounded-none`}
                >
                  <Image
                    src={image.src}
                    alt={image.alt ?? ""}
                    fill
                    sizes="(min-width: 1024px) 20vw, 25vw"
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

      {/* Radix se descarga la primera vez que se abre una foto, no con la pagina. */}
      {opened ? (
        <GalleryLightbox
          images={images}
          index={index}
          open={open}
          onOpenChange={setOpen}
          onStep={step}
          onCloseFocus={() => openerRef.current?.focus()}
          labels={labels}
        />
      ) : null}
    </section>
  );
}
