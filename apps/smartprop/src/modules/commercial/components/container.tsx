import { cn } from "@/lib/utils";

/** Columna del sitio comercial: mismos bordes izquierdo y derecho en todas las secciones. */
export function Container({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("mx-auto w-full max-w-6xl px-5 sm:px-8", className)} {...props} />;
}
