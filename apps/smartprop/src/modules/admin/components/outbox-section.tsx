import { OUTBOX_JOB_TYPES, type OutboxFailedListDto } from "@smartprop/shared";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { ROUTES } from "@/config/routes";
import { ADMIN_TIMEZONE, formatDateTime } from "../lib/datetime";
import { reviewHref, type ReviewFilters } from "../lib/list-query";
import { MESSAGES, OUTBOX_TYPE_LABELS } from "../messages";
import { EmptyState } from "./load-error";
import { Pager } from "./pager";
import { RetryJobButton } from "./retry-job-button";

const t = MESSAGES.review.outbox;

/** Filtro de envios fallidos (formulario GET que conserva el estado de las otras secciones). */
export function OutboxFilters({ filters }: { filters: ReviewFilters }) {
  return (
    <form
      method="get"
      role="search"
      aria-label={t.title}
      className="flex flex-wrap items-end gap-3"
    >
      {filters.locationsPage > 1 ? (
        <input type="hidden" name="ub_pagina" value={filters.locationsPage} />
      ) : null}
      {filters.errorQ ? <input type="hidden" name="q" value={filters.errorQ} /> : null}
      {filters.errorStatus !== "open" ? (
        <input type="hidden" name="estado" value={filters.errorStatus} />
      ) : null}
      {filters.errorSource ? <input type="hidden" name="app" value={filters.errorSource} /> : null}
      {filters.errorTenant ? (
        <input type="hidden" name="inmobiliaria" value={filters.errorTenant} />
      ) : null}
      {filters.errorFrom ? <input type="hidden" name="desde" value={filters.errorFrom} /> : null}
      {filters.errorTo ? <input type="hidden" name="hasta" value={filters.errorTo} /> : null}
      {filters.errorsPage > 1 ? (
        <input type="hidden" name="pagina" value={filters.errorsPage} />
      ) : null}
      <div>
        <label htmlFor="o-tipo" className="mb-1 block text-xs font-medium">
          {t.typeLabel}
        </label>
        <Select id="o-tipo" name="env_tipo" defaultValue={filters.outboxType}>
          <option value="">{t.allTypes}</option>
          {OUTBOX_JOB_TYPES.map((type) => (
            <option key={type} value={type}>
              {OUTBOX_TYPE_LABELS[type]}
            </option>
          ))}
        </Select>
      </div>
      <Button type="submit">{MESSAGES.common.filter}</Button>
      {filters.outboxType ? (
        <Button asChild variant="ghost">
          <Link
            href={`${ROUTES.adminReview}${reviewHref({ ...filters, outboxType: "", outboxPage: 1 })}`}
          >
            {MESSAGES.common.clearFilters}
          </Link>
        </Button>
      ) : null}
    </form>
  );
}

/**
 * Envios fallidos del outbox (D15, L08): trabajos que agotaron sus reintentos. Solo ids, tipo, intentos y el ultimo
 * error ya redactado: el DTO no trae el contenido ni los destinatarios (D20). Reintentar exige una nota auditada.
 */
export function OutboxTable({
  jobs,
  filters,
}: {
  jobs: OutboxFailedListDto;
  filters: ReviewFilters;
}) {
  if (jobs.items.length === 0) return <EmptyState title={t.emptyTitle} text={t.emptyText} />;
  return (
    <div className="space-y-3">
      <div className="stack-wrap bg-surface overflow-x-auto rounded-md border border-border">
        <table className="stack-table w-full min-w-[48rem] border-collapse text-left text-sm">
          <caption className="sr-only">{t.title}</caption>
          <thead className="bg-muted text-xs uppercase text-muted-foreground">
            <tr>
              {[
                t.columns.type,
                t.columns.tenant,
                t.columns.attempts,
                t.columns.error,
                t.columns.failedAt,
                t.columns.actions,
              ].map((label) => (
                <th key={label} scope="col" className="px-3 py-2 font-medium">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {jobs.items.map((job) => (
              <tr key={job.id} className="border-t border-border align-top">
                <th scope="row" className="px-3 py-3 text-left font-normal">
                  <span className="font-medium">{OUTBOX_TYPE_LABELS[job.type]}</span>
                  <span className="block font-mono text-xs break-all text-muted-foreground">
                    {job.idempotencyKey}
                  </span>
                </th>
                <td data-label={t.columns.tenant} className="px-3 py-3">
                  {job.tenant?.slug ?? t.globalJob}
                </td>
                <td data-label={t.columns.attempts} className="px-3 py-3">
                  {job.attempts}
                </td>
                <td data-label={t.columns.error} className="max-w-xs px-3 py-3 break-words">
                  {job.lastError ?? MESSAGES.common.none}
                </td>
                <td data-label={t.columns.failedAt} className="px-3 py-3">
                  {formatDateTime(job.failedAt, ADMIN_TIMEZONE)}
                </td>
                <td data-label={""} className="px-3 py-3">
                  <RetryJobButton
                    jobId={job.id}
                    label={`${OUTBOX_TYPE_LABELS[job.type]} ${job.idempotencyKey}`}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager
        page={jobs.page}
        totalPages={jobs.totalPages}
        total={jobs.total}
        label={t.title}
        hrefFor={(page) => `${ROUTES.adminReview}${reviewHref({ ...filters, outboxPage: page })}`}
      />
    </div>
  );
}
