/**
 * Rutas de la parte 2 de G10 (traspasos y cobertura). Viven aca y no en `shared/routes.ts` para no pisar el trabajo en
 * paralelo de otras pantallas; sin el basePath: Next lo agrega solo.
 */
export const CASH_BOX_PATH = "/panel/gestion/caja";
export const CASH_TRANSFERS_PATH = `${CASH_BOX_PATH}/traspasos`;
export const CASH_COVERAGE_PATH = `${CASH_BOX_PATH}/cobertura`;

/** Lista de traspasos con su filtro de fechas y pagina en la URL (`desde`, `hasta`, `pagina`). */
export function transferListHref(filters: { from: string; to: string }, page = 1): string {
  const params = new URLSearchParams();
  if (filters.from) params.set("desde", filters.from);
  if (filters.to) params.set("hasta", filters.to);
  if (page > 1) params.set("pagina", String(page));
  const text = params.toString();
  return `${CASH_TRANSFERS_PATH}${text ? `?${text}` : ""}`;
}
