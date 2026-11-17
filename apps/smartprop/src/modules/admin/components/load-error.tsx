import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { MESSAGES } from "../messages";

export interface LoadErrorProps {
  title: string;
  text?: string;
  /** Ruta (sin basePath) a la que lleva "Reintentar". */
  retryHref: string;
}

/** Fallo al cargar una lectura (red o 5xx): mensaje en español y reintento, sin detalles tecnicos. */
export function LoadError({ title, text = MESSAGES.common.errorText, retryHref }: LoadErrorProps) {
  return (
    <Alert variant="error" className="space-y-2">
      <p className="font-medium">{title}</p>
      <p>{text}</p>
      <Link
        href={retryHref}
        className={cn(buttonVariants({ variant: "outline", size: "sm" }), "text-foreground")}
      >
        {MESSAGES.common.retry}
      </Link>
    </Alert>
  );
}

export function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="rounded-md border border-dashed border-border bg-surface p-8 text-center">
      <p className="text-base font-semibold">{title}</p>
      <p className="mx-auto mt-1 max-w-prose text-sm text-muted-foreground">{text}</p>
    </div>
  );
}
