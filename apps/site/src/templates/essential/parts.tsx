import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRightIcon } from "@/modules/ui/icons";

/** Ancho comun de todo el sitio: los mismos bordes izquierdo y derecho en cabecera, paginas y pie. */
export const WRAP = "sp-wrap max-w-[84rem]";

/** Titulo de pagina (h1) y de seccion (h2): un solo escalon cada uno, jerarquia por peso y tamano, sin color. */
export const H1 = "text-[1.75rem] leading-[1.1] font-semibold tracking-[-0.03em] sm:text-4xl";
export const H2 = "text-xl leading-tight font-semibold tracking-[-0.02em] sm:text-2xl";

/** Fila de seccion: titulo a la izquierda y enlace «Ver todas» a la derecha, sobre un filete. */
export function SectionHead({
  title,
  href,
  label,
}: {
  title: string;
  href: string;
  label: string;
}): ReactNode {
  return (
    <div className="border-foreground flex flex-wrap items-end justify-between gap-x-6 gap-y-1 border-b pb-2">
      <h2 className={H2}>{title}</h2>
      <Link
        href={href}
        className="sp-link text-foreground inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold"
      >
        {label}
        <ArrowRightIcon width={16} height={16} />
      </Link>
    </div>
  );
}
