import * as React from "react";
import { cn } from "@/lib/utils";

/** `<select>` nativo con el estilo de `Input`: accesible por teclado y en movil sin trabajo extra. */
export function Select({ className, ...props }: React.ComponentProps<"select">) {
  return (
    <select
      className={cn(
        "h-10 w-full min-w-0 rounded-md border border-border bg-background px-3 text-base text-foreground disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-err",
        className,
      )}
      {...props}
    />
  );
}

export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(
        "min-h-24 w-full min-w-0 rounded-md border border-border bg-background px-3 py-2 text-base text-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-err",
        className,
      )}
      {...props}
    />
  );
}

/** Casilla con su etiqueta; el area clicable incluye el texto. */
export function Checkbox({
  label,
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "type"> & { label: React.ReactNode }) {
  return (
    <label className={cn("flex items-start gap-2 text-sm", className)}>
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]"
        {...props}
      />
      <span>{label}</span>
    </label>
  );
}
