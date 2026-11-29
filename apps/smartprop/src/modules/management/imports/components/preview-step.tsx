"use client";

import type { ImportJobDto, OpeningBalanceDto } from "@smartprop/shared";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { StateCard } from "@/components/ui/state-card";
import { formatInstantDay } from "@/modules/management/shared/lib/dates";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import {
  cancelImportAction,
  confirmImportAction,
  getImportJobAction,
} from "../actions/imports.actions";
import { totals } from "../lib/summary";
import { IMPORT_MESSAGES, confirmFailureText } from "../messages";
import { OpeningBalances } from "./opening-balances";
import { RowErrors } from "./row-errors";
import { SheetSummaryTable } from "./sheet-summary-table";

export interface PreviewStepProps {
  job: ImportJobDto;
  /** Saldos iniciales de la subida; `null` si se volvio a la importacion recargando (solo la subida los devuelve). */
  opening: readonly OpeningBalanceDto[] | null;
  timeZone: string | undefined;
  /** La importacion paso a otro estado (confirmada, cancelada o vencida): la pantalla sigue en el resultado. */
  onSettled: (job: ImportJobDto) => void;
}

/**
 * Paso 3 de G14: la vista previa. Nada se cargo todavia. Con filas con error, la unica forma de seguir es la decision explicita
 * de omitirlas (`skipInvalidRows`, L20-10/L20-11): el boton lo dice y el dialogo de confirmacion repite cuantas filas entran y
 * cuantas se dejan afuera. Confirmar escribe en el libro, por eso siempre pasa por el dialogo. La API decide: un 409
 * `IMPORT_HAS_ERRORS` o `IMPORT_EXPIRED` se explica y se vuelve a leer el estado.
 */
export function PreviewStep({ job, opening, timeZone, onSettled }: PreviewStepProps) {
  const t = IMPORT_MESSAGES.preview;
  const c = IMPORT_MESSAGES.confirm;
  const sum = totals(job);
  const hasErrors = sum.error > 0;
  const nothingToImport = sum.valid === 0;
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = confirming || cancelling;

  async function confirm() {
    setConfirming(true);
    setProblem(null);
    const result = await confirmImportAction(job.id, hasErrors);
    setConfirming(false);
    setOpen(false);
    if (result.ok) {
      onSettled(result.data);
      return;
    }
    if (result.code === "IMPORT_EXPIRED") {
      // Vencio mientras se miraba: se vuelve a leer el estado y la pantalla pasa al resultado.
      const fresh = await getImportJobAction(job.id);
      if (fresh.ok) {
        onSettled(fresh.data);
        return;
      }
    }
    setProblem(confirmFailureText(result.kind, result.code, result.message));
  }

  async function cancel() {
    setCancelling(true);
    setProblem(null);
    const result = await cancelImportAction(job.id);
    setCancelling(false);
    if (result.ok) onSettled(result.data);
    else setProblem(t.cancelFailed);
  }

  return (
    <section aria-labelledby="importar-vista-previa" className="space-y-5">
      <div className="space-y-1">
        <h2 id="importar-vista-previa" className="font-display text-lg font-semibold">
          {t.title}
        </h2>
        <p className="text-sm font-medium">{t.lead(sum.total, sum.valid, sum.error)}</p>
        <p className="text-sm text-muted-foreground">
          {`${t.notLoadedYet} ${t.expires(formatInstantDay(job.expiresAt, timeZone))}`}
        </p>
      </div>

      <SheetSummaryTable job={job} />

      {opening ? (
        <OpeningBalances items={opening} />
      ) : (
        <p className="text-xs text-muted-foreground">{t.opening.noPreview}</p>
      )}

      {hasErrors ? <RowErrors job={job} /> : null}

      {nothingToImport ? (
        <StateCard
          tone="warn"
          icon={<NavIcon name="alert" className="size-7" />}
          title={t.nothingValid.title}
        >
          {t.nothingValid.text}
        </StateCard>
      ) : null}

      {problem ? <Alert variant="error">{problem}</Alert> : null}

      <div className="space-y-2 border-t border-border pt-4">
        {hasErrors && !nothingToImport ? (
          <p className="text-sm text-muted-foreground">{t.skipNote(sum.error)}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {nothingToImport ? null : (
            <Button type="button" disabled={busy} onClick={() => setOpen(true)}>
              {hasErrors ? t.confirmSkipping : t.confirm}
            </Button>
          )}
          <Button
            type="button"
            variant={nothingToImport ? "default" : "ghost"}
            disabled={busy}
            onClick={() => void cancel()}
          >
            {cancelling ? t.cancelling : t.cancel}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={open}
        title={c.title}
        confirmLabel={confirming ? c.working : c.confirm}
        cancelLabel={c.cancel}
        pending={confirming}
        onConfirm={() => void confirm()}
        onCancel={() => setOpen(false)}
      >
        <div className="space-y-2">
          <p className="text-foreground">
            {hasErrors ? c.textSkipping(sum.valid, sum.error) : c.textClean(sum.valid)}
          </p>
          <p>{c.permanent}</p>
        </div>
      </ConfirmDialog>
    </section>
  );
}
