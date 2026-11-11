import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const alertVariants = cva("rounded-md border px-3 py-2 text-sm", {
  variants: {
    variant: {
      error: "border-err text-err",
      warning: "border-warn text-warn",
      success: "border-ok text-ok",
      info: "border-border text-foreground bg-muted",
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
