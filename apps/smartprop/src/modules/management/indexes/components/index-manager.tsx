"use client";

import type { AdminIndexValueDto, IndexSeries } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { formatDateTime } from "@/modules/admin/lib/datetime";
import type { SaveIndexValueAction } from "../actions/indexes.actions";
import { formatLocalDay, formatLocalMonth } from "../lib/dates";
import { formatIndexValue } from "../lib/decimal";
import type { GapRow, IndexRow } from "../lib/gaps";
import { INDEXES_MESSAGES, SERIES_LABELS } from "../messages";
import { IndexValueDialog, type IndexValueTarget } from "./index-value-dialog";

const t = INDEXES_MESSAGES;

export interface IndexManagerProps {
  series: IndexSeries;
  today: string;
  rows: readonly IndexRow[];
  saveAction: SaveIndexValueAction;
  /** Zona para mostrar `updatedAt` (los indices son argentinos). */
  timeZone: string;
}

/**
 * Tabla de valores de B5 con la carga manual. Los tramos faltantes (O-35) son filas propias con su marca; cada fila
 * ofrece corregir o completar. En el celular la tabla pasa a tarjetas (`stack-table`).
 */
export function IndexManager({ series, today, rows, saveAction, timeZone }: IndexManagerProps) {
  const router = useRouter();
  const [target, setTarget] = useState<IndexValueTarget | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const label = SERIES_LABELS[series];

  const byDate = useMemo(() => {
    const map = new Map<string, AdminIndexValueDto>();
    for (const row of rows) if (row.kind === "value") map.set(row.date, row.value);
    return map;
  }, [rows]);

  const hasValues = byDate.size > 0;

  function open(next: IndexValueTarget) {
    setSaved(null);
    setTarget(next);
  }

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button type="button" onClick={() => open({ valueDate: null, lockDate: false })}>
          <NavIcon name="plus" className="size-4" />
          {t.load}
        </Button>
      </div>

      {saved ? <Alert variant="success">{saved}</Alert> : null}

      {!hasValues ? (
        <StateCard icon={<NavIcon name="search" className="size-7" />} title={t.empty.title}>
          {t.empty.text}
        </StateCard>
      ) : null}

      {rows.length > 0 ? (
        <div className="stack-wrap card overflow-x-auto">
          <table className="stack-table w-full min-w-[48rem] border-collapse text-left text-sm">
            <caption className="sr-only">{t.tableCaption(label)}</caption>
            <thead className="text-xs font-medium text-muted-foreground">
              <tr>
                {Object.values(t.columns).map((column) => (
                  <th key={column} scope="col" className="px-3 py-2 font-medium">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) =>
                row.kind === "value" ? (
                  <ValueTableRow
                    key={row.key}
                    series={series}
                    value={row.value}
                    timeZone={timeZone}
                    onCorrect={() =>
                      open({ valueDate: row.date, lockDate: true, current: row.value })
                    }
                  />
                ) : (
                  <GapTableRow
                    key={row.key}
                    series={series}
                    gap={row}
                    onFill={() =>
                      open({
                        valueDate: row.to,
                        lockDate: row.from === row.to,
                      })
                    }
                  />
                ),
              )}
            </tbody>
          </table>
        </div>
      ) : null}

      <IndexValueDialog
        open={target !== null}
        series={series}
        today={today}
        target={target ?? { valueDate: null, lockDate: false }}
        findValue={(date) => byDate.get(date)}
        saveAction={saveAction}
        onClose={() => setTarget(null)}
        onSaved={(value) => {
          setTarget(null);
          setSaved(
            t.saved(label, formatLocalDay(value.valueDate), formatIndexValue(value.valueE6)),
          );
          router.refresh();
        }}
      />
    </div>
  );
}

function DateCell({ series, date }: { series: IndexSeries; date: string }) {
  return (
    <>
      <span className="font-medium">{formatLocalDay(date)}</span>
      {series === "ipc" ? (
        <span className="block text-xs text-muted-foreground">{formatLocalMonth(date)}</span>
      ) : null}
    </>
  );
}

function ValueTableRow({
  series,
  value,
  timeZone,
  onCorrect,
}: {
  series: IndexSeries;
  value: AdminIndexValueDto;
  timeZone: string;
  onCorrect: () => void;
}) {
  const c = t.columns;
  const date = formatLocalDay(value.valueDate);
  return (
    <tr className="border-t border-border align-top">
      <th scope="row" className="px-3 py-3 text-left font-normal">
        <DateCell series={series} date={value.valueDate} />
      </th>
      <td data-label={c.value} className="px-3 py-3 font-mono font-semibold tabular-nums">
        {formatIndexValue(value.valueE6)}
      </td>
      <td data-label={c.source} className="px-3 py-3">
        <Badge tone={value.source === "manual" ? "warn" : "neutral"}>
          {t.source[value.source]}
        </Badge>
      </td>
      <td data-label={c.by} className="px-3 py-3">
        {value.source === "provider" ? (
          <span className="text-muted-foreground">{t.providerAuto}</span>
        ) : value.loadedBy ? (
          <span title={value.loadedBy}>{t.manualBy(value.loadedBy.slice(0, 8))}</span>
        ) : (
          t.manualUnknown
        )}
      </td>
      <td data-label={c.updated} className="px-3 py-3 whitespace-nowrap">
        {formatDateTime(value.updatedAt, timeZone)}
      </td>
      <td data-label={c.actions} className="px-3 py-3">
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={`${t.correct} ${SERIES_LABELS[series]} del ${date}`}
          onClick={onCorrect}
        >
          {t.correct}
        </Button>
      </td>
    </tr>
  );
}

function GapTableRow({
  series,
  gap,
  onFill,
}: {
  series: IndexSeries;
  gap: GapRow;
  onFill: () => void;
}) {
  const c = t.columns;
  const single = gap.from === gap.to;
  const overdue = gap.state === "overdue";
  const range = `${formatLocalDay(gap.from)} al ${formatLocalDay(gap.to)}`;
  return (
    <tr
      className={`border-t border-border align-top ${overdue ? "bg-err-soft/40" : "bg-warn-soft/30"}`}
      data-gap={gap.state}
    >
      <th scope="row" className="px-3 py-3 text-left font-normal">
        {single ? (
          <DateCell series={series} date={gap.to} />
        ) : (
          <span className="font-medium">{range}</span>
        )}
      </th>
      <td data-label={c.value} className="px-3 py-3">
        <Badge tone={overdue ? "err" : "warn"}>
          {overdue ? t.missing.overdue : t.missing.awaiting}
        </Badge>
        <span className="mt-1 block text-xs">
          {single
            ? t.missing.single
            : t.missing.range(gap.count, formatLocalDay(gap.from), formatLocalDay(gap.to))}{" "}
          {overdue
            ? t.missing.overdueNote(formatLocalDay(gap.deadline))
            : t.missing.deadline(formatLocalDay(gap.deadline))}
        </span>
      </td>
      <td data-label={c.source} data-empty="true" className="px-3 py-3" />
      <td data-label={c.by} data-empty="true" className="px-3 py-3" />
      <td data-label={c.updated} data-empty="true" className="px-3 py-3" />
      <td data-label={c.actions} className="px-3 py-3">
        <Button
          type="button"
          size="sm"
          aria-label={`${t.fill} ${SERIES_LABELS[series]}: ${single ? formatLocalDay(gap.to) : range}`}
          onClick={onFill}
        >
          {t.fill}
        </Button>
      </td>
    </tr>
  );
}
