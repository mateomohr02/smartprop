"use client";

import Image from "next/image";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Messages } from "@/i18n/messages";
import { fillMessage } from "@/i18n/fill-message";
import type { GalleryImage } from "./property-gallery";

/**
 * Dialogo de la galeria ampliada (Radix: foco atrapado, Escape, retorno del foco). Vive en su propio archivo porque
 * `PropertyGallery` lo carga recien cuando el visitante abre una foto: Radix no entra al JavaScript inicial del
 * detalle (LCP, NF-02).
 */
export default function GalleryLightbox({
  images,
  index,
  open,
  onOpenChange,
  onStep,
  onCloseFocus,
  labels,
}: {
  images: readonly GalleryImage[];
  index: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStep: (delta: number) => void;
  onCloseFocus: () => void;
  labels: Messages["gallery"];
}) {
  const total = images.length;
  const current = images[index] ?? images[0]!;
  const counter = fillMessage(labels.counter, { index: index + 1, total });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="inset-0 flex flex-col bg-black/95 p-4 text-white"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onCloseFocus();
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") onStep(-1);
          if (event.key === "ArrowRight") onStep(1);
        }}
      >
        <div className="flex items-center justify-between gap-4">
          <DialogTitle className="text-base font-semibold">{labels.dialogTitle}</DialogTitle>
          <DialogDescription className="sr-only">{counter}</DialogDescription>
          <p aria-hidden="true" className="ml-auto text-sm">
            {counter}
          </p>
          <DialogClose className="min-h-11 min-w-11 rounded-md border border-white/40 px-4 transition-colors hover:bg-white/10">
            {labels.close}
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
              onClick={() => onStep(-1)}
              className="min-h-11 rounded-md border border-white/40 px-5 transition-colors hover:bg-white/10"
            >
              {labels.prev}
            </button>
            <button
              type="button"
              onClick={() => onStep(1)}
              className="min-h-11 rounded-md border border-white/40 px-5 transition-colors hover:bg-white/10"
            >
              {labels.next}
            </button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
