import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const alertVariants = cva("rounded-lg px-4 py-3 text-sm", {
  variants: {
    variant: {
      error: "bg-err-soft text-err",
      warning: "bg-warn-soft text-warn",
      success: "bg-ok-soft text-ok",
      info: "bg-surface text-foreground shadow-card",
    },
  },
  defaultVariants: { variant: "info" },
});

export interface AlertProps
  extends React.ComponentProps<"div">, VariantProps<typeof alertVariants> {}

/** Los errores y avisos urgentes se anuncian (`role="alert"`); lo informativo usa `role="status"`. */
export function Alert({ className, variant, role, ...props }: AlertProps) {
  const resolvedRole = role ?? (variant === "error" || variant === "warning" ? "alert" : "status");
  return (
    <div role={resolvedRole} className={cn(alertVariants({ variant }), className)} {...props} />
  );
}
