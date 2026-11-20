import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { NavIcon } from "@/modules/shell/components/nav-icons";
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
    <StateCard
      role="alert"
      tone="error"
      icon={<NavIcon name="alert" className="size-7" />}
      title={title}
      action={
        <Link href={retryHref} className={cn(buttonVariants())}>
          {MESSAGES.common.retry}
        </Link>
      }
    >
      {text}
    </StateCard>
  );
}

export function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <StateCard icon={<NavIcon name="search" className="size-7" />} title={title}>
      {text}
    </StateCard>
  );
}
