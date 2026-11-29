import type { Metadata } from "next";
import { getSessionView } from "@/lib/auth/session";
import {
  createCashAccountAction,
  updateCashAccountAction,
} from "@/modules/management/cash/actions/cash.actions";
import { CashTabs } from "@/modules/management/cash/components/cash-tabs";
import { CashAccountsManager } from "@/modules/management/cash/components/cash-accounts-manager";
import { CASH_MESSAGES } from "@/modules/management/cash/messages";
import { loadCashAccounts } from "@/modules/management/cash/server/loaders";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";

export const metadata: Metadata = {
  title: "Caja y bancos",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * G10 · Caja y bancos (parte 1): cajas con su saldo, alta, edicion del nombre y desactivar. Solo dueño y administrador:
 * para un agente la API responde 403 y se explica. Traspasos, retiro de honorarios y cobertura son las otras dos secciones.
 */
export default async function CashBoxPage() {
  const t = CASH_MESSAGES.list;
  const [session, accounts] = await Promise.all([
    getSessionView(),
    loadCashAccounts(MANAGEMENT_ROUTES.cashBox),
  ]);
  const role = session?.profile.role ?? "agent";

  return (
    <section className="space-y-4" aria-labelledby="titulo-caja">
      <div className="space-y-1">
        <h1 id="titulo-caja" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>

      <CashTabs current="boxes" />

      {isFeatureOff(accounts) ? (
        <FeatureUnavailable />
      ) : !accounts.ok && accounts.statusCode === 403 ? (
        <NoPermission />
      ) : !accounts.ok ? (
        <LoadError href={MANAGEMENT_ROUTES.cashBox} />
      ) : (
        <CashAccountsManager
          accounts={accounts.data}
          canManage={role === "owner" || role === "admin"}
          createAction={createCashAccountAction}
          updateAction={updateCashAccountAction}
        />
      )}
    </section>
  );
}
