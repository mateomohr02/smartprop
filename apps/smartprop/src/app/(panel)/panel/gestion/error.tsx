"use client";

import { Button } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { SHARED_MESSAGES } from "@/modules/management/shared/messages";
import { NavIcon } from "@/modules/shell/components/nav-icons";

/** Fallo inesperado al renderizar la gestion. No muestra el detalle del error (puede traer datos personales). */
export default function ManagementError({ reset }: { error: Error; reset: () => void }) {
  const t = SHARED_MESSAGES.loadError;
  return (
    <StateCard
      role="alert"
      tone="error"
      icon={<NavIcon name="alert" className="size-7" />}
      title={t.title}
      action={
        <Button type="button" onClick={reset}>
          {t.retry}
        </Button>
      }
    >
      {t.text}
    </StateCard>
  );
}
