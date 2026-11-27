"use client";

import { BASIS_POINTS_TOTAL, type PropertyOwnersDto } from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { SearchCombobox } from "@/components/ui/search-combobox";
import { cn } from "@/lib/utils";
import { bpToInput, equalSharesBp, formatBp } from "../../shared/lib/money";
import { failureText } from "../../shared/messages";
import { MANAGEMENT_ROUTES } from "../../shared/routes";
import { replaceOwnersAction, searchPeopleAction } from "../actions/people.actions";
import {
  differenceText,
  totalBpOf,
  validateOwnerRows,
  type OwnerRow,
  type OwnerRowErrors,
} from "../lib/owners";
import { PEOPLE_MESSAGES } from "../messages";

export interface OwnersEditorProps {
  propertyId: string;
  owners: PropertyOwnersDto["owners"];
  /** Solo dueño y administrador cambian los titulares; el agente los ve. La API responde 403 igual. */
  canEdit: boolean;
}

function rowsFrom(owners: PropertyOwnersDto["owners"]): OwnerRow[] {
  return owners.map((owner, index) => ({
    key: `row-${index}`,
    person: { id: owner.person.id, label: owner.person.name },
    percent: bpToInput(owner.shareBp),
  }));
}

/**
 * Titulares de un inmueble con su porcentaje (G3). La suma se ve en vivo y tiene que dar exactamente 100 %: el editor
 * valida con la misma regla que la API (`checkOwnerShares`) y, si la API igual responde `OWNER_SHARES_INVALID`, muestra
 * ese error. Los porcentajes son enteros en basis points (50 % = 5000): nunca `float`.
 */
export function OwnersEditor({ propertyId, owners, canEdit }: OwnersEditorProps) {
  const t = PEOPLE_MESSAGES.owners;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [rows, setRows] = useState<OwnerRow[]>(() => rowsFrom(owners));
  const [rowErrors, setRowErrors] = useState<Record<string, OwnerRowErrors>>({});
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const nextKey = useRef(rows.length);
  const baseId = useId();

  const totalBp = totalBpOf(rows);
  const complete = totalBp === BASIS_POINTS_TOTAL;
  const diff = BASIS_POINTS_TOTAL - totalBp;

  function touch() {
    setSaved(false);
    setError(null);
    setSummaryError(null);
  }

  function update(key: string, patch: Partial<OwnerRow>) {
    touch();
    setRowErrors((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function addRow() {
    touch();
    nextKey.current += 1;
    setRows((current) => [
      ...current,
      { key: `row-${nextKey.current}`, person: null, percent: "" },
    ]);
  }

  function removeRow(key: string) {
    touch();
    setRowErrors({});
    setRows((current) => current.filter((row) => row.key !== key));
  }

  function splitEqually() {
    touch();
    const parts = equalSharesBp(rows.length);
    setRows((current) =>
      current.map((row, index) => ({ ...row, percent: bpToInput(parts[index] ?? 0) })),
    );
  }

  function discard() {
    touch();
    setRowErrors({});
    setRows(rowsFrom(owners));
  }

  function save() {
    touch();
    const check = validateOwnerRows(rows);
    setRowErrors(check.rowErrors);
    if (check.shares === null) {
      setSummaryError(check.summaryError);
      return;
    }
    const shares = check.shares;
    startTransition(async () => {
      const result = await replaceOwnersAction(propertyId, { owners: shares });
      if (result.ok) {
        setSaved(true);
        router.refresh();
        return;
      }
      if (result.code === "OWNER_SHARES_INVALID") {
        setSummaryError(t.sharesInvalid);
        return;
      }
      setError(failureText(result.kind, result.code, result.message));
    });
  }

  const status = complete
    ? t.totalOk
    : diff > 0
      ? t.totalMissing(differenceText(totalBp))
      : t.totalOver(differenceText(totalBp));

  return (
    <section aria-labelledby={`${baseId}-title`} className="space-y-4">
      <div>
        <h2 id={`${baseId}-title`} className="font-display text-lg font-semibold">
          {t.title}
        </h2>
        <p className="text-sm text-muted-foreground">{t.lead}</p>
      </div>

      {!canEdit ? <Alert variant="info">{t.readOnly}</Alert> : null}
      {error ? <Alert variant="error">{error}</Alert> : null}
      {saved ? <Alert variant="success">{t.saved}</Alert> : null}

      {rows.length === 0 ? <p className="card p-4 text-sm">{t.empty}</p> : null}

      {canEdit ? (
        <form
          noValidate
          aria-busy={isPending}
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
          className="space-y-4"
        >
          <ul className="space-y-3">
            {rows.map((row, index) => (
              <li key={row.key}>
                <div
                  role="group"
                  aria-label={`Titular ${index + 1}`}
                  className="grid gap-3 card p-4 md:grid-cols-[1fr_11rem_auto] md:items-start"
                >
                  <SearchCombobox
                    id={`${baseId}-p-${row.key}`}
                    label={t.searchLabel}
                    hint={row.person ? undefined : t.searchHint}
                    error={rowErrors[row.key]?.person}
                    value={row.person}
                    onSelect={(item) => update(row.key, { person: item })}
                    search={searchPeopleAction}
                    noResultsText={t.searchNoResults}
                  />
                  <FormField
                    id={`${baseId}-s-${row.key}`}
                    label={t.share}
                    hint={t.shareHint}
                    error={rowErrors[row.key]?.percent}
                  >
                    {(control) => (
                      <Input
                        {...control}
                        inputMode="decimal"
                        autoComplete="off"
                        value={row.percent}
                        onChange={(event) => update(row.key, { percent: event.target.value })}
                      />
                    )}
                  </FormField>
                  <div className="md:pt-6">
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={t.remove(row.person?.label ?? `titular ${index + 1}`)}
                      onClick={() => removeRow(row.key)}
                      className="w-full md:w-auto"
                    >
                      Quitar
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={addRow}>
              {t.add}
            </Button>
            {rows.length > 1 ? (
              <Button type="button" variant="ghost" onClick={splitEqually}>
                {t.equalSplit}
              </Button>
            ) : null}
            <Link
              href={MANAGEMENT_ROUTES.personNew}
              className="inline-flex min-h-11 items-center px-2 text-sm text-primary underline underline-offset-2"
            >
              {t.createPerson}
            </Link>
          </div>

          <div
            className={cn(
              "card flex flex-wrap items-center justify-between gap-2 p-4",
              complete ? "ring-1 ring-ok" : "ring-1 ring-warn",
            )}
          >
            <p className="text-sm font-medium">
              {t.totalLabel}: <span className="tabular-nums">{formatBp(totalBp)}</span>
            </p>
            <p
              role="status"
              className={cn("text-sm", complete ? "text-ok" : "text-warn")}
              data-testid="owners-total-status"
            >
              {status}
            </p>
          </div>

          {summaryError ? <Alert variant="error">{summaryError}</Alert> : null}

          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={discard} disabled={isPending}>
              {t.cancel}
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? t.saving : t.save}
            </Button>
          </div>
        </form>
      ) : (
        <ul className="card divide-y divide-border" aria-label={t.title}>
          {rows.map((row) => (
            <li key={row.key} className="flex flex-wrap justify-between gap-2 p-4 text-sm">
              <span className="font-medium break-words">{row.person?.label}</span>
              <span className="tabular-nums">{row.percent} %</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
