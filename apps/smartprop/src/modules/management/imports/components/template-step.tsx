import { IMPORT_SHEET_SPECS } from "@smartprop/shared";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { templateHref } from "../lib/paths";
import { IMPORT_MESSAGES } from "../messages";

/**
 * Paso 1 de G14: bajar la plantilla (CSV o Excel) y saber que lleva cada hoja. El aviso de las filas de ejemplo va antes de
 * los botones: es lo que mas se olvida y lo que mas arruina una importacion. Las descargas son enlaces comunes a la ruta
 * autenticada del panel (la API arma el archivo): bajan sin JavaScript.
 */
export function TemplateStep() {
  const t = IMPORT_MESSAGES.template;
  return (
    <section aria-labelledby="importar-plantilla" className="card space-y-4 p-4 md:p-5">
      <div className="space-y-1">
        <h2 id="importar-plantilla" className="font-display text-lg font-semibold">
          {t.title}
        </h2>
        <p className="text-sm text-muted-foreground">{t.intro}</p>
      </div>

      <ul aria-label={t.sheetsLabel} className="divide-y divide-border">
        {IMPORT_SHEET_SPECS.map((spec) => (
          <li
            key={spec.sheet}
            className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-baseline sm:gap-4"
          >
            <p className="shrink-0 text-sm font-medium sm:w-44">{spec.label}</p>
            <p className="min-w-0 flex-1 text-sm text-muted-foreground">{spec.description}</p>
            <p className="shrink-0 text-xs text-muted-foreground tabular-nums sm:w-24 sm:text-right">
              {t.columns(spec.columns.length)}
            </p>
          </li>
        ))}
      </ul>

      <Alert variant="warning" role="note" className="space-y-0.5">
        <p className="font-semibold">{t.sampleWarning.title}</p>
        <p>{t.sampleWarning.text}</p>
      </Alert>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <a
            href={templateHref("xlsx")}
            download
            className={cn(buttonVariants({ variant: "default" }), "w-full")}
          >
            {t.xlsx}
          </a>
          <p className="text-xs text-muted-foreground">{t.xlsxHint}</p>
        </div>
        <div className="space-y-1">
          <a
            href={templateHref("csv")}
            download
            className={cn(buttonVariants({ variant: "outline" }), "w-full")}
          >
            {t.csv}
          </a>
          <p className="text-xs text-muted-foreground">{t.csvHint}</p>
        </div>
      </div>
    </section>
  );
}
