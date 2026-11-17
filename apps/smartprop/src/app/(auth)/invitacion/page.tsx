import type { Metadata } from "next";
import { acceptInvitationAction } from "@/modules/auth/actions/password.actions";
import { NewPasswordForm } from "@/modules/auth/components/new-password-form";

// Igual que /restablecer: token en la URL, sin Referer y limpiado por el cliente.
export const metadata: Metadata = { title: "Aceptar invitación", referrer: "no-referrer" };

export default function AcceptInvitationPage() {
  return (
    <>
      <h1 className="mb-2 text-2xl font-semibold leading-tight">Te invitaron a SmartProp</h1>
      <p className="mb-4 text-sm text-muted-foreground">
        Elegí una contraseña para activar tu cuenta. Tu nombre y tu rol los definió quien te invitó.
      </p>
      <NewPasswordForm mode="invitation" action={acceptInvitationAction} />
    </>
  );
}
