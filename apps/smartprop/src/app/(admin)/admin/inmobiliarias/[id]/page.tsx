import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { adminTenantPath } from "@/config/routes";
import { LoadError } from "@/modules/admin/components/load-error";
import { TenantDataForm } from "@/modules/admin/components/tenant-data-form";
import { TenantEmailForm } from "@/modules/admin/components/tenant-email-form";
import { TenantFeaturesForm } from "@/modules/admin/components/tenant-features-form";
import { TenantOverview } from "@/modules/admin/components/tenant-overview";
import { TenantStatusForm } from "@/modules/admin/components/tenant-status-form";
import { isUuid } from "@/modules/admin/lib/list-query";
import { MESSAGES } from "@/modules/admin/messages";
import { loadTenant } from "@/modules/admin/server/loaders";

export const metadata: Metadata = {
  title: "Inmobiliaria · Backoffice",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * B1 · Detalle de una inmobiliaria: estado, suscripcion y salud, funcionalidades, remitente de email, datos y
 * ultimo despliegue. Un id invalido o inexistente es 404. No hay ningun dato de personas (SEC-15).
 */
export default async function AdminTenantPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const returnTo = adminTenantPath(id);
  const tenant = await loadTenant(id, returnTo);

  if (!tenant.ok) {
    if (tenant.statusCode === 404) notFound();
    return <LoadError title={MESSAGES.detail.errorTitle} retryHref={returnTo} />;
  }

  const data = tenant.data;
  return (
    <div className="space-y-6">
      <TenantOverview tenant={data} />
      <div className="grid gap-4 xl:grid-cols-2">
        <TenantStatusForm tenantId={data.id} status={data.status} />
        <TenantFeaturesForm tenantId={data.id} features={data.features} />
        <TenantEmailForm tenantId={data.id} sender={data.emailSender} />
        <TenantDataForm tenant={data} />
      </div>
    </div>
  );
}
