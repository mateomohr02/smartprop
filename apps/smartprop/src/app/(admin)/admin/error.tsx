"use client";

import { StateCard } from "@/components/ui/state-card";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { Button } from "@/components/ui/button";
import { MESSAGES } from "@/modules/admin/messages";

/** Fallo inesperado al renderizar el backoffice. No muestra el detalle del error. */
export default function AdminError({ reset }: { error: Error; reset: () => void }) {
  return (
    <StateCard
      role="alert"
      tone="error"
      icon={<NavIcon name="alert" className="size-7" />}
      title={MESSAGES.common.errorTitle}
      action={
        <Button type="button" onClick={reset}>
          {MESSAGES.common.retry}
        </Button>
      }
    >
      {MESSAGES.common.errorText}
    </StateCard>
  );
}
