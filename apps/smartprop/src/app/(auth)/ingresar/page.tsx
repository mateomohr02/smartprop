import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getEnv } from "@/config/env";
import { googleLoginEnabled } from "@/lib/api/server/auth-api";
import { authCallContext } from "@/lib/api/server/context";
import { getSessionView } from "@/lib/auth/session";
import { sanitizeNext } from "@/lib/auth/safe-next";
import { signedInLanding } from "@/lib/auth/guard";
import { loginAction } from "@/modules/auth/actions/login.action";
import { LoginForm, type LoginNotice } from "@/modules/auth/components/login-form";

export const metadata: Metadata = { title: "Ingresar" };

function noticeFrom(aviso: string | undefined, error: string | undefined): LoginNotice | null {
  if (error === "unavailable") return "unavailable";
  if (error === "session") return "session-ended";
  if (error === "google") return "google";
  if (aviso === "two-factor-expired") return aviso;
  if (aviso === "password-updated" || aviso === "account-created") return aviso;
  return null;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const pick = (key: string): string | undefined => {
    const value = params[key];
    return typeof value === "string" ? value : undefined;
  };

  // Quien ya tiene sesion vigente no necesita el formulario (los claims solo enrutan; la API decide).
  // Se usa la MISMA decision que el guard: si el guard no dejaria entrar a su area (p. ej. superadmin sin
  // `mfa`), no se lo manda alla, o rebotarian login <-> admin. Con `error` (sesion terminada, API caida)
  // tampoco se rebota: el servidor ya dijo que esa sesion no sirve.
  const session = await getSessionView({ onlyUnexpired: true });
  if (session && pick("error") === undefined) {
    const landing = signedInLanding(session.claims);
    if (landing !== null) redirect(landing);
  }

  // D28: el boton solo existe si la API confirma que Google esta habilitado (sin secretos: un booleano).
  const googleHref = (await googleLoginEnabled(await authCallContext()))
    ? `${getEnv().NEXT_PUBLIC_API_URL.replace(/\/+$/, "")}/auth/google/start`
    : null;

  return (
    <>
      <h1 className="mb-4 font-display text-[1.75rem] font-extrabold leading-tight tracking-[-0.015em] text-brand-950">
        Ingresar a SmartProp
      </h1>
      <LoginForm
        action={loginAction}
        next={sanitizeNext(pick("next"))}
        notice={noticeFrom(pick("aviso"), pick("error"))}
        googleHref={googleHref}
      />
    </>
  );
}
