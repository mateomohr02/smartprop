import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ROUTES, adminErrorPath } from "@/config/routes";
import { ErrorActions } from "@/modules/admin/components/error-actions";
import { LoadError } from "@/modules/admin/components/load-error";
import { ADMIN_TIMEZONE, formatDateTime } from "@/modules/admin/lib/datetime";
import { isUuid } from "@/modules/admin/lib/list-query";
import { ERROR_SOURCE_LABELS, ERROR_STATUS_LABELS, MESSAGES } from "@/modules/admin/messages";
import { loadError } from "@/modules/admin/server/loaders";

export const metadata: Metadata = {
  title: "Detalle del error · Backoffice",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 text-sm sm:grid-cols-[12rem_1fr]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/**
 * B3 · Detalle de un error agrupado (D17): tipo, mensaje, ruta, version desplegada, cuantas veces y el stack. El
 * mensaje y el stack ya vienen redactados por la API (sin datos personales ni claves): aca se muestran tal cual, como
 * texto (nunca como HTML). Resolver o reabrir exige una nota auditada.
 */
export default async function AdminErrorPage({ params }: { params: Promise<{ id: string }> }) {
  const t = MESSAGES.review.errorDetail;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const returnTo = adminErrorPath(id);
  const result = await loadError(id, returnTo);

  if (!result.ok) {
    if (result.statusCode === 404) {
      return (
        <section className="max-w-xl space-y-3">
          <h1 className="text-2xl font-semibold">{t.notFoundTitle}</h1>
          <p className="text-muted-foreground">{t.notFoundText}</p>
          <Link href={ROUTES.adminReview} className="text-primary underline underline-offset-2">
            {t.back}
          </Link>
        </section>
      );
    }
    return <LoadError title={t.errorTitle} retryHref={returnTo} />;
  }

  const error = result.data;
  const zone = ADMIN_TIMEZONE;
  return (
    <div className="space-y-4">
      <header className="space-y-2">
        <p className="text-sm">
          <Link href={ROUTES.adminReview} className="text-primary underline underline-offset-2">
            {t.back}
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold break-words">{t.title}</h1>
          <Badge tone={error.status === "open" ? "warn" : "ok"}>
            {ERROR_STATUS_LABELS[error.status]}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ErrorActions
            errorId={error.id}
            status={error.status}
            label={error.errorType}
            size="default"
            showNotice
          />
        </div>
      </header>

      <Alert variant="info">{t.redactedNote}</Alert>

      <dl className="space-y-2 rounded-md border border-border bg-surface p-4">
        <Row label={t.type}>{error.errorType}</Row>
        <Row label={t.message}>{error.message}</Row>
        <Row label={ERROR_SOURCE_LABELS[error.source]}>
          {error.method ? `${error.method} ` : ""}
          {error.route ?? MESSAGES.common.none}
        </Row>
        <Row label={t.tenant}>{error.tenant?.slug ?? MESSAGES.review.errors.noTenant}</Row>
        <Row label={t.count}>{error.countKnown ? error.count : MESSAGES.review.errors.noCount}</Row>
        <Row label={t.first}>{formatDateTime(error.firstSeenAt, zone)}</Row>
        <Row label={t.last}>{formatDateTime(error.lastSeenAt, zone)}</Row>
        <Row label={t.release}>{error.release ?? MESSAGES.common.none}</Row>
        <Row label={t.browser}>{error.browser ?? MESSAGES.common.none}</Row>
        <Row label={t.fingerprint}>
          <span className="font-mono text-xs">{error.fingerprint}</span>
        </Row>
        {error.lastStatusChange ? (
          <Row label={t.lastChange}>
            {ERROR_STATUS_LABELS[error.lastStatusChange.to]} ·{" "}
            {formatDateTime(error.lastStatusChange.at, zone)}
            {error.lastStatusChange.note ? <> · {error.lastStatusChange.note}</> : null}
          </Row>
        ) : null}
      </dl>

      <section aria-labelledby="stack-title" className="space-y-2">
        <h2 id="stack-title" className="text-base font-semibold">
          {t.stack}
        </h2>
        {error.stack ? (
          <pre
            tabIndex={0}
            aria-labelledby="stack-title"
            className="max-h-96 overflow-auto rounded-md border border-border bg-muted p-3 text-xs"
          >
            <code>{error.stack}</code>
          </pre>
        ) : (
          <p className="text-sm text-muted-foreground">{t.noStack}</p>
        )}
      </section>
    </div>
  );
}
