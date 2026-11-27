"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { failureText } from "../../shared/messages";
import { archivePersonAction, unarchivePersonAction } from "../actions/people.actions";
import { PEOPLE_MESSAGES } from "../messages";

export interface ArchiveControlProps {
  personId: string;
  archived: boolean;
}

/**
 * Archivar o desarchivar una persona (solo dueño y administrador: la API responde 403 al agente). Archivar pide
 * confirmacion; si la persona tiene relaciones vivas (contrato vigente, titularidad), la API responde 409
 * `INVALID_TRANSITION` con el motivo y aca se muestra tal cual.
 */
export function ArchiveControl({ personId, archived }: ArchiveControlProps) {
  const t = PEOPLE_MESSAGES.archive;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  function run() {
    setError(null);
    startTransition(async () => {
      const result = archived
        ? await unarchivePersonAction(personId)
        : await archivePersonAction(personId);
      setConfirming(false);
      if (result.ok) {
        setDone(archived ? t.unarchivedOk : t.archivedOk);
        router.refresh();
        return;
      }
      setError(failureText(result.kind, result.code, result.message));
    });
  }

  return (
    <div className="space-y-2">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {done ? <Alert variant="success">{done}</Alert> : null}
      <Button
        type="button"
        variant={archived ? "default" : "outline"}
        disabled={isPending}
        onClick={() => (archived ? run() : setConfirming(true))}
      >
        {isPending ? t.working : archived ? t.unarchive : t.archive}
      </Button>
      <ConfirmDialog
        open={confirming}
        title={t.confirmTitle}
        confirmLabel={t.confirmButton}
        cancelLabel={t.cancel}
        pending={isPending}
        onConfirm={run}
        onCancel={() => setConfirming(false)}
      >
        {t.confirmText}
      </ConfirmDialog>
    </div>
  );
}
