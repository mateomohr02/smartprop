import type { Metadata } from "next";
import { forgotPasswordAction } from "@/modules/auth/actions/password.actions";
import { ForgotPasswordForm } from "@/modules/auth/components/forgot-password-form";

export const metadata: Metadata = { title: "Recuperar contraseña" };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="mb-2 text-2xl font-semibold leading-tight">Recuperar contraseña</h1>
      <p className="mb-4 text-sm text-muted-foreground">
        Ingresá tu email y te enviamos las instrucciones para elegir una contraseña nueva.
      </p>
      <ForgotPasswordForm action={forgotPasswordAction} />
    </>
  );
}
