import type {
  BillingOverviewDto,
  BillingSubscriptionDto,
  ChargeListDto,
  PaymentListDto,
  PlanDto,
  TenantStatus,
  UserRole,
} from "@smartprop/shared";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { StateCard } from "@/components/ui/state-card";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { buttonVariants } from "@/components/ui/button";
import { COMMERCIAL_PATHS } from "@/modules/commercial/content/site";
import { ROUTES } from "@/config/routes";
import { cn } from "@/lib/utils";
import { checkoutAction } from "../actions/checkout.action";
import { setupFromCharges, setupSatisfied } from "../lib/charges";
import { hasCyclePrices } from "../lib/cycles";
import { resolveNotices } from "../lib/notices";
import { MESSAGES, TENANT_STATUS_LABELS } from "../messages";
import type { BillingLoaded } from "../server/loaders";
import { ComingSoonPlans } from "./coming-soon-plans";
import { NoticeAlerts } from "./notice-alerts";
import { PayNowButton } from "./pay-now-button";
import { PaymentsSection } from "./payments-table";
import { PendingChanges } from "./pending-changes";
import { PlanChooser } from "./plan-chooser";
import { SetupStatus } from "./setup-status";
import { SubscriptionSummary } from "./subscription-summary";

export interface SubscriptionScreenProps {
  role: UserRole;
  /** Estado de la inmobiliaria segun la cookie de pantalla (solo se usa si la API no lo informa). */
  profileStatus: TenantStatus | null;
  subscription: BillingLoaded<BillingSubscriptionDto>;
  payments: BillingLoaded<PaymentListDto>;
  plans: BillingLoaded<PlanDto[]>;
  /** Cobros propios (`GET /billing/charges`): de ahi sale el estado de la configuracion mientras no hay suscripcion. */
  charges?: BillingLoaded<ChargeListDto>;
  /** D45: `GET /billing/overview`. Si es `complimentary`, P8 muestra «Sin cargo»; si falla o no esta, todo sigue igual. */
  overview?: BillingLoaded<BillingOverviewDto>;
  timeZone: string;
  /** Reloj de la pantalla (instante UTC): decide que links siguen vigentes. Lo pone el servidor; en pruebas se fija. */
  nowIso: string;
  /** La persona vuelve de Mercado Pago con un pago rechazado (`isRejectedReturn`): solo avisa, no cambia estados. */
  paymentRejected?: boolean;
  /** D40: orden y filtros del historial de pagos (query canonica de la tabla). */
  tableQs?: string;
}

/** Roles que cobran y cambian de plan (D10). La API decide igual en cada llamada. */
export function canManageBilling(role: UserRole): boolean {
  return role === "owner" || role === "admin";
}

function titleFor(status: TenantStatus): string {
  switch (status) {
    case "blocked":
      return MESSAGES.blockedTitle;
    case "site_suspended":
      return MESSAGES.suspendedTitle;
    case "canceled":
      return MESSAGES.canceledTitle;
    default:
      return MESSAGES.title;
  }
}

function ContactLink() {
  return (
    <Link
      href={COMMERCIAL_PATHS.contact}
      className="font-medium text-primary underline underline-offset-2"
    >
      {MESSAGES.contact}
    </Link>
  );
}

/** Lo que ve quien no cobra (agente) o no puede leer la suscripcion: solo el estado, sin montos ni acciones. */
export function ReadOnlyStatus({ status }: { status: TenantStatus | null }) {
  const t = MESSAGES.readOnly;
  const notices = status === null ? [] : resolveNotices(null, status);
  return (
    <section aria-labelledby="titulo-suscripcion" className="max-w-2xl space-y-4">
      <h1 id="titulo-suscripcion" className="text-2xl font-bold md:text-3xl">
        {t.title}
      </h1>
      <p className="text-muted-foreground">{t.text}</p>
      {status ? (
        <p className="text-sm">
          <span className="text-muted-foreground">{t.status}: </span>
          <strong>{TENANT_STATUS_LABELS[status] ?? status}</strong>
        </p>
      ) : null}
      <NoticeAlerts notices={notices} />
    </section>
  );
}

