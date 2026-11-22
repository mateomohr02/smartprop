import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-[background-color,filter,box-shadow,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "btn-metal",
        outline:
          "bg-surface text-foreground shadow-card ring-1 ring-brand-100 ring-inset hover:bg-primary-soft hover:text-primary",
        ghost: "hover:bg-primary-soft hover:text-primary",
        /** Accion destructiva o negativa: rojo del sistema, sin metal (el metal es la accion primaria azul). */
        danger: "bg-err text-white hover:brightness-110 active:translate-y-px",
      },
      size: {
        default: "h-11 px-4 py-2",
        sm: "h-11 px-3 md:h-9",
        lg: "h-12 px-8",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { buttonVariants };
