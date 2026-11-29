import type { Metadata } from "next";
import Link from "next/link";
import { getSessionView } from "@/lib/auth/session";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { readCoverageAction } from "@/modules/management/cash/actions/cash.actions";
import { loadCashAccounts } from "@/modules/management/cash/server/loaders";
import {
  createExpenseAction,
  listPropertyLeasesAction,
  searchSuppliersAction,
} from "@/modules/management/expenses/actions/expenses.actions";
import { ExpenseForm } from "@/modules/management/expenses/components/expense-form";
import { EXPENSES_PATH, EXPENSE_NEW_PATH } from "@/modules/management/expenses/lib/paths";
import { EXPENSE_MESSAGES } from "@/modules/management/expenses/messages";
import { searchManagedPropertiesAction } from "@/modules/management/leases/actions/lease.actions";
import { NoPermission } from "@/modules/management/shared/components/screen-states";
import { todayIn } from "@/modules/management/shared/lib/dates";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Registrar gasto",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * G9 · Registrar un gasto: a cargo del propietario, del inquilino (con reintegro) o de la inmobiliaria, con la opcion de
 * pagarlo en el mismo paso. Las cajas se leen para ofrecer solo las que sirven; si no se pueden leer, el gasto se registra y se
 * paga despues. Dueño y administrador: a un agente la API le responde 403 al guardar.
 */
export default async function NewExpensePage() {
  const t = EXPENSE_MESSAGES.form;
  const [session, panel, accounts] = await Promise.all([
    getSessionView(),
    loadPanelSession(EXPENSE_NEW_PATH),
    loadCashAccounts(EXPENSE_NEW_PATH),
  ]);
  const role = session?.profile.role ?? "agent";
  const forbidden = role === "agent" || (!accounts.ok && accounts.statusCode === 403);
  const today = todayIn(resolveTimezone(sessionTimezone(panel)));

  return (
    <section className="space-y-4" aria-labelledby="titulo-gasto-nuevo">
      <div className="space-y-2">
        <p className="text-sm">
          <Link
            href={EXPENSES_PATH}
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
          >
            {t.back}
          </Link>
        </p>
        <h1 id="titulo-gasto-nuevo" className="text-2xl font-bold md:text-3xl">
          {t.title}
        </h1>
      </div>
      {forbidden ? (
        <NoPermission />
      ) : (
        <ExpenseForm
          accounts={accounts.ok ? accounts.data : null}
          today={today}
          createAction={createExpenseAction}
          searchPropertiesAction={searchManagedPropertiesAction}
          searchSuppliersAction={searchSuppliersAction}
          listLeasesAction={listPropertyLeasesAction}
          readCoverageAction={readCoverageAction}
        />
      )}
    </section>
  );
}
