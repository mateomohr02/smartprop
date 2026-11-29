// Servidor de documentos FALSO de la demo de gestion: entrega los PDF que guardo el almacen falso (ver gestion-docs-preload.mjs)
// por las URLs firmadas que devuelve la API. Solo escucha en loopback. Fuerza la descarga (`attachment`) como el bucket real.
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { join } from "node:path";

const dir = process.env.DEMO_DOCS_DIR;
const secret = process.env.DEMO_DOCS_SECRET;
const port = Number(process.env.PORT);
if (!dir || !secret || !Number.isInteger(port)) {
  throw new Error("gestion-docs-server: faltan DEMO_DOCS_DIR, DEMO_DOCS_SECRET o PORT");
}

const KEY = /^tenants\/[0-9a-f-]{36}\/documents\/[0-9a-f-]{36}$/;

function disposition(fileName) {
  const ascii = fileName.replace(/[^A-Za-z0-9._ -]/g, "_");
  const utf8 = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

// La API (y el panel) solo aceptan enlaces https: con DEMO_DOCS_TLS_KEY/CERT (autofirmado, generado por la demo) escucha en https.
const tlsKey = process.env.DEMO_DOCS_TLS_KEY;
const tlsCert = process.env.DEMO_DOCS_TLS_CERT;
const create = (handler) =>
  tlsKey && tlsCert
    ? createHttpsServer({ key: readFileSync(tlsKey), cert: readFileSync(tlsCert) }, handler)
    : createHttpServer(handler);

create((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
  if (url.pathname === "/health") {
    res.writeHead(200).end("ok");
    return;
  }
  const key = url.pathname.replace(/^\//, "");
  const expires = url.searchParams.get("expires") ?? "";
  const name = url.searchParams.get("name") ?? "";
  const type = url.searchParams.get("type") ?? "";
  const sig = url.searchParams.get("sig") ?? "";
  const expected = Buffer.from(
    createHmac("sha256", secret)
      .update(JSON.stringify([key, expires, name, type]))
      .digest("hex"),
    "hex",
  );
  const received = Buffer.from(sig, "hex");
  const valid =
    KEY.test(key) && expected.length === received.length && timingSafeEqual(expected, received);
  if (!valid || !Number.isInteger(Number(expires)) || Number(expires) * 1000 < Date.now()) {
    res
      .writeHead(403, { "content-type": "text/plain; charset=utf-8" })
      .end("Enlace invalido o vencido");
    return;
  }
  let body;
  try {
    body = readFileSync(join(dir, encodeURIComponent(key)));
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("No encontrado");
    return;
  }
  res.writeHead(200, {
    "content-type": type,
    "content-length": body.length,
    "content-disposition": disposition(name),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "access-control-allow-origin": "*",
  });
  res.end(body);
}).listen(port, "127.0.0.1");