/** D45: inmobiliaria bonificada. Solo informa: sin contratar, cambiar de plan ni periodo, ni link de configuracion. */
export function ComplimentaryStatus({ plan }: { plan: BillingOverviewDto["plan"] }) {
  const t = MESSAGES.complimentary;
  return (
    <section aria-labelledby="titulo-suscripcion" className="max-w-2xl space-y-4">
      <h1 id="titulo-suscripcion" className="text-2xl font-bold md:text-3xl">
        {MESSAGES.title}
      </h1>
      <div data-state="complimentary">
        <StateCard icon={<NavIcon name="card" className="size-7" />} title={t.title}>
          <p className="font-medium text-foreground">
            {plan === null ? t.planUnnamed : t.planWithName(plan.name)}
          </p>
          <p>{t.text}</p>
          <p>
            {t.contactHint} <ContactLink />.
          </p>
        </StateCard>
      </div>
    </section>
  );
}

/**
 * P8 · Suscripcion. Estados: sin suscripcion confirmada (vacio), plan al dia, pago vencido (gracia), panel bloqueado,
 * sitio suspendido, dada de baja, error y solo lectura para el agente. Los montos son enteros en la unidad minima
 * formateados sin `float`; no hay datos de tarjeta (el pago se hace en Mercado Pago). Cada seccion falla sola.
 */
