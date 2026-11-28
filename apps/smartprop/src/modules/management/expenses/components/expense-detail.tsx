import type { ExpenseDto } from "@smartprop/shared";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  formatInstantDay,
  formatLocalDay,
  formatPeriod,
} from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import {
  CATEGORY_LABELS,
  CHARGED_TO_LABELS,
  EXPENSE_MESSAGES,
  STATUS_LABELS,
  STATUS_TONES,
} from "../messages";

const t = EXPENSE_MESSAGES.detail;

/**
 * Ficha de un gasto (G9): datos, partes por propietario (suman el monto) y, si es del inquilino, el cargo de reintegro. Un
 * gasto anulado conserva todo a la vista, marcado como anulado.
 */
export function ExpenseDetail({
  expense,
  timeZone,
}: {
  expense: ExpenseDto;
  timeZone?: string | undefined;
}) {
  const money = (amount: number) => formatMoney(amount, expense.currency);
  return (
    <div className="space-y-4">
      {expense.status === "void" ? <Alert variant="warning">{t.voidedNote}</Alert> : null}

      <section aria-labelledby="gasto-datos" className="card space-y-3 p-4 md:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="gasto-datos" className="text-base font-semibold break-words md:text-lg">
            {expense.description}
          </h2>
          <Badge tone={STATUS_TONES[expense.status]}>{STATUS_LABELS[expense.status]}</Badge>
        </div>
        <dl className="grid gap-3 sm:grid-cols-2">
          <Item label={t.labels.amount} value={money(expense.amount)} strong />
          <Item label={t.labels.chargedTo} value={CHARGED_TO_LABELS[expense.chargedTo]} />
          <Item label={t.labels.category} value={CATEGORY_LABELS[expense.category]} />
          <Item label={t.labels.incurredOn} value={formatLocalDay(expense.incurredOn)} />
          {expense.property ? (
            <Item label={t.labels.property} value={expense.property.address} />
          ) : null}
          {expense.supplier ? (
            <Item label={t.labels.supplier} value={expense.supplier.name} />
          ) : null}
          {expense.contract ? (
            <Item label={t.labels.contract} value={t.contractLabel(expense.contract.number)} />
          ) : null}
          {expense.paidOn && expense.paidCashAccount ? (
            <Item
              label={t.labels.paid}
              value={t.paidWith(formatLocalDay(expense.paidOn), expense.paidCashAccount.name)}
            />
          ) : null}
          {expense.voidedAt ? (
            <Item label={t.labels.voidedAt} value={formatInstantDay(expense.voidedAt, timeZone)} />
          ) : null}
        </dl>
      </section>

      {expense.shares.length > 0 ? (
        <section aria-labelledby="gasto-partes" className="card space-y-2 p-4 md:p-5">
          <h2 id="gasto-partes" className="text-base font-semibold md:text-lg">
            {t.sharesTitle}
          </h2>
          <p className="text-sm text-muted-foreground">{t.sharesIntro}</p>
          <div className="stack-wrap relative">
            <table className="stack-table w-full border-collapse text-left text-sm">
              <caption className="sr-only">{t.sharesTitle}</caption>
              <thead className="text-xs font-medium text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.sharesColumns.owner}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    {t.sharesColumns.amount}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.sharesColumns.settlement}
                  </th>
                </tr>
              </thead>
              <tbody>
                {expense.shares.map((share) => (
                  <tr key={share.id} className="border-t border-border">
                    <th scope="row" className="px-3 py-2 font-normal break-words">
                      {share.owner.name}
                    </th>
                    <td
                      className="px-3 py-2 whitespace-nowrap md:text-right"
                      data-label={t.sharesColumns.amount}
                    >
                      {money(share.amount)}
                    </td>
                    <td className="px-3 py-2" data-label={t.sharesColumns.settlement}>
                      {share.voidedAt
                        ? t.shareVoided
                        : share.settlementId
                          ? t.inSettlement
                          : t.notInSettlement}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {expense.reimbursement ? (
        <section aria-labelledby="gasto-reintegro" className="card space-y-2 p-4 md:p-5">
          <h2 id="gasto-reintegro" className="text-base font-semibold md:text-lg">
            {t.reimbursementTitle}
          </h2>
          <p className="text-sm">
            {t.reimbursementText(
              money(expense.reimbursement.amount),
              formatPeriod(expense.reimbursement.periodMonth),
            )}
          </p>
        </section>
      ) : null}
    </div>
  );
}

function Item({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={strong ? "font-bold tabular-nums" : "break-words"}>{value}</dd>
    </div>
  );
}
