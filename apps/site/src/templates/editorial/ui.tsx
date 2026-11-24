import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRightIcon } from "@/modules/ui/icons";

/** Contenedor de la variante: mas ancho que el de `classic`, mismos bordes izquierdo y derecho en toda la pagina. */
export const ED_WRAP = "mx-auto w-full max-w-[88rem] px-4 sm:px-8 lg:px-12";

/** Versalitas finas: solo para acciones y navegacion (nunca como rotulo encima de un titular). */
export const ED_LABEL = "text-xs font-semibold tracking-[0.14em] uppercase";

/** Filete doble: la firma de la variante. Abre cada seccion, como en un impreso. */
export const ED_RULE = "border-foreground border-t-4 border-double";

/** Titular de seccion (h2). */
export const ED_H2 =
  "font-heading text-[clamp(2rem,1.4rem+2.4vw,3.5rem)] leading-[1.05] font-light text-balance";

/** Titular de pagina (h1) de las paginas interiores. */
export const ED_H1 =
  "font-heading text-[clamp(2.5rem,1.4rem+4.4vw,5.25rem)] leading-[1] font-light tracking-[-0.03em]";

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
 * Cabecera de seccion: filete doble arriba, el titular a la izquierda y la accion a la derecha (alineada a su base).
 * Sin rotulo previo: el titular lleva el peso.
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
      className={`${ED_RULE} flex flex-wrap items-end justify-between gap-x-8 gap-y-3 pt-6 ${className}`}
    >
      <h2 className={`${ED_H2} max-w-[18ch]`}>{title}</h2>
      {children}
    </header>
  );
}

/**
 * Bloque de ficha con titulo en el margen: en pantallas anchas el titular (serif) queda a la izquierda y el contenido
 * a la derecha; en las chicas se apilan. Es el modulo de la ficha de la propiedad.
 */
export function Marginal({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className={`${ED_RULE} grid gap-x-8 gap-y-5 pt-5 md:grid-cols-[8.5rem_minmax(0,1fr)]`}
    >
      <h2 id={id} className="font-heading text-2xl leading-tight font-normal">
        {title}
      </h2>
      <div className="min-w-0">{children}</div>
    </section>
  );
}
