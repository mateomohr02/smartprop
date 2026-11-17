import { ERROR_LOG_STATUSES, ERROR_SOURCES, type ErrorLogListDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ROUTES, adminErrorPath } from "@/config/routes";
import { ADMIN_TIMEZONE, formatDateTime, formatSince } from "../lib/datetime";
import { hasErrorFilters, reviewHref, type ReviewFilters } from "../lib/list-query";
import { ERROR_SOURCE_LABELS, ERROR_STATUS_LABELS, MESSAGES } from "../messages";
import { ErrorActions } from "./error-actions";
import { EmptyState } from "./load-error";
import { Pager } from "./pager";

const t = MESSAGES.review.errors;

export interface TenantOption {
  id: string;
  label: string;
}

/**
 * Filtros de errores. Es un formulario GET: conserva en campos ocultos las paginas y filtros de las otras secciones de
 * B3 para que filtrar errores no las reinicie.
 */
export function ErrorFilters({
  filters,
  tenants,
}: {
  filters: ReviewFilters;
  tenants: readonly TenantOption[];
}) {
  return (
    <form
      method="get"
      role="search"
      aria-label={t.title}
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
    >
      {filters.locationsPage > 1 ? (
        <input type="hidden" name="ub_pagina" value={filters.locationsPage} />
      ) : null}
      {filters.outboxType ? (
        <input type="hidden" name="env_tipo" value={filters.outboxType} />
      ) : null}
      {filters.outboxPage > 1 ? (
        <input type="hidden" name="env_pagina" value={filters.outboxPage} />
      ) : null}
      <div>
        <label htmlFor="e-q" className="mb-1 block text-xs font-medium">
          {t.searchLabel}
        </label>
        <Input
          id="e-q"
          name="q"
          type="search"
          maxLength={80}
          defaultValue={filters.errorQ}
          placeholder={t.searchPlaceholder}
        />
      </div>
      <div>
        <label htmlFor="e-estado" className="mb-1 block text-xs font-medium">
          {t.statusLabel}
        </label>
        <Select id="e-estado" name="estado" defaultValue={filters.errorStatus}>
          {ERROR_LOG_STATUSES.map((status) => (
            <option key={status} value={status}>
              {ERROR_STATUS_LABELS[status]}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="e-app" className="mb-1 block text-xs font-medium">
          {t.sourceLabel}
        </label>
        <Select id="e-app" name="app" defaultValue={filters.errorSource}>
          <option value="">{t.allSources}</option>
          {ERROR_SOURCES.map((source) => (
            <option key={source} value={source}>
              {ERROR_SOURCE_LABELS[source]}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="e-inmobiliaria" className="mb-1 block text-xs font-medium">
          {t.tenantLabel}
        </label>
        <Select id="e-inmobiliaria" name="inmobiliaria" defaultValue={filters.errorTenant}>
          <option value="">{t.allTenants}</option>
          <option value="sin">{t.noTenant}</option>
          {tenants.map((tenant) => (
            <option key={tenant.id} value={tenant.id}>
              {tenant.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="e-desde" className="mb-1 block text-xs font-medium">
          {t.fromLabel}
        </label>
        <Input id="e-desde" name="desde" type="date" defaultValue={filters.errorFrom} />
      </div>
      <div>
        <label htmlFor="e-hasta" className="mb-1 block text-xs font-medium">
          {t.toLabel}
        </label>
        <Input id="e-hasta" name="hasta" type="date" defaultValue={filters.errorTo} />
      </div>
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="submit">{MESSAGES.common.filter}</Button>
        {hasErrorFilters(filters) ? (
          <Button asChild variant="ghost">
            <Link
              href={`${ROUTES.adminReview}${reviewHref({
                locationsPage: filters.locationsPage,
                outboxType: filters.outboxType,
                outboxPage: filters.outboxPage,
              })}`}
            >
              {MESSAGES.common.clearFilters}
            </Link>
          </Button>
        ) : null}
      </div>
    </form>
  );
}

export interface ErrorsTableProps {
  errors: ErrorLogListDto;
  filters: ReviewFilters;
  nowMs: number;
}

/** Errores agrupados por huella (D17). Sin datos personales: el DTO no los trae y el mensaje ya viene redactado. */
export function ErrorsTable({ errors, filters, nowMs }: ErrorsTableProps) {
  if (errors.items.length === 0) {
    return hasErrorFilters(filters) ? (
      <EmptyState title={t.noResultsTitle} text={t.noResultsText} />
    ) : (
      <EmptyState title={t.emptyTitle} text={t.emptyText} />
    );
  }
  return (
    <div className="space-y-3">
      <div className="stack-wrap bg-surface overflow-x-auto rounded-md border border-border">
        <table className="stack-table w-full min-w-[52rem] border-collapse text-left text-sm">
          <caption className="sr-only">{t.title}</caption>
          <thead className="bg-muted text-xs uppercase text-muted-foreground">
            <tr>
              {[
                t.columns.error,
                t.columns.app,
                t.columns.tenant,
                t.columns.count,
                t.columns.last,
                t.columns.actions,
              ].map((label) => (
                <th key={label} scope="col" className="px-3 py-2 font-medium">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {errors.items.map((item) => {
              const label = `${item.errorType}: ${item.message}`;
              return (
                <tr key={item.id} className="border-t border-border align-top">
                  <th scope="row" className="max-w-md px-3 py-3 text-left font-normal">
                    <span className="block font-medium break-words">{item.errorType}</span>
                    <span className="block text-xs text-muted-foreground break-words">
                      {item.message}
                    </span>
                    {item.status === "resolved" ? (
                      <Badge tone="ok">{ERROR_STATUS_LABELS.resolved}</Badge>
                    ) : null}
                  </th>
                  <td data-label={t.columns.app} className="px-3 py-3">
                    {ERROR_SOURCE_LABELS[item.source]}
                  </td>
                  <td data-label={t.columns.tenant} className="px-3 py-3">
                    {item.tenant?.slug ?? t.noTenant}
                  </td>
                  <td data-label={t.columns.count} className="px-3 py-3">
                    {item.countKnown ? item.count : t.noCount}
                  </td>
                  <td data-label={t.columns.last} className="px-3 py-3">
                    <time
                      dateTime={item.lastSeenAt}
                      title={formatDateTime(item.lastSeenAt, ADMIN_TIMEZONE)}
                    >
                      {formatSince(item.lastSeenAt, nowMs)}
                    </time>
                  </td>
                  <td data-label={""} className="px-3 py-3">
                    <div className="flex flex-wrap gap-2">
                      <Link
                        href={adminErrorPath(item.id)}
                        aria-label={`${t.viewStack}: ${label}`}
                        className="inline-flex h-9 items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-muted"
                      >
                        {t.viewStack}
                      </Link>
                      <ErrorActions errorId={item.id} status={item.status} label={label} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager
        page={errors.page}
        totalPages={errors.totalPages}
        total={errors.total}
        label={t.title}
        hrefFor={(page) => `${ROUTES.adminReview}${reviewHref({ ...filters, errorsPage: page })}`}
      />
    </div>
  );
}
