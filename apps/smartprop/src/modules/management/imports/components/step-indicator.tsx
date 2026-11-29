import { cn } from "@/lib/utils";
import { IMPORT_MESSAGES } from "../messages";

export interface StepIndicatorProps {
  /** Paso actual, de 1 a 4 (plantilla, subir, revisar, resultado). */
  current: 1 | 2 | 3 | 4;
}

/**
 * Los cuatro pasos de la importacion. Es una lista ordenada: el paso actual lleva `aria-current="step"` y el texto
 * «paso actual» para quien no ve el color; los anteriores dicen «listo». Nunca es el color lo unico que informa.
 */
export function StepIndicator({ current }: StepIndicatorProps) {
  const t = IMPORT_MESSAGES.steps;
  return (
    <nav aria-label={t.label}>
      <ol className="grid grid-cols-4 gap-2">
        {t.items.map((label, index) => {
          const number = index + 1;
          const state = number < current ? "done" : number === current ? "current" : "todo";
          return (
            <li
              key={label}
              aria-current={state === "current" ? "step" : undefined}
              className="flex min-w-0 flex-col items-center gap-1.5 text-center"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-8 items-center justify-center rounded-full text-sm font-semibold tabular-nums",
                  state === "current" && "btn-metal",
                  state === "done" && "bg-ok-soft text-ok",
                  state === "todo" && "bg-muted text-muted-foreground",
                )}
              >
                {state === "done" ? "✓" : number}
              </span>
              <span
                className={cn(
                  "text-xs break-words",
                  state === "current" ? "font-semibold" : "text-muted-foreground",
                )}
              >
                {label}
                {state !== "todo" ? (
                  <span className="sr-only">{` (${state === "done" ? t.done : t.current})`}</span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
