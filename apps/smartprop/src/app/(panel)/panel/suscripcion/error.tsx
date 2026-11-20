"use client";

import { StateCard } from "@/components/ui/state-card";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { Button } from "@/components/ui/button";
import { MESSAGES } from "@/modules/billing/messages";

/** Fallo inesperado al renderizar P8. No muestra el detalle del error (puede traer datos). */
export default function SubscriptionError({ reset }: { error: Error; reset: () => void }) {
  return (
    <StateCard
      role="alert"
      tone="error"
      icon={<NavIcon name="alert" className="size-7" />}
      title={MESSAGES.errorTitle}
      action={
        <Button type="button" onClick={reset}>
          {MESSAGES.retry}
        </Button>
      }
    >
      {MESSAGES.errorText}
    </StateCard>
  );
}
