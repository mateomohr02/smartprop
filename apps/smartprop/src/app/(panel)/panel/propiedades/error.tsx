"use client";

import { StateCard } from "@/components/ui/state-card";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { Button } from "@/components/ui/button";
import { MESSAGES } from "@/modules/property/messages";

/** Fallo inesperado al renderizar propiedades. No muestra el detalle del error (puede traer datos). */
export default function PropertiesError({ reset }: { error: Error; reset: () => void }) {
  return (
    <StateCard
      role="alert"
      tone="error"
      icon={<NavIcon name="alert" className="size-7" />}
      title={MESSAGES.list.errorTitle}
      action={
        <Button type="button" onClick={reset}>
          {MESSAGES.list.retry}
        </Button>
      }
    >
      {MESSAGES.list.errorText}
    </StateCard>
  );
}
