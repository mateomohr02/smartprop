import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ROUTES } from "@/config/routes";
import { COOKIE, currentLockSeconds } from "@/lib/auth/cookies";
import { sanitizeNext } from "@/lib/auth/safe-next";
import { verifyTwoFactorAction } from "@/modules/auth/actions/two-factor.action";
import { TwoFactorForm } from "@/modules/auth/components/two-factor-form";

export const metadata: Metadata = { title: "Verificación en dos pasos" };

export default async function TwoFactorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Sin desafio pendiente (vencio, o la API lo borro tras agotar los intentos) no hay nada que verificar:
  // se vuelve al primer paso con un mensaje claro. Con un bloqueo temporal vigente (429) se queda aca:
  // el aviso de espera (L12 B1) se muestra aunque la API haya borrado el desafio.
  const jar = await cookies();
  const lockedSeconds = currentLockSeconds(jar.get(COOKIE.lock)?.value);
  if (!jar.get(COOKIE.challenge)?.value && lockedSeconds === 0) {
    redirect(`${ROUTES.login}?aviso=two-factor-expired`);
  }

  const { next } = await searchParams;
  return (
    <>
      <h1 className="mb-2 font-display text-[1.75rem] font-extrabold leading-tight tracking-[-0.015em] text-brand-950">
        Verificación en dos pasos
      </h1>
      <p className="mb-4 text-sm text-muted-foreground">
        Ingresá el código de tu app autenticadora para terminar de ingresar.
      </p>
      <TwoFactorForm
        action={verifyTwoFactorAction}
        initialLockedSeconds={lockedSeconds}
        next={sanitizeNext(typeof next === "string" ? next : undefined, "admin")}
      />
    </>
  );
}
