"use client";

import { IMPORT_TEMPLATE, type ImportJobDto } from "@smartprop/shared";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { cn } from "@/lib/utils";
import { MANAGEMENT_ROUTES } from "@/modules/management/shared/routes";
import { NavIcon } from "@/modules/shell/components/nav-icons";
import { getImportJobAction } from "../actions/imports.actions";
import { isInProgress, sheetsWithRows, totals } from "../lib/summary";
import { IMPORT_MESSAGES, failureMessage } from "../messages";

export interface ResultStepProps {
  job: ImportJobDto;
  /** Volver al principio para subir otra planilla. */
  onRestart: () => void;
  /** El sondeo trajo un estado nuevo. */
  onUpdate: (job: ImportJobDto) => void;
}

const FIRST_DELAY_MS = 1_500;
const MAX_DELAY_MS = 5_000;
const SLOW_AFTER_MS = 120_000;
const GIVE_UP_AFTER_MS = 15 * 60_000;
const MAX_FAILURES_IN_A_ROW = 3;

const NEXT_LINKS = [
  { sheet: "people", href: MANAGEMENT_ROUTES.people, label: IMPORT_MESSAGES.result.links.people },
  {
    sheet: "properties",
    href: MANAGEMENT_ROUTES.properties,
    label: IMPORT_MESSAGES.result.links.properties,
  },
  {
    sheet: "contracts",
    href: MANAGEMENT_ROUTES.contracts,
    label: IMPORT_MESSAGES.result.links.contracts,
  },
] as const;

const num = (n: number) => n.toLocaleString("es-AR");

/**
 * Paso 4 de G14: el resultado. Con la importacion `confirmed` o `running` pregunta el estado cada 1,5 s y se va espaciando hasta
 * 5 s; deja de preguntar al terminar, tras 3 fallos seguidos o a los 15 minutos (queda el boton para mirar a mano). La
 * aplicacion es del worker y es todo o nada: `failed` explica por que con el texto fijo de su codigo, sin datos personales.
 */
export function ResultStep({ job, onRestart, onUpdate }: ResultStepProps) {
  const t = IMPORT_MESSAGES.result;
  const [slow, setSlow] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [checking, setChecking] = useState(false);
  const onUpdateRef = useRef(onUpdate);
  useEffect(() => {
    onUpdateRef.current = onUpdate;
  });

  const jobId = job.id;
  const running = isInProgress(job);
  useEffect(() => {
    if (!running) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startedAt = Date.now();
    let attempt = 0;
    let failures = 0;

    const schedule = () => {
      const elapsed = Date.now() - startedAt;
      if (elapsed > GIVE_UP_AFTER_MS) {
        setStalled(true);
        return;
      }
      const delay = Math.min(FIRST_DELAY_MS + attempt * 500, MAX_DELAY_MS);
      timer = setTimeout(() => void tick(), delay);
    };
    const tick = async () => {
      attempt += 1;
      const result = await getImportJobAction(jobId);
      if (!alive) return;
      if (result.ok) {
        failures = 0;
        setStalled(false);
        onUpdateRef.current(result.data);
        if (!isInProgress(result.data)) return;
      } else {
        failures += 1;
        if (failures >= MAX_FAILURES_IN_A_ROW) {
          setStalled(true);
          return;
        }
      }
      if (Date.now() - startedAt > SLOW_AFTER_MS) setSlow(true);
      schedule();
    };
    schedule();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [jobId, running]);

  async function checkNow() {
    setChecking(true);
    const result = await getImportJobAction(jobId);
    setChecking(false);
    if (result.ok) {
      setStalled(false);
      onUpdateRef.current(result.data);
    }
  }

  if (running) {
    return (
      <section aria-labelledby="importar-resultado" className="space-y-3">
        <div role="status" className="card flex flex-col items-center px-5 py-8 text-center">
          <span
            aria-hidden="true"
            className="mb-4 size-10 animate-spin rounded-full border-4 border-primary-soft border-t-primary motion-reduce:animate-none"
          />
          <h2 id="importar-resultado" className="font-display text-lg font-semibold">
            {t.running.title}
          </h2>
          <p className="mt-1 max-w-prose text-sm text-muted-foreground">{t.running.text}</p>
          {slow ? <p className="mt-2 max-w-prose text-sm">{t.running.slow}</p> : null}
        </div>
        {stalled ? <Alert variant="warning">{t.running.checkFailed}</Alert> : null}
        {stalled || slow ? (
          <Button
            type="button"
            variant="outline"
            disabled={checking}
            onClick={() => void checkNow()}
          >
            {t.running.refresh}
          </Button>
        ) : null}
      </section>
    );
  }

  if (job.status === "completed") return <CompletedResult job={job} onRestart={onRestart} />;

  if (job.status === "failed") {
    return (
      <section aria-labelledby="importar-resultado">
        <StateCard
          role="alert"
          tone="error"
          titleAs="h2"
          titleId="importar-resultado"
          icon={<NavIcon name="alert" className="size-7" />}
          title={t.failed.title}
          action={<Button onClick={onRestart}>{t.failed.again}</Button>}
        >
          {failureMessage(job.failureCode)}
        </StateCard>
      </section>
    );
  }

  const expired = job.status === "expired";
  const copy = expired ? t.expired : t.cancelled;
  return (
    <section aria-labelledby="importar-resultado">
      <StateCard
        titleAs="h2"
        titleId="importar-resultado"
        icon={<NavIcon name={expired ? "clock" : "close"} className="size-7" />}
        title={copy.title}
        action={<Button onClick={onRestart}>{copy.again}</Button>}
      >
        {copy.text}
      </StateCard>
    </section>
  );
}

function CompletedResult({ job, onRestart }: { job: ImportJobDto; onRestart: () => void }) {
  const t = IMPORT_MESSAGES.result.completed;
  const sum = totals(job);
  const rows = sheetsWithRows(job);
  return (
    <section aria-labelledby="importar-resultado" className="space-y-4">
      <div role="status" className="card space-y-1 p-4 md:p-5">
        <h2 id="importar-resultado" className="font-display text-lg font-semibold text-ok">
          {t.title}
        </h2>
        <p className="text-sm font-medium">{t.text(sum.applied)}</p>
        {sum.skipped > 0 ? (
          <p className="text-sm text-muted-foreground">{t.skipped(sum.skipped)}</p>
        ) : null}
      </div>

      <div className="stack-wrap card overflow-hidden">
        <table className="stack-table w-full border-collapse text-left text-sm">
          <caption className="sr-only">{IMPORT_MESSAGES.result.title}</caption>
          <thead className="text-xs font-medium text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                {t.sheet}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t.applied}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t.omitted}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ sheet, counts }) => (
              <tr key={sheet} className="border-t border-border align-baseline">
                <th scope="row" className="px-3 py-2.5 font-medium">
                  {IMPORT_TEMPLATE[sheet].label}
                </th>
                <td className="px-3 py-2.5 text-right tabular-nums" data-label={t.applied}>
                  {num(counts.applied)}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums" data-label={t.omitted}>
                  {num(counts.skipped)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <nav aria-label={t.next} className="flex flex-wrap items-center gap-2">
        {NEXT_LINKS.filter((link) => job.summary.sheets[link.sheet].applied > 0).map((link) => (
          <Link
            key={link.sheet}
            href={link.href}
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            {link.label}
          </Link>
        ))}
        <Button type="button" variant="ghost" onClick={onRestart}>
          {IMPORT_MESSAGES.result.cancelled.again}
        </Button>
      </nav>
    </section>
  );
}
