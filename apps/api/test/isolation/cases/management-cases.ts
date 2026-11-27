import type { RouteCase } from "../engine/cases.js";

/**
 * GESTION (D47, GM1-04): SEC-01 con las rutas REALES de `/api/v1/management`. El mundo de aislamiento habilita todas las
 * features (incluida `management`) y siembra los ajustes de A y B. El motor pide cada ruta con un usuario de A: la edicion
 * solo cambia los ajustes de A (la suite verifica que B no cambio) y ninguna respuesta contiene datos de B. La cobertura
 * completa del hito (SEC-19, SEC-20, SEC-35 sobre el libro) la agrega GM1-05; los nuevos modulos de gestion suman aca sus rutas.
 */
export const MANAGEMENT_CASES: Record<string, RouteCase> = {
  "GET /api/v1/management/settings": { kind: "panel", ownStatus: [200] },
  "PUT /api/v1/management/settings": {
    kind: "panel",
    body: { receiptPointOfSale: 2 },
    ownStatus: [200],
  },
};
