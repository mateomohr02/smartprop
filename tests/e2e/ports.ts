/**
 * Puertos de la corrida: `E2E_PORT_BASE` (la fija `run-e2e.ts` tras comprobar que los siete estan libres) + un
 * desplazamiento fijo por pieza. Con la base por defecto (4100) son los puertos de siempre. Antes eran fijos: dos
 * corridas E2E a la vez en la misma maquina (dos sesiones de agentes, o una a mano con otra en curso) compartian los
 * puertos y cada una probaba contra los servidores de la otra, con otra base de datos y otros secretos (resultados
 * mezclados, `ECONNRESET` cuando una terminaba y mataba los procesos que la otra seguia usando).
 */
const BASE = Number(process.env.E2E_PORT_BASE ?? "4100");
if (!Number.isInteger(BASE) || BASE < 1024 || BASE > 65_000)
  throw new Error(`E2E_PORT_BASE invalido: ${String(process.env.E2E_PORT_BASE)}`);

/** Desplazamientos respecto de la base (con 4100: api 4100, apiFeatures 4101, sitios 4201-4203, smartprop 4300, fakes 4400). */
export const PORT_OFFSETS = {
  api: 0,
  apiFeatures: 1,
  siteA: 101,
  siteB: 102,
  siteF: 103,
  smartprop: 200,
  fakes: 300,
} as const;

export const PORTS = {
  api: BASE + PORT_OFFSETS.api,
  siteA: BASE + PORT_OFFSETS.siteA,
  siteB: BASE + PORT_OFFSETS.siteB,
  /** Segunda API (M4-05): mismo `dist/server.js` con la fuente de features leida de un archivo. */
  apiFeatures: BASE + PORT_OFFSETS.apiFeatures,
  /** Sitio de Omega (F): modo produccion, habla con `apiFeatures`. */
  siteF: BASE + PORT_OFFSETS.siteF,
  smartprop: BASE + PORT_OFFSETS.smartprop,
  /** Servidor de fakes HTTP (infra/fakes): hoy solo se usa su Cloudinary. */
  fakes: BASE + PORT_OFFSETS.fakes,
} as const;
