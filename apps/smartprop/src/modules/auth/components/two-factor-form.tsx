"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { TotpVerifySchema, type TotpVerifyInput } from "@smartprop/shared/auth";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ROUTES } from "@/config/routes";
import { MESSAGES } from "../messages";
import { useLockout } from "../hooks/use-lockout";
import type { ActionResult } from "../types/action-result";

export interface TwoFactorFormProps {
  /** Server action `verifyTwoFactorAction`. Si el codigo es correcto, redirige y no retorna. */
  action: (input: TotpVerifyInput, next: string | null) => Promise<ActionResult>;
  next: string | null;
  /** Segundos que quedan de un bloqueo temporal vigente (429) al cargar la pantalla. */
  initialLockedSeconds?: number;
}

interface Failure {
  message: string;
  expired: boolean;
  /** Bloqueo temporal (429): la API ya descarto el desafio, asi que no hay nada que reintentar aca. */
  locked: boolean;
}

export function TwoFactorForm({ action, next, initialLockedSeconds = 0 }: TwoFactorFormProps) {
  const [isPending, startTransition] = useTransition();
  const [failure, setFailure] = useState<Failure | null>(() =>
    initialLockedSeconds > 0
      ? { message: MESSAGES.locked(initialLockedSeconds), expired: false, locked: true }
      : null,
  );
  const lockout = useLockout(initialLockedSeconds);
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<TotpVerifyInput>({
    resolver: zodResolver(TotpVerifySchema),
    defaultValues: { code: "" },
  });

  const onSubmit = handleSubmit((values) => {
    setFailure(null);
    startTransition(async () => {
      const result = await action(values, next);
      if (result.ok) return;
      setFailure({
        message: result.message,
        expired: result.kind === "expired",
        locked: result.kind === "locked",
      });
      if (result.kind === "locked") lockout.lock(result.retryAfterSeconds ?? 300);
      // Un codigo se usa una sola vez: se limpia el campo para el reintento.
      setValue("code", "");
    });
  });

  const codeField = register("code", {
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      event.target.value = event.target.value.replace(/\D/g, "").slice(0, 6);
    },
  });

  // Terminada la espera, el desafio ya no existe: hay que volver a ingresar la contrasena.
  const lockEnded = failure?.locked === true && !lockout.locked;

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4" aria-busy={isPending}>
      {failure ? (
        <Alert variant={lockout.locked ? "warning" : "error"}>
          {lockEnded ? MESSAGES.lockEnded : failure.message}
          {failure.expired || lockEnded ? (
            <>
              {" "}
              <Link href={ROUTES.login} className="underline underline-offset-2">
                Volver a ingresar
              </Link>
            </>
          ) : null}
        </Alert>
      ) : null}

      <FormField
        id="two-factor-code"
        label="Código de verificación"
        hint="Los 6 dígitos de tu app autenticadora."
        error={errors.code?.message}
      >
        {(control) => (
          <Input
            {...control}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="000000"
            autoFocus
            {...codeField}
          />
        )}
      </FormField>

      <Button type="submit" className="w-full" disabled={isPending || failure?.locked === true}>
        {isPending ? "Verificando…" : "Verificar"}
      </Button>

      <p className="text-sm">
        <Link href={ROUTES.login} className="text-primary underline underline-offset-2">
          Volver a ingresar
        </Link>
      </p>
    </form>
  );
}
