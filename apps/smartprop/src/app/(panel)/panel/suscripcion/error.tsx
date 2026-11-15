"use client";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { MESSAGES } from "@/modules/billing/messages";

/** Fallo inesperado al renderizar P8. No muestra el detalle del error (puede traer datos). */
export default function SubscriptionError({ reset }: { error: Error; reset: () => void }) {
  return (
    <Alert variant="error" className="space-y-2">
      <p className="font-medium">{MESSAGES.errorTitle}</p>
      <p>{MESSAGES.errorText}</p>
      <Button type="button" variant="outline" size="sm" onClick={reset} className="text-foreground">
        {MESSAGES.retry}
      </Button>
    </Alert>
  );
}
