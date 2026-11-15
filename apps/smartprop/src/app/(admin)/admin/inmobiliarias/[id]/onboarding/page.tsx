import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { adminOnboardingPath, adminTenantPath } from "@/config/routes";
import { LoadError } from "@/modules/admin/components/load-error";
import { OnboardingChecklist } from "@/modules/admin/components/onboarding-checklist";
import { OnboardingSteps } from "@/modules/admin/components/onboarding-steps";
import { TenantStatusBadge } from "@/modules/admin/components/badges";
import { isUuid } from "@/modules/admin/lib/list-query";
import { MESSAGES } from "@/modules/admin/messages";
import { loadChecklist, loadOnboardingRun, loadTenant } from "@/modules/admin/server/loaders";

export const metadata: Metadata = {
  title: "Onboarding · Backoffice",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * Onboarding de una inmobiliaria (L09, RT-18): pasos del script `onboard` con su progreso y checklist guiada de DNS,
 * email y Search Console. Una inmobiliaria que nunca corrio el script (p. ej. cargada por seed) no tiene corrida: la
 * API responde 404 y aca se muestra el comando, no un error.
 */
export default async function AdminOnboardingPage({ params }: { params: Promise<{ id: string }> }) {
  const t = MESSAGES.onboarding;
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const returnTo = adminOnboardingPath(id);
  const [tenant, run, checklist] = await Promise.all([
    loadTenant(id, returnTo),
    loadOnboardingRun(id, returnTo),
    loadChecklist(id, returnTo),
  ]);

  if (!tenant.ok) {
    if (tenant.statusCode === 404) notFound();
    return <LoadError title={t.errorTitle} retryHref={returnTo} />;
  }
  const zone = tenant.data.timezone;
  const runFailed = !run.ok && run.statusCode !== 404;

  return (
    <div className="space-y-4">
      <header className="space-y-2">
        <p className="text-sm">
          <Link href={adminTenantPath(id)} className="text-primary underline underline-offset-2">
            {t.back}
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold">
            {t.title} · {tenant.data.name ?? tenant.data.slug}
          </h1>
          <TenantStatusBadge status={tenant.data.status} />
        </div>
      </header>

      {runFailed ? (
        <LoadError title={t.errorTitle} retryHref={returnTo} />
      ) : (
        <OnboardingSteps
          tenantId={id}
          slug={tenant.data.slug}
          timeZone={zone}
          run={run.ok ? run.data : null}
        />
      )}

      {checklist.ok ? (
        <OnboardingChecklist tenantId={id} checklist={checklist.data} timeZone={zone} />
      ) : (
        <LoadError title={t.errorTitle} retryHref={returnTo} />
      )}

      {tenant.data.status === "provisioning" ? (
        <Alert variant="info" className="space-y-1">
          <p className="font-medium">{t.activationTitle}</p>
          <p>{t.activationText}</p>
          <Link href={adminTenantPath(id)} className="font-medium underline underline-offset-2">
            {t.goActivate}
          </Link>
        </Alert>
      ) : null}
    </div>
  );
}
