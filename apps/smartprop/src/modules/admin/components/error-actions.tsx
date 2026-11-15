"use client";

import { ErrorLogActionSchema, type ErrorLogStatus } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { reopenErrorAction, resolveErrorAction } from "../actions/review.actions";
import { MESSAGES } from "../messages";
import { NoteDialog } from "./note-dialog";

export interface ErrorActionsProps {
  errorId: string;
  status: ErrorLogStatus;
  /** Texto accesible del boton (distingue las filas de la lista). */
  label: string;
  size?: "sm" | "default";
  /** En el detalle se muestra el aviso de exito; en la lista alcanza con refrescar. */
  showNotice?: boolean;
}

/**
 * Resolver o reabrir un error agrupado (D17). La nota es obligatoria (minimo 5 caracteres) y queda en la auditoria. Si
 * el error vuelve a ocurrir el registro lo reabre solo. Repetir la accion (otro superadmin ya lo cambio) es 409
 * `INVALID_TRANSITION` y se explica.
 */
export function ErrorActions({
  errorId,
  status,
  label,
  size = "sm",
  showNotice = false,
}: ErrorActionsProps) {
  const t = MESSAGES.review.errorDetail;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const resolving = status === "open";
  // El texto visible va entero en el nombre accesible (en la lista es corto; en el detalle, el de la accion).
  const buttonText = showNotice
    ? resolving
      ? t.resolve
      : t.reopen
    : resolving
      ? MESSAGES.review.errors.resolve
      : MESSAGES.review.errors.reopen;

  return (
    <>
      <Button
        type="button"
        size={size}
        variant="outline"
        aria-label={`${buttonText}: ${label}`}
        onClick={() => {
          setDone(null);
          setOpen(true);
        }}
      >
        {buttonText}
      </Button>
      {showNotice && done ? (
        <Alert variant="success" className="basis-full">
          {done}
        </Alert>
      ) : null}
      <NoteDialog
        open={open}
        title={resolving ? t.resolveTitle : t.reopenTitle}
        description={label}
        noteLabel={t.note}
        hint={t.noteHint}
        submitLabel={resolving ? t.resolve : t.reopen}
        schema={ErrorLogActionSchema}
        run={(payload) =>
          resolving ? resolveErrorAction(errorId, payload) : reopenErrorAction(errorId, payload)
        }
        onClose={() => setOpen(false)}
        onDone={() => {
          setOpen(false);
          setDone(resolving ? t.resolved : t.reopened);
          router.refresh();
        }}
      />
    </>
  );
}
