"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ASSIGNABLE_ROLES, InviteUserSchema, type InviteUserInput } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { inviteUserAction } from "../actions/user.actions";
import { failureText, MESSAGES, ROLE_HINTS, ROLE_TEXT } from "../messages";

type InviteFormValues = { email: string; name: string; role: InviteUserInput["role"] };

const EMPTY: InviteFormValues = { email: "", name: "", role: "agent" };
const FIELDS = ["email", "name", "role"] as const;

export interface InviteUserDialogProps {
  triggerLabel?: string;
  triggerVariant?: "default" | "outline";
}

/**
 * Invitar usuario (D10): nombre, email y rol admin o agente. El schema es el `InviteUserSchema` de `packages/shared`
 * (el dueño no se invita: es unico y solo se transfiere). Un email que ya existe en otra inmobiliaria no se rechaza
 * aca: el rechazo llega cuando la persona acepta y la invitacion queda "pendiente" (D21.4).
 */
export function InviteUserDialog({
  triggerLabel = MESSAGES.invite,
  triggerVariant = "default",
}: InviteUserDialogProps) {
  const t = MESSAGES.inviteDialog;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError: setFieldError,
    formState: { errors },
  } = useForm<InviteFormValues, unknown, InviteUserInput>({
    resolver: zodResolver(InviteUserSchema),
    defaultValues: EMPTY,
  });
  const role = useWatch({ control, name: "role" });

  function close() {
    setOpen(false);
    setError(null);
    reset(EMPTY);
  }

  const onSubmit = handleSubmit((values) => {
    setError(null);
    startTransition(async () => {
      const result = await inviteUserAction(values);
      if (result.ok) {
        setSent(t.sent(result.data.email));
        close();
        router.refresh();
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
      setError(failureText(result.kind, result.message, result.retryAfterSeconds));
    });
  });

  return (
    <>
      <Button
        type="button"
        variant={triggerVariant}
        onClick={() => {
          setSent(null);
          setOpen(true);
        }}
      >
        {triggerLabel}
      </Button>
      {sent ? (
        <Alert variant="success" className="basis-full">
          {sent}
        </Alert>
      ) : null}

      <Modal open={open} title={t.title} onClose={close} busy={isPending}>
        <form onSubmit={onSubmit} noValidate className="space-y-3" aria-busy={isPending}>
          <p className="text-sm text-muted-foreground">{t.intro}</p>
          {error ? <Alert variant="error">{error}</Alert> : null}
          <FormField id="invite-name" label={t.name} error={errors.name?.message}>
            {(control) => (
              <Input {...control} autoComplete="off" maxLength={120} {...register("name")} />
            )}
          </FormField>
          <FormField id="invite-email" label={t.email} error={errors.email?.message}>
            {(control) => (
              <Input
                {...control}
                type="email"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                {...register("email")}
              />
            )}
          </FormField>
          <FormField
            id="invite-role"
            label={t.role}
            error={errors.role?.message}
            hint={ROLE_HINTS[role]}
          >
            {(control) => (
              <Select {...control} {...register("role")}>
                {ASSIGNABLE_ROLES.map((value) => (
                  <option key={value} value={value}>
                    {ROLE_TEXT[value]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={close} disabled={isPending}>
              {t.cancel}
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? t.sending : t.submit}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
