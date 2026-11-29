import type { StatementSectionDto } from "@smartprop/shared";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { STATEMENT_MESSAGES } from "../messages";

const t = STATEMENT_MESSAGES.table;

export interface StatementSectionsProps {
  sections: readonly StatementSectionDto[];
}

/** Hay algo que mostrar: alguna fila en el periodo o un saldo distinto de cero. */
export function statementHasActivity(sections: readonly StatementSectionDto[]): boolean {
  return sections.some(
    (section) =>
      section.lines.length > 0 || section.openingBalance !== 0 || section.closingBalance !== 0,
  );
}

/**
 * Una tarjeta por cuenta del extracto (la del inquilino tiene una; la del propietario, dos): saldo anterior, las filas
 * con debe, haber y saldo despues de cada una, y el cierre. Los montos se formatean con la moneda de cada fila. En el
 * celular cada fila pasa a tarjeta apilada (`stack-table`): nunca scroll horizontal.
 */
export function StatementSections({ sections }: StatementSectionsProps) {
  return (
    <div className="space-y-4">
      {sections.map((section) => (
        <StatementSection key={section.account.id} section={section} />
      ))}
    </div>
  );
}

function StatementSection({ section }: { section: StatementSectionDto }) {
  const currency = section.account.currency;
  const money = (amount: number) => formatMoney(amount, currency);
  const headingId = `cuenta-${section.account.id}`;
  return (
    <section aria-labelledby={headingId} className="card space-y-3 p-4">
      <div>
        <h2 id={headingId} className="text-base font-semibold break-words">
          {section.account.name}
        </h2>
        {section.account.subjectLabel ? (
          <p className="text-xs break-words text-muted-foreground">
            {section.account.subjectLabel}
          </p>
        ) : null}
      </div>

      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">{t.opening}</dt>
          <dd className="font-medium whitespace-nowrap tabular-nums">
            {money(section.openingBalance)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t.debit}</dt>
          <dd className="font-medium whitespace-nowrap tabular-nums">
            {money(section.totalDebit)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t.credit}</dt>
          <dd className="font-medium whitespace-nowrap tabular-nums">
            {money(section.totalCredit)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t.closing}</dt>
          <dd className="font-semibold whitespace-nowrap tabular-nums">
            {money(section.closingBalance)}
          </dd>
        </div>
      </dl>

      {section.lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.noLines}</p>
      ) : (
        <div className="stack-wrap relative">
          <table className="stack-table w-full border-collapse text-left text-sm">
            <caption className="sr-only">{section.account.name}</caption>
            <thead className="text-xs font-medium text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.date}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t.concept}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.debit}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.credit}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t.balance}
                </th>
              </tr>
            </thead>
            <tbody>
              {section.lines.map((line) => (
                <tr
                  key={`${line.transactionId}-${line.lineNo}`}
                  className="border-t border-border align-top"
                >
                  <th scope="row" className="px-3 py-3 font-normal whitespace-nowrap">
                    {formatLocalDay(line.occurredOn)}
                  </th>
                  <td className="px-3 py-3 break-words" data-label={t.concept}>
                    {line.label}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap md:text-right" data-label={t.debit}>
                    {line.direction === "debit" ? money(line.amount) : ""}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap md:text-right" data-label={t.credit}>
                    {line.direction === "credit" ? money(line.amount) : ""}
                  </td>
                  <td
                    className="px-3 py-3 font-medium whitespace-nowrap md:text-right"
                    data-label={t.balance}
                  >
                    {money(line.balanceAfter)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
