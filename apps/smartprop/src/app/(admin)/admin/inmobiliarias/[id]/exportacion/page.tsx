import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { adminExportPath, adminTenantPath } from "@/config/routes";
import { ExportPanel } from "@/modules/admin/components/export-panel";
import { LoadError } from "@/modules/admin/components/load-error";
import { isUuid } from "@/modules/admin/lib/list-query";
import { MESSAGES } from "@/modules/admin/messages";
import { loadExport, loadTenant } from "@/modules/admin/server/loaders";

export const metadata: Metadata = {
  title: "Exportación · Backoffice",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * Exportacion de datos de una inmobiliaria (D25). No hay listado de pedidos: el pedido en curso se sigue por `?pedido=<id>`
 * (un id invalido se ignora; uno de otra inmobiliaria o inexistente es 404 de la API y se explica).
 */
export default async function AdminExportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const t = MESSAGES.export;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const raw = (await searchParams).pedido;
  const pedido = typeof raw === "string" && isUuid(raw) ? raw : null;
  const returnTo = adminExportPath(id, pedido ?? undefined);

  const [tenant, current] = await Promise.all([
    loadTenant(id, returnTo),
    pedido ? loadExport(id, pedido, returnTo) : Promise.resolve(null),
  ]);
  if (!tenant.ok) {
    if (tenant.statusCode === 404) notFound();
    return <LoadError title={t.errorTitle} retryHref={returnTo} />;
  }
  const missing = current !== null && !current.ok && current.statusCode === 404;
  const failed = current !== null && !current.ok && current.statusCode !== 404;

  return (
    <div className="space-y-4">
      <header className="space-y-2">
        <p className="text-sm">
          <Link href={adminTenantPath(id)} className="text-primary underline underline-offset-2">
            {MESSAGES.onboarding.back}
          </Link>
        </p>
        <h1 className="text-2xl font-semibold">
          {t.title} · {tenant.data.name ?? tenant.data.slug}
        </h1>
      </header>
      {failed ? <LoadError title={t.errorTitle} retryHref={returnTo} /> : null}
      {missing ? (
        <div className="space-y-1">
          <p className="font-medium">{t.notFoundTitle}</p>
          <p className="text-sm text-muted-foreground">{t.notFoundText}</p>
        </div>
      ) : null}
      <ExportPanel
        tenantId={id}
        timeZone={tenant.data.timezone}
        current={current !== null && current.ok ? current.data : null}
      />
    </div>
  );
}
