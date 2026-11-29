import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { resolveTimezone } from "@/modules/lead/lib/datetime";
import { loadCashAccounts } from "@/modules/management/cash/server/loaders";
import {
  payExpenseAction,
  voidExpenseAction,
} from "@/modules/management/expenses/actions/expenses.actions";
import { ExpenseActions } from "@/modules/management/expenses/components/expense-actions";
import { ExpenseDetail } from "@/modules/management/expenses/components/expense-detail";
import { EXPENSES_PATH, expensePath } from "@/modules/management/expenses/lib/paths";
import { EXPENSE_MESSAGES } from "@/modules/management/expenses/messages";
import { loadExpense } from "@/modules/management/expenses/server/loaders";
import {
  FeatureUnavailable,
  LoadError,
  NoPermission,
} from "@/modules/management/shared/components/screen-states";
import { todayIn } from "@/modules/management/shared/lib/dates";
import { isFeatureOff } from "@/modules/management/shared/server/load";
import { loadPanelSession, sessionTimezone } from "@/modules/shell/server/loaders";

export const metadata: Metadata = {
  title: "Gasto",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const Id = z.uuid();

/**
 * G9 · ficha de un gasto: datos, partes por propietario, reintegro, pagar y anular. Un gasto de otra inmobiliaria responde 404,
 * nunca 403. Si no se pueden leer las cajas, la ficha se muestra igual y el pago avisa que no puede continuar.
 */
export default async function ExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const t = EXPENSE_MESSAGES.detail;
  const { id } = await params;
  if (!Id.safeParse(id).success) notFound();
  const returnTo = expensePath(id);

  const [panel, expense, accounts] = await Promise.all([
    loadPanelSession(returnTo),
    loadExpense(id, returnTo),
    loadCashAccounts(returnTo),
  ]);
  if (!expense.ok && expense.statusCode === 404) notFound();
  if (isFeatureOff(expense)) return <FeatureUnavailable />;
  if (!expense.ok && expense.statusCode === 403) return <NoPermission />;
  if (!expense.ok) return <LoadError href={returnTo} />;

  const timeZone = resolveTimezone(sessionTimezone(panel));
  return (
    <section className="space-y-4" aria-labelledby="titulo-gasto">
      <div className="space-y-2">
        <p className="text-sm">
          <Link
            href={EXPENSES_PATH}
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
          >
            {t.back}
          </Link>
        </p>
        <h1 id="titulo-gasto" className="text-2xl font-bold break-words md:text-3xl">
          {t.heading(expense.data.description)}
        </h1>
      </div>
      <ExpenseActions
        expense={expense.data}
        accounts={accounts.ok ? accounts.data : null}
        today={todayIn(timeZone)}
        payAction={payExpenseAction}
        voidAction={voidExpenseAction}
      />
      <ExpenseDetail expense={expense.data} timeZone={timeZone} />
    </section>
  );
}
