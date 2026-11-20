"use client";

import { StateCard } from "@/components/ui/state-card";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { Button } from "@/components/ui/button";
import { MESSAGES } from "../messages";

/** Fallo inesperado al renderizar P1 o P6. No muestra el detalle del error. */
export function MetricsError({ reset }: { reset: () => void }) {
  return (
    <StateCard
      role="alert"
      tone="error"
      icon={<NavIcon name="alert" className="size-7" />}
      title={MESSAGES.shared.errorTitle}
      action={
        <Button type="button" onClick={reset}>
          {MESSAGES.shared.retry}
        </Button>
      }
    >
      {MESSAGES.shared.errorText}
    </StateCard>
  );
}
