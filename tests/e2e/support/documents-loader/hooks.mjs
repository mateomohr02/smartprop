// Enlazador de modulos SOLO para la API con features de la corrida E2E (`api-features`): vuelca a disco cada documento que el
// almacen FALSO (en memoria, dentro del proceso de la API) guarda, para que la prueba pueda leer el PDF que baja el navegador y
// verificar su texto (E2E-14d: recibos). La URL firmada del almacen falso (`https://fake-r2.test/...`) no se puede pedir desde
// afuera: sin este volcado la prueba solo veria la URL, no el contenido.
//
// El directorio es `<E2E_FEATURES_FILE>.docs` (la carpeta temporal de la corrida, que ya conocen la API y las pruebas) y cada
// archivo se llama como la clave del objeto pasada por `encodeURIComponent`. No cambia ninguna respuesta de la API ni el almacen:
// solo agrega la escritura. Si el codigo compilado cambia de forma y el reemplazo no aplica, FALLA (no se degrada a «sin PDF»).
const TARGET = "/integrations/document-storage/fake-document-storage.js";
const ORIGINAL =
  "this.files.set(input.key, { body: Buffer.from(input.body), contentType: input.contentType });";
const REPLACEMENT = `${ORIGINAL}
        if (process.env.E2E_FEATURES_FILE) {
            const dir = process.env.E2E_FEATURES_FILE + ".docs";
            __e2eMkdirSync(dir, { recursive: true });
            __e2eWriteFileSync(dir + "/" + encodeURIComponent(input.key), Buffer.from(input.body));
        }`;

export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  if (!url.endsWith(TARGET)) return result;
  const source = String(result.source);
  if (!source.includes(ORIGINAL)) {
    throw new Error(
      `documents-loader: no se encontro el guardado del almacen falso en ${TARGET}; actualizar tests/e2e/support/documents-loader/hooks.mjs`,
    );
  }
  return {
    ...result,
    source:
      `import { mkdirSync as __e2eMkdirSync, writeFileSync as __e2eWriteFileSync } from "node:fs";\n` +
      source.replace(ORIGINAL, REPLACEMENT),
  };
}
