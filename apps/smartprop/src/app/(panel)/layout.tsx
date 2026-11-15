import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ROUTES } from "@/config/routes";
import { getSessionView } from "@/lib/auth/session";
import { resolveNotices } from "@/modules/billing/lib/notices";
import { loadSubscription } from "@/modules/billing/server/loaders";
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

  // Con un cobro vencido el aviso lleva la fecha limite real (`buildBillingNotices`): la leen solo el dueño y el admin
  // (`/billing/*` esta exento del bloqueo). Si no se puede leer, el shell usa el aviso por estado, sin fecha.
  const { role, tenant } = session.profile;
  let billingNotices = null;
  if (tenant && tenant.status !== "active" && tenant.status !== "provisioning") {
    if (role === "owner" || role === "admin") {
      const subscription = await loadSubscription(ROUTES.panelHome);
      if (subscription.ok)
        billingNotices = resolveNotices(subscription.data.notices, tenant.status);
    }
  }

  return (
    <AppShell area="panel" profile={session.profile} billingNotices={billingNotices}>
      {children}
    </AppShell>
  );
}
