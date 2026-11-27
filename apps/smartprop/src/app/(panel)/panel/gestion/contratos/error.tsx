"use client";

import { Button } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { MESSAGES } from "@/modules/management/leases/messages";
import { NavIcon } from "@/modules/shell/components/nav-icons";

/** Fallo inesperado al renderizar contratos. No muestra el detalle del error (puede traer datos personales). */
export default function LeasesError({ reset }: { error: Error; reset: () => void }) {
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
