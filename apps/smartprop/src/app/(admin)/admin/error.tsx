"use client";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { MESSAGES } from "@/modules/admin/messages";

/** Fallo inesperado al renderizar el backoffice. No muestra el detalle del error. */
export default function AdminError({ reset }: { error: Error; reset: () => void }) {
  return (
    <Alert variant="error" className="space-y-2">
      <p className="font-medium">{MESSAGES.common.errorTitle}</p>
      <p>{MESSAGES.common.errorText}</p>
      <Button type="button" variant="outline" size="sm" onClick={reset} className="text-foreground">
        {MESSAGES.common.retry}
      </Button>
    </Alert>
  );
}
