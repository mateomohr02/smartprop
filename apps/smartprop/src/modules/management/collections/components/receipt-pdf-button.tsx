"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { startDownload } from "@/modules/management/documents/lib/prepare-file";
import { getReceiptLinkAction } from "../actions/collections.actions";
import { COLLECTION_MESSAGES, failureText } from "../messages";

const t = COLLECTION_MESSAGES.receipt;

export interface ReceiptPdfButtonProps {
  receiptId: string;
  /** `R 0001-00000123`. */
  label: string;
}

/**
 * Abre el PDF del recibo. El enlace firmado se pide al tocar (vence a los pocos minutos y no se guarda). Un recibo de un
 * cobro revertido tambien tiene PDF: lleva la marca «ANULADO».
 */
export function ReceiptPdfButton({ receiptId, label }: ReceiptPdfButtonProps) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open() {
    setError(null);
    setOpening(true);
    try {
      const result = await getReceiptLinkAction(receiptId);
      if (result.ok) startDownload(result.data.url);
      else setError(failureText(result.kind, result.code, result.message) || t.unavailable);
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
