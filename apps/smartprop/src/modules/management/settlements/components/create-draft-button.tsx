"use client";

import type { ManagementCurrency } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { createSettlementAction } from "../actions/settlements.actions";
import { settlementPath } from "../lib/paths";
import { SETTLEMENT_MESSAGES, failureText } from "../messages";

const t = SETTLEMENT_MESSAGES.create;

export interface CreateDraftButtonProps {
  ownerPersonId: string;
  currency: ManagementCurrency;
  cutoffDate: string;
}

/**
 * Crea el borrador del propietario en la moneda hasta la fecha de corte (L18-01). El cuerpo solo lleva esos tres datos: el
 * servidor reúne lo pendiente y calcula. Si ya había un borrador, la API responde con ese mismo y se abre igual. Los errores
 * (`NOTHING_TO_LIQUIDATE`, 403 de rol) se muestran acá.
 */
export function CreateDraftButton({ ownerPersonId, currency, cutoffDate }: CreateDraftButtonProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setError(null);
    setPending(true);
    try {
      const result = await createSettlementAction({ ownerPersonId, currency, cutoffDate });
      if (result.ok) {
        router.push(settlementPath(result.data.id));
        return;
      }
      setError(failureText(result.kind, result.code, result.message, "create"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <Button type="button" disabled={pending} onClick={() => void create()}>
        {pending ? t.working : t.submit}
      </Button>
      {error ? <Alert variant="error">{error}</Alert> : null}
    </div>
  );
}
