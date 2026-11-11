import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ROUTES } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import { AppShell } from "@/modules/shell/components/app-shell";

export const metadata: Metadata = {
  title: "Backoffice",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getSessionView();
  if (session === null) redirect(ROUTES.login);
  // Solo el superadmin con 2FA completo (el access token del superadmin ya lo garantiza: `mfa`).
  if (session.claims.role !== "superadmin" || !session.claims.mfa) redirect(ROUTES.panelHome);

  return (
    <AppShell area="admin" profile={session.profile}>
      {children}
    </AppShell>
  );
}
