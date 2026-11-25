import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRightIcon } from "@/modules/ui/icons";

/** Ancho comun de todo el sitio: los mismos bordes izquierdo y derecho en cabecera, paginas y pie. */
export const WRAP = "sp-wrap max-w-[84rem]";

/** Titulo de pagina (h1) interior, de seccion (h2) y de bloque (h3): un escalon cada uno, todo en negrita y apretado. */
export const H1 = "text-[2.25rem] leading-[0.98] font-bold tracking-[-0.04em] sm:text-[3.5rem]";
export const H2 = "text-[1.75rem] leading-[1.05] font-bold tracking-[-0.035em] sm:text-[2.25rem]";
export const H3 = "text-xl leading-tight font-bold tracking-[-0.02em]";

/** Etiqueta cuadrada con filete: la operacion («Venta», «Alquiler»). */
export const TAG =
  "border-foreground inline-block border px-1.5 py-0.5 text-xs leading-none font-semibold";

/**
 * LA COTA, firma grafica de la variante: una linea de medida con marcas en los extremos, como en un plano. Rotula con
 * una cifra real (la superficie de la propiedad). Las lineas son decorativas (`aria-hidden`); el rotulo es contenido.
 */
export function Cota({ label, className = "" }: { label: string; className?: string }) {
  return (
    <p className={`ess-num text-foreground flex items-center gap-2 text-xs ${className}`}>
      <span aria-hidden="true" className="ess-dim min-w-1 flex-1 origin-right border-l" />
      {label}
      <span aria-hidden="true" className="ess-dim min-w-1 flex-1 origin-left border-r" />
    </p>
  );
}

/** Linea de medida sola (sin rotulo): remata titulos de seccion y fotos. */
export function Dim({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`ess-dim border-x ${className}`} />;
}

/** Cabecera de seccion: titulo, linea de medida que se estira y la accion «Ver todas» al final de la linea. */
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
    <div className="text-foreground flex flex-wrap items-center gap-x-5 gap-y-1 sm:flex-nowrap">
      <h2 className={`${H2} min-w-0`}>{title}</h2>
      <Dim className="hidden min-w-8 flex-1 sm:block" />
      <Link
        href={href}
        className="sp-link group/more inline-flex min-h-11 shrink-0 items-center gap-1.5 text-sm font-semibold"
      >
        {label}
        <ArrowRightIcon
          width={16}
          height={16}
          className="transition-transform duration-200 group-hover/more:translate-x-0.5 motion-reduce:transition-none"
        />
      </Link>
    </div>
  );
}

/** Titulo de un bloque interior (ficha, filtros): regla de tinta gruesa arriba y el titulo debajo. */
export function BlockTitle({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h2
      id={id}
      className="border-foreground border-t-2 pt-3 text-xl leading-tight font-bold tracking-[-0.02em]"
    >
      {children}
    </h2>
  );
}

/** Luminancia relativa de un color `#rgb` o `#rrggbb` (0 a 1); `null` si no es hexadecimal. */
export function luminance(hex: string): number | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const full = m[1]!.length === 3 ? m[1]!.replace(/./g, (c) => c + c) : m[1]!;
  const lin = [0, 2, 4].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
}
