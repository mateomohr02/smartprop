import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRightIcon } from "@/modules/ui/icons";

/** Contenedor de la variante: mas ancho que el de `classic`, mismos bordes izquierdo y derecho en toda la pagina. */
export const ED_WRAP = "mx-auto w-full max-w-[88rem] px-4 sm:px-8 lg:px-12";

/** Versalitas finas: rotulos, operaciones, navegacion. */
export const ED_LABEL = "text-xs font-semibold tracking-[0.16em] uppercase";

/** Titular de seccion (h2). */
export const ED_H2 =
  "font-heading text-[clamp(2rem,1.3rem+2.6vw,3.75rem)] leading-[1.04] font-light";

/** Titular de pagina (h1) de las paginas interiores. */
export const ED_H1 =
  "font-heading text-[clamp(2.5rem,1.4rem+4.6vw,5.5rem)] leading-[1] font-light tracking-[-0.03em]";

/** Parrafos de un texto plano: separados por una linea en blanco; los vacios se descartan. */
export function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

/** Enlace con flecha («Ver todas»): se subraya al pasar el puntero y la flecha avanza. */
export function ArrowLink({
  href,
  children,
  className = "",
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={`group/arrow sp-link inline-flex min-h-11 items-center gap-2.5 ${ED_LABEL} ${className}`}
    >
      {children}
      <ArrowRightIcon
        width={18}
        height={18}
        className="transition-transform duration-300 group-hover/arrow:translate-x-1 motion-reduce:transition-none"
      />
    </Link>
  );
}

/**
 * Cabecera de seccion editorial: filete firme arriba, titular a la izquierda y la accion a la derecha.
 * Los hijos de `children` (la accion) van alineados a la base del titular.
 */
export function SectionHead({
  title,
  children,
  className = "",
}: {
  title: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <header
      className={`border-foreground flex flex-wrap items-end justify-between gap-x-8 gap-y-3 border-t pt-6 ${className}`}
    >
      <h2 className={`${ED_H2} max-w-[18ch] text-balance`}>{title}</h2>
      {children}
    </header>
  );
}
