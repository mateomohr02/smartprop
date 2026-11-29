"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { startDownload } from "@/modules/management/documents/lib/prepare-file";
import { getSettlementPdfLinkAction } from "../actions/settlements.actions";
import { SETTLEMENT_MESSAGES, failureText } from "../messages";

const t = SETTLEMENT_MESSAGES.pdf;

export interface SettlementPdfButtonProps {
  settlementId: string;
  /** `Liquidación 17`. */
  label: string;
}

/**
 * Abre el PDF de la liquidación. El enlace firmado se pide al tocar (vence a los 5 minutos y no se guarda): nunca hay una URL
 * pública del archivo. El nombre accesible empieza con el texto visible.
 */
export function SettlementPdfButton({ settlementId, label }: SettlementPdfButtonProps) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open() {
    setError(null);
    setOpening(true);
    try {
      const result = await getSettlementPdfLinkAction(settlementId);
      if (result.ok) startDownload(result.data.url);
      else setError(failureText(result.kind, result.code, result.message, "pdf") || t.unavailable);
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        disabled={opening}
        aria-label={opening ? undefined : t.openFor(label)}
        onClick={() => void open()}
      >
        {opening ? t.opening : t.open}
      </Button>
      {error ? <Alert variant="error">{error}</Alert> : null}
    </div>
  );
}
