import { isPanelBlocked } from "@smartprop/shared";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ROUTES } from "@/config/routes";
import { COOKIE } from "@/lib/auth/cookies";
import { getSessionView } from "@/lib/auth/session";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import {
  canManageBilling,
  ReadOnlyStatus,
  SubscriptionScreen,
} from "@/modules/billing/components/subscription-screen";
import { loadPayments, loadPlans, loadSubscription } from "@/modules/billing/server/loaders";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Suscripción",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const PAGE_SIZE = 10;
type SearchParams = Record<string, string | string[] | undefined>;

function pageOf(raw: string | string[] | undefined): number {
  const one = Array.isArray(raw) ? raw[0] : raw;
  const page = Number(one);
  return Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1;
}

/**
 * P8 · Suscripcion (UC-12): plan y estado, proximo cobro, historial de pagos, planes y cambio de plan con Mercado Pago.
 * Es la UNICA pantalla del panel disponible con el panel bloqueado por falta de pago (D11, L12 H2): las rutas
 * `/billing/*` de la API estan exentas de `SUBSCRIPTION_BLOCKED`. Por eso NO llama a `/session` si el estado ya es
 * bloqueante (esa si responderia 403 y volveria aca). Dueño y admin cobran; el agente ve solo el estado.
 */
export default async function SubscriptionPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const page = pageOf((await searchParams).pagina);
  const returnTo =
    page === 1 ? ROUTES.panelSubscription : `${ROUTES.panelSubscription}?pagina=${String(page)}`;

  const session = await getSessionView();
  if (session === null) redirect(ROUTES.login);
  const { profile } = session;
  const profileStatus = profile.tenant?.status ?? null;

  if (!canManageBilling(profile.role)) return <ReadOnlyStatus status={profileStatus} />;

  const locked = profileStatus !== null && isPanelBlocked(profileStatus);
  const [subscription, payments, plans, panelSession] = await Promise.all([
    loadSubscription(returnTo),
    loadPayments(`?page=${String(page)}&pageSize=${String(PAGE_SIZE)}`, returnTo),
    loadPlans(returnTo),
    locked ? Promise.resolve(null) : loadPanelSession(returnTo),
  ]);

  // La cookie de pantalla (`sp_profile`) se fija al renovar la sesion: si el estado real cambio (se pago, o vencio), se
  // renueva una vez para que el menu y los avisos lo reflejen. La marca `sp_renewed` corta cualquier bucle.
  if (
    subscription.ok &&
    profileStatus !== null &&
    subscription.data.tenantStatus !== profileStatus &&
    !(await cookies()).has(COOKIE.renewed)
  ) {
    redirect(`${ROUTES.renewSession}?next=${encodeURIComponent(ROUTES.panelSubscription)}`);
  }

  return (
    <SubscriptionScreen
      role={profile.role}
      profileStatus={profileStatus}
      subscription={subscription}
      payments={payments}
      plans={plans}
      timeZone={resolveTimezone(sessionTimezone(panelSession))}
    />
  );
}
