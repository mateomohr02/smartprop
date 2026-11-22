"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { UserDto } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { logoutAction } from "@/modules/auth/actions/logout.action";
import { transferOwnershipAction } from "../actions/user.actions";
import { failureText, MESSAGES } from "../messages";
import {
  TransferOwnershipFormSchema,
  type TransferOwnershipFormValues,
} from "../schemas/transfer-ownership-form.schema";

const EMPTY: TransferOwnershipFormValues = { userId: "", password: "", confirm: false };
const FIELDS = ["userId", "password"] as const;

export interface TransferOwnershipProps {
  /** Usuarios activos que no son el dueño: los unicos que pueden recibir la titularidad. */
  candidates: readonly UserDto[];
}

/**
 * Transferir la titularidad (solo el dueño, D10). Pide elegir al nuevo dueño, la contraseña y una confirmacion
 * explicita. Al terminar la API cierra la sesion del dueño anterior: se ofrece volver a ingresar.
 */
export function TransferOwnership({ candidates }: TransferOwnershipProps) {
  const t = MESSAGES.ownership;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [doneWith, setDoneWith] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError: setFieldError,
    formState: { errors },
  } = useForm<TransferOwnershipFormValues>({
    resolver: zodResolver(TransferOwnershipFormSchema),
    defaultValues: EMPTY,
  });

  function close() {
    setOpen(false);
    setError(null);
    reset(EMPTY);
  }

  const onSubmit = handleSubmit(({ userId, password }) => {
    setError(null);
    startTransition(async () => {
      const result = await transferOwnershipAction({ userId, password });
      if (result.ok) {
        reset(EMPTY);
        setDoneWith(result.data.owner.name);
        return;
      }
      if (result.kind === "validation") {
        let general: string | null = result.fieldErrors.length === 0 ? result.message : null;
        for (const fieldError of result.fieldErrors) {
          const field = FIELDS.find((name) => name === fieldError.field);
          if (field) setFieldError(field, { type: "server", message: fieldError.message });
          else general = fieldError.message;
        }
        setError(general);
        return;
      }
      setError(failureText(result.kind, result.message));
      if (result.kind === "conflict" || result.kind === "not_found") router.refresh();
    });
  });

  return (
    <section aria-labelledby="titulo-titularidad" className="card space-y-3 p-5">
      <h2 id="titulo-titularidad" className="font-display text-lg font-semibold">
        {t.heading}
      </h2>
      <p className="max-w-prose text-sm text-muted-foreground">{t.text}</p>
      {candidates.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.noCandidates}</p>
      ) : null}
      <Button
        type="button"
        variant="outline"
        disabled={candidates.length === 0}
        onClick={() => setOpen(true)}
      >
        {t.button}
      </Button>

      <Modal
        open={open}
        title={doneWith ? t.doneTitle : t.dialogTitle}
        onClose={close}
        busy={isPending}
      >
        {doneWith ? (
          <div className="space-y-3">
            <Alert variant="success">{t.doneText(doneWith)}</Alert>
            <form action={logoutAction} className="flex justify-end">
              <Button type="submit">{t.doneAction}</Button>
            </form>
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate className="space-y-3" aria-busy={isPending}>
            {error ? <Alert variant="error">{error}</Alert> : null}
            <FormField id="transfer-user" label={t.user} error={errors.userId?.message}>
              {(control) => (
                <Select {...control} {...register("userId")}>
                  <option value="">{t.userPlaceholder}</option>
                  {candidates.map((user) => (
                    <option key={user.id} value={user.id}>
                      {user.name}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
            <FormField
              id="transfer-password"
              label={t.password}
              hint={t.passwordHint}
              error={errors.password?.message}
            >
              {(control) => (
                <Input
                  {...control}
                  type="password"
                  autoComplete="current-password"
                  {...register("password")}
                />
              )}
            </FormField>
            <div className="space-y-1.5">
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]"
                  aria-invalid={Boolean(errors.confirm)}
                  aria-describedby={errors.confirm ? "transfer-confirm-error" : undefined}
                  {...register("confirm")}
                />
                <span>{t.confirm}</span>
              </label>
              {errors.confirm ? (
                <p id="transfer-confirm-error" className="text-xs text-err">
                  {errors.confirm.message}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={close} disabled={isPending}>
                {t.cancel}
              </Button>
              <Button
                type="submit"
                disabled={isPending}
                className="bg-err! bg-none! text-white shadow-none! hover:bg-err!"
              >
                {isPending ? t.sending : t.submit}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </section>
  );
}
