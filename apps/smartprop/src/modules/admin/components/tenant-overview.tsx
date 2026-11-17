import type { AdminTenantDetailDto } from "@smartprop/shared";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ROUTES, adminExportPath, adminOnboardingPath, adminSitePath } from "@/config/routes";
import { formatDate, formatDateTime } from "../lib/datetime";
import { formatPrice } from "../lib/money";
import {
  HEALTH_SIGNAL_LABELS,
  MESSAGES,
  PLAN_LABELS,
  SUBSCRIPTION_STATUS_LABELS,
} from "../messages";
import { DeploymentBadge, EmailDomainBadge, HealthBadge, TenantStatusBadge } from "./badges";

function Card({ title, children, id }: { title: string; children: React.ReactNode; id: string }) {
  return (
    <section
      aria-labelledby={id}
      className="space-y-3 rounded-md border border-border bg-surface p-4"
    >
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right break-words">{children}</dd>
    </div>
  );
}

const NOTICE_TEXT = {
  payment_past_due: MESSAGES.subscription.noticePastDue,
  panel_blocked: MESSAGES.subscription.noticeBlocked,
  site_suspended: MESSAGES.subscription.noticeSuspended,
  subscription_canceled: MESSAGES.subscription.noticeCanceled,
} as const;

/**
 * Cabecera y tarjetas de solo lectura del detalle de una inmobiliaria (B1): estado y acceso, suscripcion, salud,
 * sitio y ultimo despliegue. Todo sale de `AdminTenantDetailDto`, que no trae personas (ni el titular).
 */
export function TenantOverview({ tenant }: { tenant: AdminTenantDetailDto }) {
  const t = MESSAGES;
  const zone = tenant.timezone;
  const { health, subscription, site, lastDeployment, access } = tenant;
  return (
    <div className="space-y-4">
      <header className="space-y-2">
        <p className="text-sm">
          <Link href={ROUTES.adminHome} className="text-primary underline underline-offset-2">
            {t.detail.back}
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold">{tenant.name ?? tenant.slug}</h1>
          <TenantStatusBadge status={tenant.status} />
          <HealthBadge level={health.level} />
        </div>
        <p className="text-sm text-muted-foreground">
          {tenant.slug} · {t.detail.waveLine(tenant.wave, tenant.branch)}
          {tenant.domain ? <> · {tenant.domain}</> : null}
        </p>
        <nav aria-label="Acciones de la inmobiliaria" className="flex flex-wrap gap-4 text-sm">
          <Link
            href={adminSitePath(tenant.id)}
            className="text-primary underline underline-offset-2"
          >
            {t.detail.siteLink}
          </Link>
          <Link
            href={adminOnboardingPath(tenant.id)}
            className="text-primary underline underline-offset-2"
          >
            {t.detail.onboardingLink}
          </Link>
          <Link
            href={adminExportPath(tenant.id)}
            className="text-primary underline underline-offset-2"
          >
            {t.export.link}
          </Link>
        </nav>
      </header>

      {tenant.statusReason === "admin_action" ? (
        <Alert variant="warning">{t.detail.reasonAdmin}</Alert>
      ) : null}
      {tenant.notices.map((notice) => (
        <Alert key={notice.code} variant={notice.severity === "error" ? "error" : "warning"}>
          {NOTICE_TEXT[notice.code]} {t.subscription.until(notice.deadline)}
        </Alert>
      ))}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card id="card-acceso" title={t.detail.accessTitle}>
          <dl className="space-y-2">
            <Row label="Panel">{t.detail.panelAccess[access.panel]}</Row>
            <Row label="Sitio">{t.detail.siteAccess[access.site]}</Row>
            <Row label={t.detail.timezone}>{zone}</Row>
            <Row label={t.detail.createdAt}>{formatDate(tenant.createdAt, zone)}</Row>
          </dl>
        </Card>

        <Card id="card-suscripcion" title={t.subscription.title}>
          {subscription === null ? (
            <p className="text-sm text-muted-foreground">{t.subscription.exempt}</p>
          ) : (
            <dl className="space-y-2">
              <Row label={t.subscription.plan}>{PLAN_LABELS[subscription.planSlug]}</Row>
              <Row label={t.subscription.status}>
                {SUBSCRIPTION_STATUS_LABELS[subscription.status]}
              </Row>
              <Row label={t.subscription.cycle}>
                {t.subscription.cycles[subscription.billingCycle]}
              </Row>
              <Row label={t.subscription.price}>{formatPrice(subscription.price)}</Row>
              <Row label={t.subscription.provider}>
                {t.subscription.providers[subscription.paymentProvider]}
              </Row>
              <Row label={t.subscription.periodEnd}>
                {subscription.currentPeriodEnd ?? t.subscription.noPeriod}
              </Row>
            </dl>
          )}
        </Card>

        <Card id="card-salud" title={t.health.title}>
          {health.signals.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.health.allGood}</p>
          ) : (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {health.signals.map((signal) => (
                <li key={signal}>{HEALTH_SIGNAL_LABELS[signal]}</li>
              ))}
            </ul>
          )}
          <dl className="space-y-2">
            <Row label={t.health.openErrors}>{health.openErrors}</Row>
            <Row label={t.health.failedJobs}>{health.failedJobs}</Row>
          </dl>
          {health.openErrors > 0 || health.failedJobs > 0 ? (
            <Link
              href={`${ROUTES.adminReview}?inmobiliaria=${tenant.id}`}
              className="text-sm text-primary underline underline-offset-2"
            >
              {t.health.reviewErrors}
            </Link>
          ) : null}
        </Card>

        <Card id="card-despliegue" title={t.deployment.title}>
          {lastDeployment === null ? (
            <p className="text-sm text-muted-foreground">{t.deployment.none}</p>
          ) : (
            <dl className="space-y-2">
              <Row label={t.deployment.version}>
                <span className="font-mono text-xs">{lastDeployment.version.slice(0, 7)}</span>
              </Row>
              <Row label={t.deployment.status}>
                <DeploymentBadge status={lastDeployment.status} />
              </Row>
              <Row label={t.deployment.branch}>{lastDeployment.branch}</Row>
              <Row label={t.deployment.finished}>
                {lastDeployment.finishedAt
                  ? formatDateTime(lastDeployment.finishedAt, zone)
                  : t.deployment.running}
              </Row>
            </dl>
          )}
        </Card>

        <Card id="card-sitio" title={t.site.title}>
          <dl className="space-y-2">
            <Row label={t.site.published}>
              {site.publishedVersion ? `v${site.publishedVersion}` : t.site.neverPublished}
            </Row>
            {site.publishedAt ? (
              <Row label={t.site.publishedAt}>{formatDateTime(site.publishedAt, zone)}</Row>
            ) : null}
            <Row label="Cambios">
              {site.hasUnpublishedChanges ? (
                <Badge tone="warn">{t.site.unpublishedChanges}</Badge>
              ) : (
                t.site.noChanges
              )}
            </Row>
          </dl>
        </Card>

        <Card id="card-email" title="Email de la inmobiliaria">
          <dl className="space-y-2">
            <Row label="Dominio de email">
              <EmailDomainBadge status={tenant.emailSender.domainStatus} />
            </Row>
            <Row label="Remitente">{tenant.emailSender.fromAddress ?? t.common.none}</Row>
          </dl>
        </Card>
      </div>
    </div>
  );
}
