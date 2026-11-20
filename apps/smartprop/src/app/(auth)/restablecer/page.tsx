import type { Metadata } from "next";
import { resetPasswordAction } from "@/modules/auth/actions/password.actions";
import { NewPasswordForm } from "@/modules/auth/components/new-password-form";

// La URL lleva un token de un solo uso: no se manda Referer (tambien lo fija next.config) y la pagina no
// lee `searchParams` en el servidor; el token lo lee y lo limpia el cliente (`useUrlToken`).
export const metadata: Metadata = { title: "Elegir contraseña nueva", referrer: "no-referrer" };

export default function ResetPasswordPage() {
  return (
    <>
      <h1 className="mb-2 font-display text-[1.75rem] font-extrabold leading-tight tracking-[-0.025em] text-brand-950">
        Elegir contraseña nueva
      </h1>
      <p className="mb-4 text-sm text-muted-foreground">
        Elegí una contraseña de al menos 10 caracteres. El enlace del email se puede usar una sola
        vez.
      </p>
      <NewPasswordForm mode="reset" action={resetPasswordAction} />
    </>
  );
}
