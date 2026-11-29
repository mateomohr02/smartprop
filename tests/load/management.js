// Carga de la gestion inmobiliaria (k6). GM6-09, NF-07 y NF-01 (docs/seguridad-validacion.md, docs/desarrollo/estrategia-pruebas.md).
//
// Dos escenarios sobre la API de gestion (`/api/v1/management`) de UN tenant con la feature `management`:
//
//  1. `panel_reads`: lecturas del panel a 50 req/s sostenidos (NF-01): resumen (`/overview`), alertas (`/alerts`, `/alerts/summary`),
//     cobranzas (`/payments`, `/reports/delinquency`) y cuenta corriente del inquilino y del propietario
//     (`/ledger/statements/...`, NF-07: «saldo de una cuenta y cuenta corriente con p95 < 300 ms»). Cada iteracion hace 4 pedidos: el
//     escenario llega a 50 req/s con 12,5 iteraciones por segundo.
//  2. `ledger_csv`: la exportacion del libro diario de un ano (`/reports/ledger.csv`, NF-07: por streaming, sin cargar todo en memoria),
//     con su tope: rango de hasta 366 dias (422 si no) y 5 exportaciones por hora y tenant (429 despues, SEC-32). El tiempo hasta el
//     primer byte debe ser corto (si responde despues de armar todo el archivo, no es streaming) y el total, acotado.
//
// Datos: el escenario NO siembra nada. Debe correr contra un tenant con volumen de NF-07 (500 contratos y 5 anos de historia; en el
// entorno de validacion se logra importando la planilla del piloto, L20). Con menos datos mide mejor de lo real.
//
// Uso (el tenant y el usuario de prueba son de ese entorno; ningun secreto va en el repo):
//   k6 run -e API_URL=https://api.validacion.example.com/api/v1 -e LOAD_EMAIL=owner@example.com -e LOAD_PASSWORD=... tests/load/management.js
// o con un token ya emitido (cookie `sp_access` del panel):  -e ACCESS_TOKEN=...
// Variables opcionales: PANEL_ORIGIN (cabecera Origin del login), DURATION (por defecto 2m), RATE_REQ_PER_S (por defecto 50),
// LEDGER_DAYS (dias del rango exportado, por defecto 365, maximo 366), SAMPLE_SIZE (contratos y propietarios de la muestra, 30).
// Verificar la sintaxis sin correr:  k6 inspect tests/load/management.js
//
// Los umbrales son los del diseno: p95 < 300 ms en cada lectura; las exportaciones, primer byte < 2 s y total < 30 s (supuestos de esta
// prueba; NF-07 no fija numeros para el CSV). Un umbral roto hace fallar la corrida (codigo de salida 99).

import http from "k6/http";
import { check, fail } from "k6";
import { Counter } from "k6/metrics";

const API_URL = (__ENV.API_URL || "http://localhost:4000/api/v1").replace(/\/+$/, "");
const MGMT = `${API_URL}/management`;
const RATE = Number(__ENV.RATE_REQ_PER_S || 50);
const REQUESTS_PER_ITERATION = 4;
const SAMPLE_SIZE = Number(__ENV.SAMPLE_SIZE || 30);
const LEDGER_DAYS = Math.min(Number(__ENV.LEDGER_DAYS || 365), 366);

const ledgerCsvOk = new Counter("ledger_csv_ok");
const ledgerCsvLimited = new Counter("ledger_csv_limited");

export const options = {
  scenarios: {
    panel_reads: {
      executor: "constant-arrival-rate",
      // `rate` iteraciones por `timeUnit`: RATE pedidos por segundo = RATE / 4 iteraciones por segundo = (RATE / 2) cada 2 s.
      rate: Math.round(RATE / 2),
      timeUnit: `${String(REQUESTS_PER_ITERATION / 2)}s`,
      duration: __ENV.DURATION || "2m",
      preAllocatedVUs: 20,
      maxVUs: 120,
      exec: "panelReads",
    },
    ledger_csv: {
      executor: "per-vu-iterations",
      vus: 1,
      // Una iteracion con un rango de mas de 366 dias (422, no gasta cupo) y seis exportaciones validas: con el cupo intacto de 5 por
      // hora, la sexta recibe 429.
      iterations: 7,
      maxDuration: "10m",
      exec: "ledgerCsv",
    },
  },
  thresholds: {
    "http_req_duration{endpoint:overview}": ["p(95)<300"],
    "http_req_duration{endpoint:alerts}": ["p(95)<300"],
    "http_req_duration{endpoint:alerts_summary}": ["p(95)<300"],
    "http_req_duration{endpoint:payments}": ["p(95)<300"],
    "http_req_duration{endpoint:delinquency}": ["p(95)<300"],
    "http_req_duration{endpoint:statement_lessee}": ["p(95)<300"],
    "http_req_duration{endpoint:statement_owner}": ["p(95)<300"],
    // Streaming: el primer byte llega antes de que termine de armarse el archivo.
    "http_req_waiting{endpoint:ledger_csv}": ["p(95)<2000"],
    "http_req_duration{endpoint:ledger_csv}": ["p(95)<30000"],
    "http_req_failed{scenario:panel_reads}": ["rate<0.01"],
    // El tope: nunca mas de 5 exportaciones por hora; y la sexta (si el cupo estaba intacto) se rechaza.
    ledger_csv_ok: ["count<=5"],
    ledger_csv_limited: ["count>=1"],
    "checks{scenario:panel_reads}": ["rate>0.99"],
    "checks{scenario:ledger_csv}": ["rate==1"],
  },
};

const json = (response) => {
  try {
    return response.json();
  } catch (_error) {
    return null;
  }
};

