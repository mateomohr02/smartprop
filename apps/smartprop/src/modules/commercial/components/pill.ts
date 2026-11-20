import { cn } from "@/lib/utils";

export interface PillOptions {
  variant?: "metal" | "ghost" | "ghost-dark";
  size?: "default" | "sm" | "lg";
  block?: boolean;
  /** Permite que una etiqueta larga baje de linea (botones de tarjeta). */
  wrap?: boolean;
}

/** Clases del boton pildora del sitio comercial (CSS en `commercial.css`). Sirve para `<a>` y `<button>`. */
export function pill({
  variant = "metal",
  size = "default",
  block = false,
  wrap = false,
}: PillOptions = {}): string {
  return cn(
    "cm-pill",
    variant === "metal" && "cm-pill-metal",
    variant === "ghost" && "cm-pill-ghost",
    variant === "ghost-dark" && "cm-pill-ghost-dark",
    size === "lg" && "cm-pill-lg",
    size === "sm" && "cm-pill-sm",
    block && "cm-pill-block",
    wrap && "cm-pill-wrap",
  );
}
