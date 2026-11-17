import type { AdminTenantListItemDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { adminOnboardingPath, adminSitePath, adminTenantPath } from "@/config/routes";
import { MESSAGES, PLAN_LABELS } from "../messages";
import { EmailDomainBadge, HealthBadge, TenantStatusBadge } from "./badges";

export interface TenantsTableProps {
  items: readonly AdminTenantListItemDto[];
}

/**
 * Filas de B1 (prototipo: Inmobiliaria, Plan, Estado, Dominio, Email verificado, Version, Tanda). Suma la salud
 * porque el detalle la calcula igual. Nunca muestra personas: el titular no existe para el backoffice (SEC-15).
 */
export function TenantsTable({ items }: TenantsTableProps) {
  const t = MESSAGES.tenants;
  const columns = t.columns;
  return (
    <div className="stack-wrap bg-surface overflow-x-auto rounded-md border border-border">
      <table className="stack-table w-full min-w-[56rem] border-collapse text-left text-sm">
        <caption className="sr-only">{t.title}</caption>
        <thead className="bg-muted text-xs uppercase text-muted-foreground">
          <tr>
            {[
              columns.tenant,
              columns.plan,
              columns.status,
              columns.domain,
              columns.email,
              columns.version,
              columns.wave,
              columns.actions,
            ].map((label) => (
              <th key={label} scope="col" className="px-3 py-2 font-medium">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} className="border-t border-border align-top">
              <th scope="row" className="px-3 py-3 text-left font-normal">
                <Link
                  href={adminTenantPath(item.id)}
                  className="font-medium text-primary underline-offset-2 hover:underline"
                >
                  {item.name ?? item.slug}
                </Link>
                <span className="block text-xs text-muted-foreground">{item.slug}</span>
              </th>
              <td data-label={columns.plan} className="px-3 py-3">
                {item.planSlug ? (
                  PLAN_LABELS[item.planSlug]
                ) : (
                  <span className="text-muted-foreground">{t.noPlan}</span>
                )}
              </td>
              <td data-label={columns.status} className="px-3 py-3">
                <div className="flex flex-wrap items-center gap-1">
                  <TenantStatusBadge status={item.status} />
                  {item.healthLevel !== "ok" ? <HealthBadge level={item.healthLevel} /> : null}
                </div>
              </td>
              <td data-label={columns.domain} className="px-3 py-3 break-words">
                {item.domain ?? <span className="text-muted-foreground">{t.noDomain}</span>}
              </td>
              <td data-label={columns.email} className="px-3 py-3">
                <EmailDomainBadge status={item.emailDomainStatus} />
              </td>
              <td data-label={columns.version} className="px-3 py-3">
                {item.deployedVersion ? (
                  <span className="font-mono text-xs">{item.deployedVersion.slice(0, 7)}</span>
                ) : (
                  t.noVersion
                )}
                {item.siteVersion ? (
                  <span className="block text-xs text-muted-foreground">
                    Sitio v{item.siteVersion}
                  </span>
                ) : null}
              </td>
              <td data-label={columns.wave} className="px-3 py-3">
                {item.wave === 0 ? <Badge>{t.wave0}</Badge> : t.wave1}
              </td>
              <td data-label={""} className="px-3 py-3">
                <div className="flex flex-col gap-1">
                  {item.status === "provisioning" ? (
                    <Link
                      href={adminOnboardingPath(item.id)}
                      className="text-primary underline underline-offset-2"
                    >
                      {t.viewOnboarding}
                    </Link>
                  ) : null}
                  {item.status === "provisioning" && item.onboarding ? (
                    <span className="text-xs text-muted-foreground">
                      {t.onboardingProgress(item.onboarding.succeeded, item.onboarding.total)}
                    </span>
                  ) : null}
                  <Link
                    href={adminSitePath(item.id)}
                    className="text-primary underline underline-offset-2"
                  >
                    {t.editSite}
                  </Link>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
