// Compuerta HTTP entre el sitio del tenant A y la API (solo pruebas E2E). Reenvia todo a la API real y, a pedido,
// RETIENE la respuesta de unos pedidos hasta que la prueba la libere: asi se provoca a proposito "un render que leyo
// los datos antes de un cambio y termina despues de la invalidacion" (la carrera de ISR). La API ya respondio con los
// datos de ese instante; lo que se retrasa es solo la llegada al sitio.
//
// Control (solo desde 127.0.0.1, bajo `/__gate/`):
//   POST /__gate/hold    {"path": "/api/v1/public/listings", "includes": "priceMin=123400", "skip": 0}
//                        (`skip`: cuantos pedidos que coinciden deja pasar antes de empezar a retener)
//   GET  /__gate/state   -> {"holding": boolean, "held": number}
//   POST /__gate/release -> libera lo retenido y deja de retener
// Variables: GATE_PORT, GATE_TARGET (origen de la API real).
import http from "node:http";

const port = Number(process.env.GATE_PORT);
const target = new URL(process.env.GATE_TARGET ?? "");
if (!Number.isInteger(port) || !target.hostname) {
  console.error("api-gate: faltan GATE_PORT o GATE_TARGET");
  process.exit(1);
}

/** @type {{ path: string, includes: string, skip: number } | null} */
let rule = null;
/** @type {Array<() => void>} */
let held = [];

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function control(req, res) {
  const url = new URL(req.url ?? "/", "http://gate");
  if (req.method === "GET" && url.pathname === "/__gate/state") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ holding: rule !== null, held: held.length }));
    return;
  }
  if (req.method === "POST" && url.pathname === "/__gate/hold") {
    void readBody(req).then((body) => {
      const parsed = JSON.parse(body.toString("utf8") || "{}");
      rule = {
        path: String(parsed.path ?? ""),
        includes: String(parsed.includes ?? ""),
        skip: Number(parsed.skip ?? 0),
      };
      res.writeHead(204).end();
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/__gate/release") {
    rule = null;
    const release = held;
    held = [];
    for (const send of release) send();
    res.writeHead(204).end();
    return;
  }
  res.writeHead(404).end();
}

const server = http.createServer((req, res) => {
  if ((req.url ?? "").startsWith("/__gate/")) {
    control(req, res);
    return;
  }
  const upstream = http.request(
    {
      hostname: target.hostname,
      port: target.port,
      method: req.method,
      path: req.url,
      headers: { ...req.headers, host: target.host },
    },
    (up) => {
      const url = new URL(req.url ?? "/", "http://gate");
      let matches =
        rule !== null && url.pathname === rule.path && (req.url ?? "").includes(rule.includes);
      if (matches && rule !== null && rule.skip > 0) {
        rule.skip -= 1;
        matches = false;
      }
      if (!matches) {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
        return;
      }
      const chunks = [];
      up.on("data", (c) => chunks.push(c));
      up.on("end", () => {
        held.push(() => {
          if (res.destroyed) return;
          res.writeHead(up.statusCode ?? 502, up.headers);
          res.end(Buffer.concat(chunks));
        });
      });
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  req.pipe(upstream);
});

server.listen(port, "127.0.0.1", () => console.warn(`api-gate ${port} -> ${target.origin}`));
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => server.close(() => process.exit(0)));