export function SubscriptionScreen({
  role,
  profileStatus,
  subscription,
  payments,
  plans,
  charges,
  overview,
  timeZone,
  nowIso,
  paymentRejected = false,
  tableQs = "",
}: SubscriptionScreenProps) {
  if (!canManageBilling(role)) return <ReadOnlyStatus status={profileStatus} />;
  if (!subscription.ok && subscription.reason === "forbidden") {
    return <ReadOnlyStatus status={profileStatus} />;
  }
  // `overview` y `subscription` se leen en transacciones distintas: «Sin cargo» solo si ademas la suscripcion sigue sin
  // confirmarse (404). Si el webhook la confirmo entre las dos lecturas, se cae al flujo normal.
  if (!subscription.ok && overview?.ok === true && overview.data.complimentary) {
    return <ComplimentaryStatus plan={overview.data.plan} />;
  }

  if (!subscription.ok && subscription.reason === "error") {
    return (
      <section aria-labelledby="titulo-suscripcion" className="max-w-2xl space-y-4">
        <h1 id="titulo-suscripcion" className="text-2xl font-bold md:text-3xl">
          {MESSAGES.title}
        </h1>
        <StateCard
          role="alert"
          tone="error"
          icon={<NavIcon name="alert" className="size-7" />}
          title={MESSAGES.errorTitle}
          action={
            <Link href={ROUTES.panelSubscription} className={cn(buttonVariants())}>
              {MESSAGES.retry}
            </Link>
          }
        >
          {MESSAGES.errorText}
        </StateCard>
      </section>
    );
  }

  const catalog = plans.ok ? plans.data : null;
  const sellable = catalog?.filter((plan) => plan.isSellable) ?? [];
  const comingSoon = catalog?.filter((plan) => !plan.isSellable) ?? [];

  if (!subscription.ok) {
    // 404: todavia no hay una suscripcion confirmada. El alta exige la configuracion pagada o bonificada (D43.3).
    const setup = charges?.ok === true ? setupFromCharges(charges.data.items) : null;
    const notices = profileStatus === null ? [] : resolveNotices(null, profileStatus);
    return (
      <section aria-labelledby="titulo-suscripcion" className="space-y-6">
        <h1 id="titulo-suscripcion" className="text-2xl font-bold md:text-3xl">
          {MESSAGES.title}
        </h1>
        <NoticeAlerts notices={notices} />
        <div data-state="empty">
          <StateCard icon={<NavIcon name="card" className="size-7" />} title={MESSAGES.empty.title}>
            {MESSAGES.empty.text}
          </StateCard>
        </div>
        {paymentRejected && setup?.status === "pending" ? (
          <Alert variant="error">{MESSAGES.returnRejected}</Alert>
        ) : null}
        {setup ? (
          <SetupStatus setup={setup} timeZone={timeZone} nowIso={nowIso} />
        ) : (
          <Alert variant="error">{MESSAGES.setup.loadError}</Alert>
        )}
        {plans.ok ? (
          <PlanChooser
            plans={sellable}
            hasSubscription={false}
            action={checkoutAction}
            locked={setupSatisfied(setup) ? null : "setup"}
            timeZone={timeZone}
          />
        ) : (
          <Alert variant="error">{MESSAGES.plans.plansError}</Alert>
        )}
        <ComingSoonPlans plans={comingSoon} />
      </section>
    );
  }

  const sub = subscription.data;
  const status = sub.tenantStatus;
  const canceled = status === "canceled" || status === "purged";
  const overdue = status === "past_due" || status === "blocked" || status === "site_suspended";
  // D24.6: con la suscripcion vencida se puede contratar CUALQUIER plan vendible (el actual incluido); al dia, no el actual.
  // Con precios por periodo (D43.4) el plan actual se ofrece tambien al dia: sirve para cambiar de periodo.
  const cycleChanges = plans.ok && hasCyclePrices(sellable);
  const choosable = plans.ok
    ? sellable.filter((plan) => overdue || cycleChanges || plan.slug !== sub.plan.slug)
    : overdue
      ? [sub.plan, ...sub.availablePlans].filter((plan) => plan.isSellable)
      : sub.availablePlans;
  const panelLocked = sub.access.panel !== "full";
  // Un cambio por vez (D43.5): con un prorrateo o un cambio programado pendiente no se pide otro (al dia).
  const hasScheduledChange = Boolean(sub.pendingPlanSlug ?? sub.pendingBillingCycle);
  const pendingCharges = sub.pendingCharges ?? [];
  const hasPendingCharge = pendingCharges.some((charge) => charge.status === "pending");
  const hasPendingChange =
    hasScheduledChange ||
    pendingCharges.some((charge) => charge.kind === "proration" && charge.status === "pending");

  return (
    <section aria-labelledby="titulo-suscripcion" className="space-y-6">
      <h1 id="titulo-suscripcion" className="text-2xl font-bold md:text-3xl">
        {titleFor(status)}
      </h1>
      <NoticeAlerts notices={resolveNotices(sub.notices, status)} />

      {overdue ? (
        <div className="max-w-2xl space-y-2">
          <PayNowButton
            planSlug={sub.plan.slug}
            billingCycle={sub.billingCycle}
            action={checkoutAction}
            timeZone={timeZone}
          />
          <p className="text-sm text-muted-foreground">
            {panelLocked ? `${MESSAGES.overdue.onlyAction} ` : ""}
            {MESSAGES.overdue.changeHint} {MESSAGES.contactHint} <ContactLink />
          </p>
        </div>
      ) : null}
      {canceled ? (
        <p className="max-w-2xl text-sm">
          {MESSAGES.canceled.text} <ContactLink />
        </p>
      ) : null}

      <SubscriptionSummary subscription={sub} catalog={catalog} />

      {paymentRejected && (sub.setup?.status === "pending" || hasPendingCharge) ? (
        <Alert variant="error">{MESSAGES.returnRejected}</Alert>
      ) : null}
      {sub.setup ? <SetupStatus setup={sub.setup} timeZone={timeZone} nowIso={nowIso} /> : null}

      <PendingChanges
        charges={pendingCharges}
        hasScheduledChange={hasScheduledChange}
        timeZone={timeZone}
        nowIso={nowIso}
      />

      {canceled ? null : (
        <PlanChooser
          plans={choosable}
          hasSubscription
          overdue={overdue}
          current={{
            slug: sub.plan.slug,
            name: sub.plan.name,
            periodEnd: sub.currentPeriodEnd,
            billingCycle: sub.billingCycle,
          }}
          locked={!overdue && hasPendingChange ? "pending" : null}
          action={checkoutAction}
          timeZone={timeZone}
        />
      )}

      <PaymentsSection
        payments={payments.ok ? payments.data : null}
        timeZone={timeZone}
        tableQs={tableQs}
      />
      <ComingSoonPlans plans={comingSoon} />
    </section>
  );
}
