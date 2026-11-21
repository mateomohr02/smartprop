"use client";

import { Button } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { MESSAGES } from "@/modules/user/messages";

/** Fallo inesperado al renderizar Usuarios. No muestra el detalle del error (puede traer datos). */
export default function UsersError({ reset }: { error: Error; reset: () => void }) {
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
