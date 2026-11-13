"use client";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { MESSAGES } from "@/modules/property/messages";

/** Fallo inesperado al renderizar propiedades. No muestra el detalle del error (puede traer datos). */
export default function PropertiesError({ reset }: { error: Error; reset: () => void }) {
  return (
    <Alert variant="error" className="space-y-2">
      <p className="font-medium">{MESSAGES.list.errorTitle}</p>
      <p>{MESSAGES.list.errorText}</p>
      <Button type="button" variant="outline" size="sm" onClick={reset} className="text-foreground">
        {MESSAGES.list.retry}
      </Button>
    </Alert>
  );
}
