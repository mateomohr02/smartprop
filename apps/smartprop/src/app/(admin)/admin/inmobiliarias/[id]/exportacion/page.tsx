import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { adminExportPath, adminTenantPath } from "@/config/routes";
import { ExportPanel } from "@/modules/admin/components/export-panel";
import { LoadError } from "@/modules/admin/components/load-error";
import { isUuid } from "@/modules/admin/lib/list-query";
import { MESSAGES } from "@/modules/admin/messages";
import { loadExports, loadTenant } from "@/modules/admin/server/loaders";

export const metadata: Metadata = {
  title: "Exportación · Backoffice",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * Exportacion de datos de una inmobiliaria (D25): los pedidos mas recientes con su estado y las descargas que quedan, y el
 * formulario para pedir otra. La API lista los 20 ultimos, sin URL firmada ni contenido.
 */
export default async function AdminExportPage({ params }: { params: Promise<{ id: string }> }) {
  const t = MESSAGES.export;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const returnTo = adminExportPath(id);
  const [tenant, exports] = await Promise.all([
    loadTenant(id, returnTo),
    loadExports(id, returnTo),
  ]);
  if (!tenant.ok) {
    if (tenant.statusCode === 404) notFound();
    return <LoadError title={t.errorTitle} retryHref={returnTo} />;
  }
  return (
    <div className="space-y-4">
      <header className="space-y-2">
        <p className="text-sm">
          <Link href={adminTenantPath(id)} className="text-primary underline underline-offset-2">
            {MESSAGES.onboarding.back}
          </Link>
        </p>
        <h1 className="text-2xl font-bold md:text-3xl">
          {t.title} · {tenant.data.name ?? tenant.data.slug}
        </h1>
      </header>
      {exports.ok ? (
        <ExportPanel tenantId={id} timeZone={tenant.data.timezone} exports={exports.data} />
      ) : (
        <LoadError title={t.errorTitle} retryHref={returnTo} />
      )}
    </div>
  );
}
