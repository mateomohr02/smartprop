"use client";

import {
  IMPORT_TEMPLATE,
  importColumnHeader,
  type ImportJobDto,
  type ImportRowListDto,
  type ImportSheet,
} from "@smartprop/shared";
import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { StateCard } from "@/components/ui/state-card";
import { listImportRowErrorsAction } from "../actions/imports.actions";
import { SHARED_MESSAGES } from "@/modules/management/shared/messages";
import { sheetsWithErrors } from "../lib/summary";
import { IMPORT_MESSAGES } from "../messages";

type Loaded =
  { status: "loading" } | { status: "failed" } | { status: "ok"; data: ImportRowListDto };

/**
 * Errores de las filas, una hoja por vez y paginados. La API devuelve, por fila, el campo, el codigo y el texto fijo del
 * codigo: nunca el valor de la celda (SEC-30), asi que aca tampoco se muestra ni se pide. El campo se traduce al encabezado de
 * la plantilla. Cada pedido pasa por una Server Action; una respuesta vieja nunca pisa a una mas nueva.
 */
export function RowErrors({ job }: { job: ImportJobDto }) {
  const t = IMPORT_MESSAGES.preview.errors;
  const pg = SHARED_MESSAGES.pagination;
  const sheets = sheetsWithErrors(job);
  const [sheet, setSheet] = useState<ImportSheet | null>(sheets[0]?.sheet ?? null);
  const [page, setPage] = useState(1);
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const ticket = useRef(0);

  async function fetchRows(targetSheet: ImportSheet | null, targetPage: number) {
    const mine = ++ticket.current;
    const result = await listImportRowErrorsAction({
      importId: job.id,
      sheet: targetSheet ?? undefined,
      page: targetPage,
    });
    if (mine !== ticket.current) return;
    setLoaded(result.ok ? { status: "ok", data: result.data } : { status: "failed" });
  }

  /** Cada cambio de hoja, de pagina o un reintento muestra «cargando» y vuelve a pedir. */
  function reload(targetSheet: ImportSheet | null, targetPage: number) {
    setLoaded({ status: "loading" });
    void fetchRows(targetSheet, targetPage);
  }

  useEffect(() => {
    // Primera carga: arranca en «cargando» (estado inicial), asi que no hay nada que mostrar antes de pedir.
    void fetchRows(sheet, 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function chooseSheet(next: ImportSheet) {
    if (next === sheet) return;
    setSheet(next);
    setPage(1);
    reload(next, 1);
  }

  function goTo(next: number) {
    setPage(next);
    reload(sheet, next);
  }

  const items = loaded.status === "ok" ? loaded.data.items : [];
  const flat = items.flatMap((row) =>
    row.errors.map((error, index) => ({
      key: `${row.id}-${index}`,
      sheet: row.sheet,
      rowNo: row.rowNo,
      column: importColumnHeader(row.sheet, error.field) ?? error.field,
      message: error.message,
    })),
  );
  const totalPages = loaded.status === "ok" ? loaded.data.totalPages : 1;

  return (
    <section aria-labelledby="importar-errores" className="space-y-3">
      <div className="space-y-0.5">
        <h3 id="importar-errores" className="text-sm font-semibold">
          {t.title}
        </h3>
        <p className="text-xs text-muted-foreground">{t.intro}</p>
      </div>

      {sheets.length > 1 ? (
        <div role="group" aria-label={t.sheetsLabel} className="flex flex-wrap gap-2">
          {sheets.map(({ sheet: key, counts }) => (
            <button
              key={key}
              type="button"
              className="chip"
              aria-pressed={key === sheet}
              onClick={() => chooseSheet(key)}
            >
              {`${IMPORT_TEMPLATE[key].label} (${counts.error})`}
            </button>
          ))}
        </div>
      ) : null}

      {loaded.status === "loading" ? (
        <p role="status" className="card px-4 py-6 text-sm text-muted-foreground">
          {t.loading}
        </p>
      ) : null}

      {loaded.status === "failed" ? (
        <Alert variant="error" className="flex flex-wrap items-center justify-between gap-2">
          <span>{t.loadFailed}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => reload(sheet, page)}>
            {t.retry}
          </Button>
        </Alert>
      ) : null}

      {loaded.status === "ok" && flat.length === 0 ? <StateCard title={t.none} /> : null}

      {loaded.status === "ok" && flat.length > 0 ? (
        <>
          <div className="stack-wrap card overflow-hidden">
            <table className="stack-table w-full border-collapse text-left text-sm">
              <caption className="sr-only">
                {sheet ? `${t.table}: ${IMPORT_TEMPLATE[sheet].label}` : t.table}
              </caption>
              <thead className="text-xs font-medium text-muted-foreground">
                <tr>
                  <th scope="col" className="w-20 px-3 py-2 text-right font-medium">
                    {t.row}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.column}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {t.problem}
                  </th>
                </tr>
              </thead>
              <tbody>
                {flat.map((error) => (
                  <tr key={error.key} className="border-t border-border align-baseline">
                    <th
                      scope="row"
                      className="px-3 py-2.5 text-left font-medium tabular-nums min-[1180px]:text-right"
                    >
                      <span className="min-[1180px]:sr-only">{`${t.row} `}</span>
                      {error.rowNo}
                    </th>
                    <td className="px-3 py-2.5 font-mono text-xs break-all" data-label={t.column}>
                      {error.column}
                    </td>
                    <td className="px-3 py-2.5 break-words" data-label={t.problem}>
                      {error.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">{t.rowHelp}</p>
        </>
      ) : null}

      {loaded.status === "ok" && loaded.data.totalPages > 1 ? (
        <nav aria-label={pg.label} className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            {`${t.count(loaded.data.total)} · `}
            <span aria-live="polite">{pg.page(page, totalPages)}</span>
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => goTo(page - 1)}
            >
              {pg.previous}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => goTo(page + 1)}
            >
              {pg.next}
            </Button>
          </div>
        </nav>
      ) : null}
    </section>
  );
}
