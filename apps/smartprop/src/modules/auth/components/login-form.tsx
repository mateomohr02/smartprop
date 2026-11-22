"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { LoginSchema, type LoginInput } from "@smartprop/shared/auth";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ROUTES } from "@/config/routes";
import { COMMERCIAL_PATHS } from "@/modules/commercial/content/site";
import { useLockout } from "../hooks/use-lockout";
import type { ActionResult } from "../types/action-result";
import { GoogleButton } from "./google-button";

export type LoginNotice =
  | "unavailable"
  | "session-ended"
  | "two-factor-expired"
  | "password-updated"
  | "account-created"
  | "google";

const NOTICES: Record<LoginNotice, { variant: "error" | "success"; text: string }> = {
  unavailable: {
    variant: "error",
    text: "No pudimos verificar tu sesión. Probá de nuevo en unos minutos.",
  },
  "session-ended": {
    variant: "error",
    text: "Tu sesión terminó. Ingresá de nuevo para continuar.",
  },
  "two-factor-expired": {
    variant: "error",
    text: "La verificación venció. Volvé a ingresar con tu email y contraseña.",
  },
  "password-updated": {
    variant: "success",
    text: "Listo, cambiaste tu contraseña. Ingresá con la nueva.",
  },
  // D28: mensaje unico para cualquier rechazo; no dice si la cuenta existe ni por que no entro.
  google: {
    variant: "error",
    text: "No pudimos iniciar sesión con Google. Probá de nuevo o ingresá con tu email y contraseña.",
  },
  "account-created": {
    variant: "success",
    text: "Tu cuenta quedó activa. Ingresá con tu email y la contraseña que elegiste.",
  },
};

export interface LoginFormProps {
  /** Server action `loginAction`. Si el login sale bien, redirige y no retorna. */
  action: (input: LoginInput, next: string | null) => Promise<ActionResult>;
  /** Ruta ya validada con `sanitizeNext` en el servidor. */
  next: string | null;
  notice?: LoginNotice | null;
  /** D28 · URL de la API que inicia el login con Google. Sin ella (Google apagado) no hay boton. */
  googleHref?: string | null;
}

export function LoginForm({ action, next, notice = null, googleHref = null }: LoginFormProps) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const lockout = useLockout();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(LoginSchema),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = handleSubmit((values) => {
    setError(null);
    startTransition(async () => {
      const result = await action(values, next);
      if (result.ok) return;
      setError(result.message);
      if (result.kind === "locked") lockout.lock(result.retryAfterSeconds ?? 900);
    });
  });

  const shownNotice = notice ? NOTICES[notice] : null;

  return (
    <>
      <form onSubmit={onSubmit} noValidate className="space-y-4" aria-busy={isPending}>
        {shownNotice && !error ? (
          <Alert variant={shownNotice.variant}>{shownNotice.text}</Alert>
        ) : null}
        {error ? <Alert variant={lockout.locked ? "warning" : "error"}>{error}</Alert> : null}

        <FormField id="login-email" label="Email" error={errors.email?.message}>
          {(control) => (
            <Input
              {...control}
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              {...register("email")}
            />
          )}
        </FormField>

        <FormField id="login-password" label="Contraseña" error={errors.password?.message}>
          {(control) => (
            <Input
              {...control}
              type="password"
              autoComplete="current-password"
              {...register("password")}
            />
          )}
        </FormField>

        <Button type="submit" className="w-full" disabled={isPending || lockout.locked}>
          {isPending ? "Ingresando…" : "Ingresar"}
        </Button>

        <p className="text-sm">
          <Link href={ROUTES.forgotPassword} className="text-primary underline underline-offset-2">
            Olvidé mi contraseña
          </Link>
        </p>
      </form>
      {googleHref ? (
        <div className="mt-6 space-y-4">
          <div
            role="separator"
            className="flex items-center gap-3 text-sm text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border"
          >
            o
          </div>
          <GoogleButton href={googleHref} />
          <p className="text-sm text-muted-foreground">
            De Google solo guardamos el identificador de tu cuenta.{" "}
            <Link
              href={COMMERCIAL_PATHS.privacy}
              className="text-primary underline underline-offset-2"
            >
              Política de privacidad
            </Link>
          </p>
        </div>
      ) : null}
    </>
  );
}
