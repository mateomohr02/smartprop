import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { loadCoverage } from "@/modules/management/cash/server/loaders";
import { OverviewView } from "@/modules/management/overview/components/overview-view";
import { MESSAGES } from "@/modules/management/overview/messages";
import { loadOverview } from "@/modules/management/overview/server/loaders";
import {
  FeatureUnavailable,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { NavIcon } from "@/modules/shell/components/nav-icons";

export const metadata: Metadata = {
  title: "Resumen de gestión",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * G1 · Resumen de la gestion inmobiliaria. Solo dueño y admin: para un agente la API responde 403 y se explica. La cobertura
 * de terceros es una lectura aparte (de G10): si falla, el resto del resumen se muestra igual.
 */
export default async function ManagementHome() {
  const t = MESSAGES;
  const returnTo = MANAGEMENT_ROUTES.home;
  const [overview, coverage] = await Promise.all([loadOverview(returnTo), loadCoverage(returnTo)]);

  if (!overview.ok && overview.code === "FEATURE_NOT_AVAILABLE") return <FeatureUnavailable />;
  if (!overview.ok && overview.statusCode === 403) return <NoPermission />;
  if (!overview.ok) {
    return (
      <StateCard
        role="alert"
        tone="error"
        titleAs="h1"
        icon={<NavIcon name="alert" className="size-7" />}
        title={t.error.title}
        action={
          <Link href={returnTo} className={cn(buttonVariants())}>
            {t.error.retry}
          </Link>
        }
      >
        {t.error.text}
      </StateCard>
    );
  }
  return <OverviewView overview={overview.data} coverage={coverage.ok ? coverage.data : null} />;
}
