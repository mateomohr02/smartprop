import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { BASE_PATH } from "@/config/routes";
import { REPORTS_DOWNLOAD_ROUTE, ledgerRangeProblem } from "../lib/report-query";
import { REPORT_MESSAGES } from "../messages";

const t = REPORT_MESSAGES.ledger;

export interface LedgerExportFormProps {
  from: string;
  to: string;
  /** Se muestra el problema del rango (cuando la URL ya trae fechas, p. ej. al volver de una descarga rechazada). */
  showProblem: boolean;
}

/**
 * Libro diario (solo existe en CSV). Es un formulario GET a la ruta de descarga: las fechas viajan en la URL y el
 * navegador baja el archivo sin JavaScript. El rango se valida con el mismo schema que la API (hasta 366 dias, 422
 * `VALIDATION_ERROR` si se excede): si no es valido, la ruta vuelve aca con el aviso y no se llama a la API.
 */
export function LedgerExportForm({ from, to, showProblem }: LedgerExportFormProps) {
  const problem = showProblem ? ledgerRangeProblem(from, to) : null;
  const message =
    problem === null
      ? undefined
      : problem === "missing" || problem === "invalid"
        ? t.rangeMissing
        : problem;
  return (
    <form
      method="get"
      action={`${BASE_PATH}${REPORTS_DOWNLOAD_ROUTE}`}
      aria-label={t.formLabel}
      className="space-y-3"
    >
      <input type="hidden" name="reporte" value="libro" />
      <div className="flex flex-wrap items-start gap-3">
        <FormField id="libro-desde" label={t.from} className="w-full sm:w-44">
          {(control) => (
            <Input {...control} type="date" name="desde" defaultValue={from} required />
          )}
        </FormField>
        <FormField id="libro-hasta" label={t.to} className="w-full sm:w-44">
          {(control) => <Input {...control} type="date" name="hasta" defaultValue={to} required />}
        </FormField>
      </div>
      <p className="text-xs text-muted-foreground">
        {t.maxRange} {t.limitHint}
      </p>
      {message ? <Alert variant="warning">{message}</Alert> : null}
      <Button type="submit">{t.download}</Button>
    </form>
  );
}
