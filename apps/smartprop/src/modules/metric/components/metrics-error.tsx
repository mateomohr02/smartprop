"use client";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { MESSAGES } from "../messages";

/** Fallo inesperado al renderizar P1 o P6. No muestra el detalle del error. */
export function MetricsError({ reset }: { reset: () => void }) {
  return (
    <Alert variant="error" className="space-y-2">
      <p className="font-medium">{MESSAGES.shared.errorTitle}</p>
      <p>{MESSAGES.shared.errorText}</p>
      <Button type="button" variant="outline" size="sm" onClick={reset} className="text-foreground">
        {MESSAGES.shared.retry}
      </Button>
    </Alert>
  );
}
