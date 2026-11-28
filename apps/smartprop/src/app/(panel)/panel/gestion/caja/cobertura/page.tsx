import type { Metadata } from "next";
import { getSessionView } from "@/lib/auth/session";
import { CashTabs } from "@/modules/management/cash/components/cash-tabs";
import { CoverageView } from "@/modules/management/cash/components/coverage-view";
import { CASH_COVERAGE_PATH } from "@/modules/management/cash/lib/paths";
import { loadCoverage } from "@/modules/management/cash/server/loaders";
import { COVERAGE_MESSAGES } from "@/modules/management/cash/transfer-messages";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { isFeatureOff } from "@/modules/management/shared/server/load";

export const metadata: Metadata = {
  title: "Cobertura de fondos de terceros",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * G10 · cobertura de fondos de terceros por moneda: cajas de terceros, lo que se debe por cuenta, honorarios por retirar,
 * fondos propios retirables y el deficit si lo hay. Dueño y administrador (para un agente la API responde 403).
 */
export default async function CashCoveragePage() {
  const t = COVERAGE_MESSAGES;
  const [session, coverage] = await Promise.all([
    getSessionView(),
    loadCoverage(CASH_COVERAGE_PATH),
  ]);
  const role = session?.profile.role ?? "agent";

  return (
    <section className="space-y-4" aria-labelledby="titulo-cobertura">
      <div className="space-y-1">
        <h1 id="titulo-cobertura" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>
      <CashTabs current="coverage" />

      {isFeatureOff(coverage) ? (
        <FeatureUnavailable />
      ) : !coverage.ok && coverage.statusCode === 403 ? (
        <NoPermission />
      ) : !coverage.ok ? (
        <LoadError href={CASH_COVERAGE_PATH} />
      ) : (
        <CoverageView coverage={coverage.data} role={role} />
      )}
    </section>
  );
}
