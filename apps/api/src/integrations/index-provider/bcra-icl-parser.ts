import type { IndexObservation } from "@smartprop/shared";
import { jsonValueToE6, stripBom } from "./decimal.js";
import { normalizeDate } from "./dates.js";
import { IndexProviderError } from "./index-provider.js";

/**
 * Parser del ICL del BCRA (UN solo archivo por fuente, D47.4). Formato que se espera: la API de Estadisticas del BCRA
 * (`/estadisticas/v3.0/monetarias/<idVariable>`, variable del ICL), JSON:
 *
 *   v3: { "status": 200, "metadata": { "resultset": { "count": 2, "offset": 0, "limit": 1000 } },
 *         "results": [ { "idVariable": 40, "detalle": [ { "fecha": "2024-01-10", "valor": 8.99 } ] } ] }
 *   v2: { "status": 200, "results": [ { "idVariable": 40, "fecha": "2024-01-10", "valor": 8.99 } ] }
 *
 * Se eligio JSON sobre el `.xls` historico (`iclaaaa.xls`): no exige una dependencia de planillas (el binario BIFF8 no se parsea
 * a mano de forma segura) y el formato es estable y estructurado. Un `.xls` (o cualquier cuerpo que no sea ese JSON) se
 * rechaza como `invalid_response`, nunca se «adivina». El valor puede venir como numero o como texto; se convierte SIN float.
 * ICL real: dos decimales, base 30.6.20 = 1. Una respuesta vacia (`results: []`) es valida: no hay valores en ese rango.
 * HAY QUE CONFIRMAR CONTRA LA FUENTE REAL: el id de variable, la forma exacta del cuerpo y el comportamiento del rango sin datos.
 */
export interface BcraPage {
  observations: IndexObservation[];
  /** Total declarado por la fuente (v3), para paginar; `undefined` si no lo declara. */
  count: number | undefined;
  /** Cantidad de filas de ESTA pagina (con o sin valor valido). */
  rows: number;
}

function invalid(message: string): IndexProviderError {
  return new IndexProviderError("invalid_response", message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseBcraIclPage(text: string): BcraPage {
  let body: unknown;
  try {
    body = JSON.parse(stripBom(text));
  } catch {
    throw invalid("la respuesta del BCRA no es JSON");
  }
  if (!isRecord(body) || !Array.isArray(body.results)) {
    throw invalid("la respuesta del BCRA no tiene `results`");
  }
  if (body.status !== undefined && body.status !== 200) {
    throw invalid("la respuesta del BCRA trae un estado de error");
  }
  const rows: unknown[] = [];
  for (const result of body.results as unknown[]) {
    if (!isRecord(result)) throw invalid("una fila de la respuesta del BCRA no es valida");
    if (Array.isArray(result.detalle)) rows.push(...(result.detalle as unknown[]));
    else rows.push(result);
  }
  const seen = new Map<string, bigint>();
  const observations: IndexObservation[] = [];
  for (const row of rows) {
    if (!isRecord(row) || typeof row.fecha !== "string") {
      throw invalid("una fila del ICL no tiene fecha");
    }
    const valueDate = normalizeDate(row.fecha);
    const valueE6 = jsonValueToE6(row.valor);
    if (valueDate === null || valueE6 === null)
      throw invalid("una fila del ICL tiene fecha o valor invalido");
    const previous = seen.get(valueDate);
    if (previous !== undefined) {
      if (previous !== valueE6)
        throw invalid("el ICL trae dos valores distintos para un mismo dia");
      continue;
    }
    seen.set(valueDate, valueE6);
    observations.push({ series: "icl", valueDate, valueE6 });
  }
  const metadata = isRecord(body.metadata) ? body.metadata : undefined;
  const resultset = metadata && isRecord(metadata.resultset) ? metadata.resultset : undefined;
  const count =
    resultset && typeof resultset.count === "number" && Number.isInteger(resultset.count)
      ? resultset.count
      : undefined;
  return { observations, count, rows: rows.length };
}
