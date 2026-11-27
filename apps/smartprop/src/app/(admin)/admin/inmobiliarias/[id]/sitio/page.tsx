import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonVariants } from "@/components/ui/button";
import { adminSitePath, adminTenantPath } from "@/config/routes";
import { cn } from "@/lib/utils";
import { LoadError } from "@/modules/admin/components/load-error";
import { SiteEditor } from "@/modules/admin/components/site-editor";
import { parseCloudName } from "@/modules/admin/lib/brand-assets";
import { isUuid } from "@/modules/admin/lib/list-query";
import { MESSAGES } from "@/modules/admin/messages";
import { loadSiteDraft, loadSiteVersions, loadTenant } from "@/modules/admin/server/loaders";

export const metadata: Metadata = {
  title: "Editor del sitio · Backoffice",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type SearchParams = Record<string, string | string[] | undefined>;

function versionsPage(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" && /^\d{1,6}$/.test(value) && Number(value) >= 1
    ? Number(value)
    : 1;
}

/**
 * B2 · Editor de la configuracion del sitio de una inmobiliaria: borrador, vista previa, publicacion con version e
 * historial con rollback. Una inmobiliaria sin configuracion de sitio (todavia no corrio `onboard`) muestra un estado
 * vacio, no un error.
 */
export default async function AdminSiteEditorPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const t = MESSAGES.editor;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const page = versionsPage((await searchParams).versiones);
  const returnTo = `${adminSitePath(id)}${page > 1 ? `?versiones=${page}` : ""}`;

  const [tenant, draft, versions] = await Promise.all([
    loadTenant(id, returnTo),
    loadSiteDraft(id, returnTo),
    loadSiteVersions(id, page > 1 ? `?page=${page}` : "", returnTo),
  ]);

  if (!tenant.ok) {
    if (tenant.statusCode === 404) notFound();
    return <LoadError title={t.errorTitle} retryHref={returnTo} />;
  }
  if (!draft.ok && draft.statusCode === 404) {
    return (
      <section className="max-w-xl space-y-3">
        <h1 className="text-2xl font-bold md:text-3xl">
          {t.title(tenant.data.name ?? tenant.data.slug)}
        </h1>
        <p className="font-medium">{t.noSiteTitle}</p>
        <p className="text-muted-foreground">{t.noSiteText}</p>
        <Link href={adminTenantPath(id)} className={cn(buttonVariants({ variant: "outline" }))}>
          {t.back}
        </Link>
      </section>
    );
  }
  if (!draft.ok || !versions.ok) {
    return <LoadError title={t.errorTitle} retryHref={returnTo} />;
  }

  return (
    <SiteEditor
      tenantId={id}
      tenantName={tenant.data.name ?? tenant.data.slug}
      timeZone={tenant.data.timezone}
      draft={draft.data}
      versions={versions.data}
      features={tenant.data.features.effective}
      versionsBasePath={adminSitePath(id)}
      cloudName={parseCloudName(process.env.CLOUDINARY_CLOUD_NAME)}
    />
  );
}
