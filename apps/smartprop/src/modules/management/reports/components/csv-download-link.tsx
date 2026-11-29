import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { REPORT_MESSAGES } from "../messages";

export interface CsvDownloadLinkProps {
  /** Enlace a la ruta de descarga (ya con el basePath). */
  href: string;
  /** Nombre del reporte: el texto visible del enlace lo nombra («Descargar Morosidad en CSV»). */
  report: string;
}

/**
 * Descarga del CSV de un reporte. Es un enlace comun a la ruta autenticada del panel (la API arma el archivo, con las
 * celdas ya neutralizadas): el navegador baja el archivo sin JavaScript. No es un `next/link` a proposito: una ruta de
 * descarga no se navega ni se precarga. Sin `aria-label`: el nombre accesible es el texto visible, que ya dice de que reporte
 * se trata (un nombre distinto del visible rompe el control por voz y falla `label-content-name-mismatch`).
 */
export function CsvDownloadLink({ href, report }: CsvDownloadLinkProps) {
  return (
    <div className="space-y-1">
      <a href={href} download className={cn(buttonVariants({ variant: "outline" }))}>
        {REPORT_MESSAGES.csv.downloadFor(report)}
      </a>
      <p className="text-xs text-muted-foreground">{REPORT_MESSAGES.csv.hint}</p>
    </div>
  );
}
