// Precarga SOLO de la demo de gestion (`node --import gestion-docs-preload.mjs dist/server.js`, y lo mismo para el worker).
//
// El almacen de documentos de la API y del worker, fuera de produccion, es el FALSO en memoria (`FakeDocumentStorage`): cada
// proceso tiene el suyo y sus URLs firmadas (`https://fake-r2.test/...`) no se pueden abrir desde un navegador. Para que en la demo
// se pueda bajar un recibo o una liquidacion, y para que el worker lea el PDF de la liquidacion al mandar el email, esta precarga
// reemplaza SOLO cuatro metodos del almacen falso (el codigo de la API no se toca):
//   - put/delete: ademas de la memoria, escriben/borran el archivo en DEMO_DOCS_DIR (compartido por la API y el worker).
//   - get: si el almacen en memoria no lo tiene (lo guardo el otro proceso), lo lee de DEMO_DOCS_DIR.
//   - signedDownloadUrl: devuelve una URL del servidor de documentos de la demo (`gestion-docs-server.mjs`), firmada con
//     DEMO_DOCS_SECRET y con el mismo vencimiento que calculo el almacen falso.
// Todas las validaciones (clave del tenant, tipo, tamano, vencimiento) las sigue haciendo el metodo original. Si la forma del
// codigo compilado cambia y esto no aplica, FALLA (no se degrada a «sin PDF»).
import { createHmac } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = process.env.DEMO_DOCS_DIR;
const secret = process.env.DEMO_DOCS_SECRET;
const base = process.env.DEMO_DOCS_BASE_URL;
if (!dir || !secret || !base) {
  throw new Error(
    "gestion-docs-preload: faltan DEMO_DOCS_DIR, DEMO_DOCS_SECRET o DEMO_DOCS_BASE_URL",
  );
}

const target = join(
  process.cwd(),
  "dist",
  "integrations",
  "document-storage",
  "fake-document-storage.js",
);
const { FakeDocumentStorage } = await import(pathToFileURL(target).href);
const proto = FakeDocumentStorage?.prototype;
for (const name of ["put", "get", "delete", "signedDownloadUrl"]) {
  if (typeof proto?.[name] !== "function") {
    throw new Error(
      `gestion-docs-preload: el almacen falso no tiene ${name}; actualizar scripts/demo/src/gestion-docs-preload.mjs`,
    );
  }
}
mkdirSync(dir, { recursive: true });
const pathOf = (key) => join(dir, encodeURIComponent(key));
const original = {
  put: proto.put,
  get: proto.get,
  delete: proto.delete,
  sign: proto.signedDownloadUrl,
};

proto.put = async function put(tenantId, input) {
  await original.put.call(this, tenantId, input);
  writeFileSync(pathOf(input.key), Buffer.from(input.body));
};

proto.get = async function get(tenantId, key) {
  try {
    return await original.get.call(this, tenantId, key);
  } catch (error) {
    if (error?.code !== "not_found") throw error;
    try {
      return readFileSync(pathOf(key));
    } catch {
      throw error;
    }
  }
};

proto.delete = async function del(tenantId, key) {
  await original.delete.call(this, tenantId, key);
  try {
    unlinkSync(pathOf(key));
  } catch {
    // ya no estaba
  }
};

proto.signedDownloadUrl = async function signedDownloadUrl(tenantId, key, expiresAt, opts) {
  const fake = new URL(await original.sign.call(this, tenantId, key, expiresAt, opts));
  const expires = fake.searchParams.get("expires") ?? "";
  const name = fake.searchParams.get("name") ?? "";
  const type = fake.searchParams.get("type") ?? "";
  const sig = createHmac("sha256", secret)
    .update(JSON.stringify([key, expires, name, type]))
    .digest("hex");
  const params = new URLSearchParams({ expires, name, type, sig });
  return `${base}/${key}?${params.toString()}`;
};
