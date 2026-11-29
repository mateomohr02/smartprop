import { IMPORT_SHEETS, IMPORT_TEMPLATE, type ImportJobDto } from "@smartprop/shared";
import { IMPORT_MESSAGES } from "../messages";
import { sheetsWithRows } from "../lib/summary";

const num = (n: number) => n.toLocaleString("es-AR");

/**
 * Resumen por hoja de la vista previa: filas, validas y con error. Solo las hojas con filas; las vacias se nombran aparte.
 * Las cifras van a la derecha y tabulares. En el celular cada hoja pasa a tarjeta apilada (`stack-table`): sin scroll horizontal.
 */
export function SheetSummaryTable({ job }: { job: ImportJobDto }) {
  const t = IMPORT_MESSAGES.preview.summary;
  const rows = sheetsWithRows(job);
  const empty = IMPORT_SHEETS.filter((sheet) => job.summary.sheets[sheet].total === 0).map(
    (sheet) => IMPORT_TEMPLATE[sheet].label,
  );
  return (
    <section aria-labelledby="importar-resumen" className="space-y-2">
      <h3 id="importar-resumen" className="text-sm font-semibold">
        {t.title}
      </h3>
      <div className="stack-wrap card overflow-hidden">
        <table className="stack-table w-full border-collapse text-left text-sm">
          <caption className="sr-only">{t.title}</caption>
          <thead className="text-xs font-medium text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                {t.sheet}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t.total}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t.valid}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t.error}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ sheet, counts }) => (
              <tr key={sheet} className="border-t border-border align-baseline">
                <th scope="row" className="px-3 py-2.5 font-medium">
                  {IMPORT_TEMPLATE[sheet].label}
                </th>
                <td className="px-3 py-2.5 text-right tabular-nums" data-label={t.total}>
                  {num(counts.total)}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums" data-label={t.valid}>
                  {num(counts.valid)}
                </td>
                <td
                  className={
                    counts.error > 0
                      ? "px-3 py-2.5 text-right font-semibold text-err tabular-nums"
                      : "px-3 py-2.5 text-right tabular-nums"
                  }
                  data-label={t.error}
                >
                  {num(counts.error)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {empty.length > 0 ? (
        <p className="text-xs text-muted-foreground">{t.empty(empty.join(", "))}</p>
      ) : null}
    </section>
  );
}
