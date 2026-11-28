import { BOM } from "./decimal.js";

/**
 * Muestras de las dos fuentes para las pruebas de los parsers. Reproducen la FORMA documentada de cada fuente (API de Estadisticas
 * del BCRA v3/v2 y CSV de la API de Series de Tiempo de datos.gob.ar); los numeros son ilustrativos. NO son capturas de las
 * fuentes reales (los tests no usan red): hay que contrastarlas contra una respuesta real antes de produccion (ver informe GM3-03).
 */

/** BCRA v3: ICL con `detalle`, un dia de fin de semana incluido. */
export const BCRA_V3_SAMPLE = JSON.stringify({
  status: 200,
  metadata: { resultset: { count: 5, offset: 0, limit: 1000 } },
  results: [
    {
      idVariable: 40,
      detalle: [
        { fecha: "2024-02-29", valor: 8.1 },
        { fecha: "2024-03-01", valor: 8.12 },
        { fecha: "2024-03-02", valor: 8.13 },
        { fecha: "2024-03-03", valor: 8.1456 },
        { fecha: "2024-03-04", valor: "8,16" },
      ],
    },
  ],
});

/** BCRA v2: filas planas en `results`. */
export const BCRA_V2_SAMPLE = JSON.stringify({
  status: 200,
  results: [
    { idVariable: 40, fecha: "2024-03-01", valor: 8.12 },
    { idVariable: 40, fecha: "2024-03-02", valor: 8.13 },
  ],
});

/** Estado de error con cuerpo JSON de error (sin `results`). */
export const BCRA_ERROR_SAMPLE = JSON.stringify({
  status: 400,
  errorMessages: ["Parametro invalido"],
});

/** Cabecera de un `.xls` (OLE2): el formato historico del BCRA, que NO se soporta. */
export const XLS_MAGIC = "ÐÏ\u0011à¡±\u001aá";

/** INDEC / datos.gob.ar: CSV de la serie del nivel general. */
export const INDEC_CSV_SAMPLE = [
  "indice_tiempo,ipc_nivel_general_nacional",
  "2023-12-01,3533.19",
  "2024-01-01,4047.8",
  "2024-02-01,4504.99",
  "2024-03-01,4912.7001",
  "",
].join("\n");

/** Mismo contenido con BOM, CRLF y, al final, un mes todavia sin publicar. */
export const INDEC_CSV_BOM_CRLF = `${BOM}indice_tiempo,ipc_nivel_general_nacional\r\n2024-01-01,4047.8\r\n2024-02-01,4504.99\r\n2024-03-01,\r\n`;

/** Variante regional: `;` y coma decimal, con comillas y fechas `DD/MM/YYYY`. */
export const INDEC_CSV_SEMICOLON = [
  '"Periodo";"Nivel general"',
  '"01/01/2024";"4.047,80"',
  '"01/02/2024";"4504,99"',
  "",
].join("\n");
