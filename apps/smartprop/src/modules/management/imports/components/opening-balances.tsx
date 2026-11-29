import { IMPORT_WARNING_MESSAGES, type OpeningBalanceDto } from "@smartprop/shared";
import { Alert } from "@/components/ui/alert";
import { Fact, Facts } from "@/modules/management/shared/components/facts";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { IMPORT_MESSAGES } from "../messages";

const CURRENCY_NAMES = { ARS: "Pesos (ARS)", USD: "Dólares (USD)" } as const;

/**
 * Saldos iniciales que se asientan al confirmar, una tarjeta por moneda (nunca se suman monedas distintas). Muestra lo que
 * calculo la API; el panel no recalcula nada. Los avisos de cobertura salen del texto fijo de su codigo.
 */
export function OpeningBalances({ items }: { items: readonly OpeningBalanceDto[] }) {
  const t = IMPORT_MESSAGES.preview.opening;
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="importar-apertura" className="space-y-2">
      <div className="space-y-0.5">
        <h3 id="importar-apertura" className="text-sm font-semibold">
          {t.title}
        </h3>
        <p className="text-xs text-muted-foreground">{t.intro}</p>
      </div>
      <ul className="grid gap-3 lg:grid-cols-2">
        {items.map((item) => {
          const money = (amount: number) => formatMoney(amount, item.currency);
          const deficit = item.coverageSurplus < 0;
          return (
            <li key={item.currency} className="card space-y-3 p-4">
              <p className="text-sm font-semibold">{CURRENCY_NAMES[item.currency]}</p>
              <Facts>
                <Fact label={t.thirdPartyCash}>{money(item.thirdPartyCash)}</Fact>
                <Fact label={t.ownCash}>{money(item.ownCash)}</Fact>
                <Fact label={t.lesseeReceivable}>{money(item.lesseeReceivable)}</Fact>
                <Fact label={t.ownerPayable}>{money(item.ownerPayable)}</Fact>
                <Fact label={t.deposits}>{money(item.deposits)}</Fact>
                <Fact label={t.equity} strong>
                  {money(item.equity)}
                </Fact>
                <Fact label={`${t.coverage}: ${deficit ? t.coverageDeficit : t.coverageSurplus}`}>
                  {money(Math.abs(item.coverageSurplus))}
                </Fact>
              </Facts>
              {item.warnings.map((code) => (
                <Alert key={code} variant="warning">
                  {IMPORT_WARNING_MESSAGES[code]}
                </Alert>
              ))}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
