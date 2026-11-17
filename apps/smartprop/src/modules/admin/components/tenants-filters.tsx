import { EMAIL_DOMAIN_STATUSES, PLAN_SLUGS, TENANT_STATUSES } from "@smartprop/shared";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { ROUTES } from "@/config/routes";
import { hasTenantFilters, type TenantFilters } from "../lib/list-query";
import { EMAIL_DOMAIN_LABELS, MESSAGES, PLAN_LABELS, TENANT_STATUS_LABELS } from "../messages";

/**
 * Filtros de B1. Es un formulario GET: los filtros viajan en la URL (se comparten, el boton "atras" funciona y no
 * hace falta JavaScript). Los nombres de los parametros estan en `lib/list-query.ts`.
 */
export function TenantsFiltersForm({ filters }: { filters: TenantFilters }) {
  const t = MESSAGES.tenants;
  return (
    <form
      method="get"
      role="search"
      aria-label={t.title}
      className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-surface p-4 [&>*:first-child]:col-span-2 [&>*:last-child]:col-span-2 sm:[&>*:first-child]:col-span-1 sm:[&>*:last-child]:col-span-1 sm:grid-cols-2 lg:grid-cols-4"
    >
      <div>
        <label htmlFor="f-q" className="mb-1 block text-xs font-medium">
          {t.searchLabel}
        </label>
        <Input
          id="f-q"
          name="q"
          type="search"
          maxLength={80}
          defaultValue={filters.q}
          placeholder={t.searchPlaceholder}
        />
      </div>
      <div>
        <label htmlFor="f-estado" className="mb-1 block text-xs font-medium">
          {t.statusLabel}
        </label>
        <Select id="f-estado" name="estado" defaultValue={filters.status}>
          <option value="">{t.allStatuses}</option>
          {TENANT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {TENANT_STATUS_LABELS[status]}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="f-plan" className="mb-1 block text-xs font-medium">
          {t.planLabel}
        </label>
        <Select id="f-plan" name="plan" defaultValue={filters.plan}>
          <option value="">{t.allPlans}</option>
          {PLAN_SLUGS.map((plan) => (
            <option key={plan} value={plan}>
              {PLAN_LABELS[plan]}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="f-tanda" className="mb-1 block text-xs font-medium">
          {t.waveLabel}
        </label>
        <Select id="f-tanda" name="tanda" defaultValue={filters.wave}>
          <option value="">{t.allWaves}</option>
          <option value="0">{t.wave0}</option>
          <option value="1">{t.wave1}</option>
        </Select>
      </div>
      <div>
        <label htmlFor="f-email" className="mb-1 block text-xs font-medium">
          {t.emailLabel}
        </label>
        <Select id="f-email" name="email" defaultValue={filters.email}>
          <option value="">{t.allEmail}</option>
          {EMAIL_DOMAIN_STATUSES.map((status) => (
            <option key={status} value={status}>
              {EMAIL_DOMAIN_LABELS[status]}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
        <Button type="submit">{MESSAGES.common.filter}</Button>
        {hasTenantFilters(filters) ? (
          <Button asChild variant="ghost">
            <Link href={ROUTES.adminHome}>{MESSAGES.common.clearFilters}</Link>
          </Button>
        ) : null}
      </div>
    </form>
  );
}
