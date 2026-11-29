import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { adminTenantPath } from "@/config/routes";
import { SetupChargeForm } from "@/modules/admin/components/setup-charge-form";
import { TenantComplimentary } from "@/modules/admin/components/tenant-complimentary";
import { TenantCharges } from "@/modules/admin/components/tenant-charges";
import { WaiveSetupForm } from "@/modules/admin/components/waive-setup-form";
import { LoadError } from "@/modules/admin/components/load-error";
import { TenantDataForm } from "@/modules/admin/components/tenant-data-form";
import { TenantEmailForm } from "@/modules/admin/components/tenant-email-form";
import { TenantFeaturesForm } from "@/modules/admin/components/tenant-features-form";
import { TenantOverview } from "@/modules/admin/components/tenant-overview";
import { TenantStatusForm } from "@/modules/admin/components/tenant-status-form";
import { isUuid } from "@/modules/admin/lib/list-query";
import { MESSAGES } from "@/modules/admin/messages";
import { loadAdminPlans, loadTenant, loadTenantCharges } from "@/modules/admin/server/loaders";
import { loadTenantManagement } from "@/modules/management/overview/server/tenant-management";
import { TenantManagementCard } from "./tenant-management-card";

export const metadata: Metadata = {
  title: "Inmobiliaria · Backoffice",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * B1 · Detalle de una inmobiliaria: estado, suscripcion y salud, funcionalidades, remitente de email, datos,
 * cobro de configuracion (generar link, bonificar, cobros) y ultimo despliegue. Un id invalido o inexistente es 404. No hay ningun dato de personas (SEC-15).
 */
export default async function AdminTenantPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const returnTo = adminTenantPath(id);
  const [tenant, charges, adminPlans, management] = await Promise.all([
    loadTenant(id, returnTo),
    loadTenantCharges(id, returnTo),
    loadAdminPlans(returnTo),
    loadTenantManagement(id, returnTo),
  ]);

  if (!tenant.ok) {
    if (tenant.statusCode === 404) notFound();
    return <LoadError title={MESSAGES.detail.errorTitle} retryHref={returnTo} />;
  }

  const data = tenant.data;
  // Solo planes a la venta: el link de configuracion no se genera para uno que no se vende (la API tambien lo rechaza).
  const setupPlans = adminPlans.ok ? adminPlans.data.items.filter((plan) => plan.isSellable) : [];
  return (
    <div className="space-y-6">
      <TenantOverview tenant={data} />
      <div className="grid gap-4 xl:grid-cols-2">
        <TenantManagementCard data={management} timeZone={data.timezone} />
        <TenantStatusForm tenantId={data.id} status={data.status} />
        <TenantFeaturesForm tenantId={data.id} features={data.features} />
        <TenantEmailForm tenantId={data.id} sender={data.emailSender} />
        <TenantDataForm tenant={data} />
        <SetupChargeForm
          tenantId={data.id}
          plans={setupPlans}
          plansError={!adminPlans.ok}
          timeZone={data.timezone}
        />
        <WaiveSetupForm tenantId={data.id} />
        <TenantComplimentary
          tenantId={data.id}
          complimentary={data.complimentary ?? null}
          timeZone={data.timezone}
        />
      </div>
      <TenantCharges charges={charges.ok ? charges.data : null} timeZone={data.timezone} />
    </div>
  );
}
