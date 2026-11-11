import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ROUTES } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import { AppShell } from "@/modules/shell/components/app-shell";

export const metadata: Metadata = {
  title: "Panel",
  robots: { index: false, follow: false },
};

// Siempre dinamico: depende de las cookies de sesion.
export const dynamic = "force-dynamic";

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const session = await getSessionView();
  // El proxy ya filtro por rol; esto solo evita renderizar el shell si algo llego hasta aca sin sesion.
  if (session === null) redirect(ROUTES.login);
  if (session.profile.role === "superadmin") redirect(ROUTES.adminHome);

  return (
    <AppShell area="panel" profile={session.profile}>
      {children}
    </AppShell>
  );
}
