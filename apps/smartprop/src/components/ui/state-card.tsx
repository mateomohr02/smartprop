import { cn } from "@/lib/utils";

const TONES = {
  neutral: "bg-primary-soft text-primary",
  error: "bg-err-soft text-err",
  warn: "bg-warn-soft text-warn",
} as const;

export interface StateCardProps {
  /** `neutral`: vacio o bloqueado por plan; `error`: algo fallo; `warn`: pago vencido. */
  tone?: keyof typeof TONES;
  /** Icono dibujado (decorativo): va en un circulo tintado. */
  icon?: React.ReactNode;
  title: string;
  children?: React.ReactNode;
  /** Botones o enlaces de salida. */
  action?: React.ReactNode;
  className?: string;
  role?: "alert" | "status";
  /** Etiqueta del titulo: `p` por defecto; `h1` o `h2` cuando es el titulo de la pantalla o de la seccion. */
  titleAs?: "p" | "h1" | "h2" | "h3";
  titleId?: string;
}

/**
 * Estado de una pantalla o seccion (vacio, error, bloqueado por plan, pago vencido): tarjeta con un icono en un
 * circulo tintado, un titulo, el texto que explica y la accion que sigue. El color nunca es el unico dato.
 */
export function StateCard({
  tone = "neutral",
  icon,
  title,
  children,
  action,
  className,
  role,
  titleAs: Title = "p",
  titleId,
}: StateCardProps) {
  return (
    <div
      role={role}
      className={cn("card flex flex-col items-center px-5 py-8 text-center", className)}
    >
      {icon ? (
        <span
          aria-hidden="true"
          className={cn("mb-4 flex size-14 items-center justify-center rounded-full", TONES[tone])}
        >
          {icon}
        </span>
      ) : null}
      <Title id={titleId} className="font-display text-lg font-semibold">
        {title}
      </Title>
      {children ? (
        <div className="mt-1 max-w-prose text-sm text-muted-foreground">{children}</div>
      ) : null}
      {action ? <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
