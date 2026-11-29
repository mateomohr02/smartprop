import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Datos de una ficha como filas: el rotulo a la izquierda y el valor a la derecha, con una linea suave entre filas. Es el
 * mismo patron que el resumen del contrato (G5) y sirve para cualquier ficha de solo lectura de gestion. Los valores van
 * con cifras tabulares y alineados a la derecha, asi los importes quedan en una columna.
 */
export function Facts({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("max-w-2xl divide-y divide-border", className)}>{children}</dl>;
}

export function Fact({
  label,
  children,
  strong = false,
}: {
  label: string;
  children: ReactNode;
  /** El dato que se mira primero (un total): mas peso. */
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "text-right text-sm break-words tabular-nums",
          strong ? "font-semibold" : "font-medium",
        )}
      >
        {children}
      </dd>
    </div>
  );
}