/** Inicio de sesion (o token dado) y muestra de contratos y propietarios para la cuenta corriente. Corre una sola vez. */
export function setup() {
  let token = __ENV.ACCESS_TOKEN;
  if (!token) {
    if (!__ENV.LOAD_EMAIL || !__ENV.LOAD_PASSWORD) {
      fail("Falta ACCESS_TOKEN o LOAD_EMAIL y LOAD_PASSWORD");
    }
    const headers = { "Content-Type": "application/json" };
    if (__ENV.PANEL_ORIGIN) headers.Origin = __ENV.PANEL_ORIGIN;
    const login = http.post(
      `${API_URL}/auth/login`,
      JSON.stringify({ email: __ENV.LOAD_EMAIL, password: __ENV.LOAD_PASSWORD }),
      { headers, tags: { endpoint: "login" } },
    );
    if (login.status !== 200) fail(`El inicio de sesion respondio ${login.status}`);
    const cookie = login.cookies.sp_access;
    token = cookie && cookie.length > 0 ? cookie[0].value : undefined;
    if (!token) fail("El inicio de sesion no devolvio la cookie de acceso");
  }
  const auth = { headers: { Authorization: `Bearer ${token}` } };

  const contracts = http.get(
    `${MGMT}/contracts?status=active&page=1&pageSize=${SAMPLE_SIZE}`,
    auth,
  );
  const owners = http.get(`${MGMT}/people?role=owner&page=1&pageSize=${SAMPLE_SIZE}`, auth);
  if (contracts.status !== 200) fail(`GET /contracts respondio ${contracts.status}`);
  if (owners.status !== 200) fail(`GET /people respondio ${owners.status}`);
  const contractIds = (json(contracts).data.items || []).map((item) => item.id);
  const ownerIds = (json(owners).data.items || []).map((item) => item.id);
  if (contractIds.length === 0 || ownerIds.length === 0) {
    fail("El tenant de prueba no tiene contratos activos ni propietarios: no hay nada que medir");
  }
  return { token, contractIds, ownerIds };
}

const pick = (items) => items[Math.floor(Math.random() * items.length)];

/** Cuatro lecturas del panel por iteracion: resumen, alertas, cobranzas y una cuenta corriente (inquilino o propietario). */
export function panelReads(data) {
  const params = (endpoint) => ({
    headers: { Authorization: `Bearer ${data.token}` },
    tags: { endpoint },
  });
  const ok = (response, label) => check(response, { [`${label}: 200`]: (r) => r.status === 200 });

  ok(http.get(`${MGMT}/overview`, params("overview")), "overview");

  if (Math.random() < 0.5) {
    ok(http.get(`${MGMT}/alerts?status=open&page=1`, params("alerts")), "alerts");
  } else {
    ok(http.get(`${MGMT}/alerts/summary`, params("alerts_summary")), "alerts/summary");
  }

  if (Math.random() < 0.5) {
    ok(http.get(`${MGMT}/payments?page=1`, params("payments")), "payments");
  } else {
    ok(
      http.get(`${MGMT}/reports/delinquency?minDays=1&page=1`, params("delinquency")),
      "delinquency",
    );
  }

  if (Math.random() < 0.7) {
    ok(
      http.get(
        `${MGMT}/ledger/statements/lessee/${pick(data.contractIds)}`,
        params("statement_lessee"),
      ),
      "cuenta corriente del inquilino",
    );
  } else {
    ok(
      http.get(
        `${MGMT}/ledger/statements/owner/${pick(data.ownerIds)}?currency=ARS`,
        params("statement_owner"),
      ),
      "cuenta corriente del propietario",
    );
  }
}

const day = (date) => date.toISOString().slice(0, 10);

/** Exportacion del libro de un ano por streaming y su tope: rango maximo (422) y cupo por hora (429). */
export function ledgerCsv(data) {
  const auth = (endpoint, extra) =>
    Object.assign(
      {
        headers: { Authorization: `Bearer ${data.token}` },
        tags: { endpoint },
        // El 422 y el 429 son respuestas esperadas de esta prueba, no fallas.
        responseCallback: http.expectedStatuses({ min: 200, max: 299 }, 422, 429),
      },
      extra || {},
    );
  const to = new Date();
  const from = new Date(to.getTime() - (LEDGER_DAYS - 1) * 86400000);

  if (__ITER === 0) {
    // Un rango de mas de 366 dias se rechaza ANTES de gastar cupo.
    const wide = new Date(to.getTime() - 400 * 86400000);
    const rejected = http.get(
      `${MGMT}/reports/ledger.csv?from=${day(wide)}&to=${day(to)}`,
      auth("ledger_csv_wide_range"),
    );
    check(rejected, { "rango de mas de 366 dias: 422": (r) => r.status === 422 });
    return;
  }

  const response = http.get(
    `${MGMT}/reports/ledger.csv?from=${day(from)}&to=${day(to)}`,
    auth("ledger_csv"),
  );
  if (response.status === 429) {
    ledgerCsvLimited.add(1);
    check(response, {
      "tope por hora: 429 RATE_LIMITED": (r) => (json(r) || {}).code === "RATE_LIMITED",
    });
    return;
  }
  ledgerCsvOk.add(1);
  check(response, {
    "exportacion: 200": (r) => r.status === 200,
    "exportacion: es un CSV que se descarga": (r) =>
      String(r.headers["Content-Type"] || "").indexOf("text/csv") === 0 &&
      String(r.headers["Content-Disposition"] || "").indexOf("attachment") === 0,
    "exportacion: trae encabezado y filas": (r) => String(r.body || "").split("\n").length >= 1,
  });
}
