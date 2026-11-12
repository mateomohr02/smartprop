"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ROUTES } from "@/config/routes";
import { useLockout } from "../hooks/use-lockout";
import { useUrlToken } from "../hooks/use-url-token";
import { MESSAGES } from "../messages";
import {
  NewPasswordFormSchema,
  type NewPasswordFormValues,
} from "../schemas/new-password-form.schema";
import type { ActionResult } from "../types/action-result";

export type NewPasswordMode = "reset" | "invitation";

const COPY: Record<
  NewPasswordMode,
  {
    submit: string;
    pending: string;
    done: string;
    doneNotice: string;
    missing: string;
    retry: string;
    retryHref: string;
  }
> = {
  reset: {
    submit: "Cambiar contraseña",
    pending: "Guardando…",
    done: "Listo, cambiaste tu contraseña. Por seguridad cerramos tus otras sesiones.",
    doneNotice: "password-updated",
    missing: MESSAGES.invalidLink,
    retry: "Pedir un enlace nuevo",
    retryHref: ROUTES.forgotPassword,
  },
  invitation: {
    submit: "Activar mi cuenta",
    pending: "Activando…",
    done: "Tu cuenta quedó activa.",
    doneNotice: "account-created",
    missing:
      "La invitación no es válida, venció o ya se usó. Pedile a quien te invitó que te envíe otra.",
    retry: "Ir a ingresar",
    retryHref: ROUTES.login,
  },
};

export interface NewPasswordFormProps {
  mode: NewPasswordMode;
  /** `resetPasswordAction` o `acceptInvitationAction`. */
  action: (input: { token: string; password: string }) => Promise<ActionResult>;
}

/**
 * Contraseña nueva con un token de un solo uso que llega por la URL del email. El token se lee una vez,
 * se saca de la URL y queda solo en memoria (ver `useUrlToken`).
 */
export function NewPasswordForm({ mode, action }: NewPasswordFormProps) {
  const copy = COPY[mode];
  const { token, ready } = useUrlToken();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<{
    message: string;
    terminal: boolean;
    conflict: boolean;
  } | null>(null);
  const [done, setDone] = useState(false);
  const lockout = useLockout();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<NewPasswordFormValues>({
    resolver: zodResolver(NewPasswordFormSchema),
    defaultValues: { password: "", confirm: "" },
  });

  if (done) {
    return (
      <div className="space-y-4">
        <Alert variant="success">{copy.done}</Alert>
        <Button asChild className="w-full">
          <Link href={`${ROUTES.login}?aviso=${copy.doneNotice}`}>Ingresar</Link>
        </Button>
      </div>
    );
  }

  if (ready && (token === null || error?.terminal)) {
    return (
      <div className="space-y-4">
        <Alert variant="error">{error?.message ?? copy.missing}</Alert>
        <p className="text-sm">
          <Link href={copy.retryHref} className="text-primary underline underline-offset-2">
            {copy.retry}
          </Link>
        </p>
      </div>
    );
  }

  const onSubmit = handleSubmit((values) => {
    if (token === null) return;
    setError(null);
    startTransition(async () => {
      const result = await action({ token, password: values.password });
      if (result.ok) {
        setDone(true);
        return;
      }
      // Token invalido/vencido/usado: reintentar con el mismo no sirve. Con un 409 la invitacion
      // NO se consume (D21.4): el formulario sigue disponible.
      const terminal = result.kind === "validation" || result.kind === "invalid";
      setError({ message: result.message, terminal, conflict: result.kind === "conflict" });
      if (result.kind === "locked") lockout.lock(result.retryAfterSeconds ?? 900);
    });
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4" aria-busy={isPending || !ready}>
      {error ? <Alert variant={lockout.locked ? "warning" : "error"}>{error.message}</Alert> : null}
      {error?.conflict ? (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <Link href={ROUTES.login} className="text-primary underline underline-offset-2">
            Ingresar
          </Link>
          <Link href={ROUTES.forgotPassword} className="text-primary underline underline-offset-2">
            Olvidé mi contraseña
          </Link>
        </p>
      ) : null}

      <FormField
        id="new-password"
        label="Contraseña nueva"
        hint="Mínimo 10 caracteres."
        error={errors.password?.message}
      >
        {(control) => (
          <Input
            {...control}
            type="password"
            autoComplete="new-password"
            {...register("password")}
          />
        )}
      </FormField>

      <FormField id="confirm-password" label="Repetir contraseña" error={errors.confirm?.message}>
        {(control) => (
          <Input
            {...control}
            type="password"
            autoComplete="new-password"
            {...register("confirm")}
          />
        )}
      </FormField>

      <Button type="submit" className="w-full" disabled={!ready || isPending || lockout.locked}>
        {isPending ? copy.pending : copy.submit}
      </Button>
    </form>
  );
}
