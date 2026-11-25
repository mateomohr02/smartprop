import { paymentTable } from "@smartprop/shared";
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
import {
  loadCharges,
  loadOverview,
  loadPayments,
  loadPlans,
  loadSubscription,
} from "@/modules/billing/server/loaders";
import { currentTimeMs } from "@/modules/billing/lib/clock";
import { isRejectedReturn } from "@/modules/billing/lib/return-status";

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
 * `/billing/*` de la API estan exentas de `SUBSCRIPTION_BLOCKED`. La zona horaria sale del DTO de la suscripcion (no llama a
 * `/session`, que con el panel bloqueado responderia 403 y volveria aca). Dueño y admin cobran; el agente ve solo el estado.
 */
export default async function SubscriptionPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const search = await searchParams;
  const page = pageOf(search.pagina);
  // D40: orden y filtros del historial de pagos; se validan con el schema compartido antes de pedirlos a la API.
  const tableState = paymentTable.parseSearch(search);
  const tableQs = paymentTable.serialize(tableState);
  const returnQuery = [tableQs, page === 1 ? "" : `pagina=${String(page)}`]
    .filter(Boolean)
    .join("&");
  const returnTo =
    returnQuery === "" ? ROUTES.panelSubscription : `${ROUTES.panelSubscription}?${returnQuery}`;

  const session = await getSessionView();
  if (session === null) redirect(ROUTES.login);
  const { profile } = session;
  const profileStatus = profile.tenant?.status ?? null;

  if (!canManageBilling(profile.role)) return <ReadOnlyStatus status={profileStatus} />;

  const [subscription, payments, plans, charges, overview] = await Promise.all([
    loadSubscription(returnTo),
    loadPayments(
      `?page=${String(page)}&pageSize=${String(PAGE_SIZE)}${tableQs === "" ? "" : `&${tableQs}`}`,
      returnTo,
    ),
    loadPlans(returnTo),
    loadCharges(returnTo),
    loadOverview(returnTo),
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
      tableQs={tableQs}
      plans={plans}
      charges={charges}
      overview={overview}
      nowIso={new Date(currentTimeMs()).toISOString()}
      paymentRejected={isRejectedReturn(search)}
      timeZone={resolveTimezone(subscription.ok ? subscription.data.timezone : undefined)}
    />
  );
}
