"use client";

import type { SettlementDetailDto } from "@smartprop/shared";
import { useMemo, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/select";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { setExclusionsAction } from "../actions/settlements.actions";
import { changesBetween, excludedRows, exclusionsBody, itemKey, itemsOfLines } from "../lib/items";
import { SETTLEMENT_MESSAGES, failureText } from "../messages";

const t = SETTLEMENT_MESSAGES.exclusions;

export interface ExclusionsEditorProps {
  settlement: SettlementDetailDto;
  onApplied: (notice: string) => void;
  /** Se llama con cada fallo para que la pantalla lo muestre arriba y se refresque si cambió el estado. */
  onFailure: (text: string, conflict: boolean) => void;
}

/**
 * Edición de ítems de un borrador (L18-04): cada cobro o gasto sin liquidar se incluye o se deja para la próxima. Se envía el
 * conjunto completo de excluidos (reemplaza al anterior) y el servidor recalcula la vista previa. El arrastre no aparece:
 * no se puede excluir. El padre remonta este componente con otra `key` cuando cambian los excluidos del servidor.
 */
export function ExclusionsEditor({ settlement, onApplied, onFailure }: ExclusionsEditorProps) {
  const included = useMemo(() => itemsOfLines(settlement.lines), [settlement.lines]);
  const excluded = useMemo(
    () => excludedRows(settlement.excludedItems),
    [settlement.excludedItems],
  );
  const known = useMemo(() => [...included, ...excluded], [included, excluded]);
  const saved = useMemo(() => new Set(excluded.map((row) => row.key)), [excluded]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(saved);
  const [applying, setApplying] = useState(false);
  const money = (amount: number) => formatMoney(amount, settlement.currency);
  const changes = changesBetween(saved, selected);

  if (known.length === 0) return null;

  function toggle(key: string, include: boolean) {
    const next = new Set(selected);
    if (include) next.delete(key);
    else next.add(key);
    setSelected(next);
  }

  async function apply() {
    setApplying(true);
    try {
      const result = await setExclusionsAction(settlement.id, exclusionsBody(selected, known));
      if (result.ok) onApplied(t.done);
      else {
        onFailure(
          failureText(result.kind, result.code, result.message, "exclude"),
          result.kind === "conflict",
        );
      }
    } finally {
      setApplying(false);
    }
  }

  return (
    <section aria-labelledby="liq-items" className="card space-y-3 p-4 md:p-5">
      <div className="space-y-1">
        <h2 id="liq-items" className="text-base font-semibold md:text-lg">
          {t.title}
        </h2>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>
      <ul className="space-y-1">
        {known.map((item) => {
          const key = itemKey(item.referenceType, item.referenceId);
          const date = item.occurredOn ? ` · ${formatLocalDay(item.occurredOn)}` : "";
          return (
            <li key={key} className="min-h-11 py-1">
              <Checkbox
                checked={!selected.has(key)}
                disabled={applying}
                onChange={(event) => toggle(key, event.target.checked)}
                label={`${item.label}${date} · ${money(item.amount)}`}
              />
            </li>
          );
        })}
      </ul>
      {selected.size === 0 ? (
        <p className="text-sm text-muted-foreground">{t.noneExcluded}</p>
      ) : (
        <Alert variant="info">{`${t.excludedTitle}: ${selected.size}`}</Alert>
      )}
      {changes > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm" role="status">
            {t.pendingChanges(changes)}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={applying}
              onClick={() => setSelected(saved)}
            >
              {t.reset}
            </Button>
            <Button type="button" disabled={applying} onClick={() => void apply()}>
              {applying ? t.applying : t.apply}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
