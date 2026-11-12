import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ROUTES } from "@/config/routes";
import { COOKIE } from "@/lib/auth/cookies";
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
  // se vuelve al primer paso con un mensaje claro.
  const jar = await cookies();
  if (!jar.get(COOKIE.challenge)?.value) redirect(`${ROUTES.login}?aviso=two-factor-expired`);

  const { next } = await searchParams;
  return (
    <>
      <h1 className="mb-2 text-xl font-semibold">Verificación en dos pasos</h1>
      <p className="mb-4 text-sm text-muted-foreground">
        Ingresá el código de tu app autenticadora para terminar de ingresar.
      </p>
      <TwoFactorForm
        action={verifyTwoFactorAction}
        next={sanitizeNext(typeof next === "string" ? next : undefined, "admin")}
      />
    </>
  );
}
