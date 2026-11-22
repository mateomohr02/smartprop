"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ForgotPasswordSchema, type ForgotPasswordInput } from "@smartprop/shared/auth";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ROUTES } from "@/config/routes";
import { useLockout } from "../hooks/use-lockout";
import type { ActionResult } from "../types/action-result";

export interface ForgotPasswordFormProps {
  /** Server action `forgotPasswordAction`: la respuesta es la misma exista o no el email. */
  action: (input: ForgotPasswordInput) => Promise<ActionResult<string>>;
}

export function ForgotPasswordForm({ action }: ForgotPasswordFormProps) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const lockout = useLockout();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ForgotPasswordInput>({
    resolver: zodResolver(ForgotPasswordSchema),
    defaultValues: { email: "" },
  });

  const onSubmit = handleSubmit((values) => {
    setError(null);
    startTransition(async () => {
      const result = await action(values);
      if (result.ok) {
        setSentMessage(result.data);
        return;
      }
      setError(result.message);
      if (result.kind === "locked") lockout.lock(result.retryAfterSeconds ?? 900);
    });
  });

  if (sentMessage) {
    return (
      <div className="space-y-4">
        <Alert variant="success">{sentMessage}</Alert>
        <p className="text-sm">
          <Link href={ROUTES.login} className="text-primary underline underline-offset-2">
            Volver a ingresar
          </Link>
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4" aria-busy={isPending}>
      {error ? <Alert variant={lockout.locked ? "warning" : "error"}>{error}</Alert> : null}

      <FormField
        id="forgot-email"
        label="Email"
        hint="Te enviamos las instrucciones a este email."
        error={errors.email?.message}
      >
        {(control) => (
          <Input
            {...control}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            {...register("email")}
          />
        )}
      </FormField>

      <Button type="submit" className="w-full" disabled={isPending || lockout.locked}>
        {isPending ? "Enviando…" : "Enviar instrucciones"}
      </Button>

      <p className="text-sm">
        <Link href={ROUTES.login} className="text-primary underline underline-offset-2">
          Volver a ingresar
        </Link>
      </p>
    </form>
  );
}
