"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Textarea } from "@/components/ui/select";
import { MESSAGES, failureText } from "../messages";
import type { ActionResult } from "../types/action-result";
import type { NoteFormValues } from "../schemas/tenant-forms.schema";

export interface NoteDialogProps<T, R> {
  open: boolean;
  title: string;
  description?: string | undefined;
  noteLabel?: string | undefined;
  hint?: string | undefined;
  submitLabel: string;
  /** Schema compartido de la accion (nota obligatoria, que queda en la auditoria). */
  schema: z.ZodType<T, NoteFormValues>;
  /** Llama a la accion con el payload ya validado. */
  run: (payload: T) => Promise<ActionResult<R>>;
  onClose: () => void;
  /** Se llama con la accion exitosa (antes de cerrar). */
  onDone: (data: R) => void;
}

/**
 * Dialogo de una accion con nota obligatoria (resolver un error, reintentar un envio, marcar "no aplica"). La nota
 * se valida con el schema compartido y la API la vuelve a validar; queda en el `AuditLog` junto con el usuario.
 */
export function NoteDialog<T, R>({
  open,
  title,
  description,
  noteLabel = MESSAGES.common.noteLabel,
  hint = MESSAGES.common.noteHint,
  submitLabel,
  schema,
  run,
  onClose,
  onDone,
}: NoteDialogProps<T, R>) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError: setFieldError,
    formState: { errors },
  } = useForm<NoteFormValues, unknown, T>({
    resolver: zodResolver(schema),
    defaultValues: { note: "" },
  });

  function close() {
    setError(null);
    reset({ note: "" });
    onClose();
  }

  const onSubmit = handleSubmit((payload) => {
    setError(null);
    startTransition(async () => {
      const result = await run(payload);
      if (result.ok) {
        reset({ note: "" });
        onDone(result.data);
        return;
      }
      const noteError = result.fieldErrors.find((fieldError) => fieldError.field === "note");
      if (result.kind === "validation" && noteError) {
        setFieldError("note", { type: "server", message: noteError.message });
        return;
      }
      setError(failureText(result.kind, result.code, result.message));
    });
  });

  return (
    <Modal open={open} title={title} onClose={close} busy={isPending}>
      <form onSubmit={onSubmit} noValidate className="space-y-3" aria-busy={isPending}>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        {error ? <Alert variant="error">{error}</Alert> : null}
        <FormField id="note-dialog-note" label={noteLabel} hint={hint} error={errors.note?.message}>
          {(control) => <Textarea {...control} rows={3} maxLength={500} {...register("note")} />}
        </FormField>
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={close} disabled={isPending}>
            {MESSAGES.common.cancel}
          </Button>
          <Button type="submit" disabled={isPending}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
