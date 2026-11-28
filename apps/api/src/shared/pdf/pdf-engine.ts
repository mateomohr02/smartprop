import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import pdfmake from "pdfmake";

/**
 * Motor comun de los PDF de la gestion (arquitectura «Generacion de PDF»): `pdfmake` en el servidor, sin navegador y sin red.
 *
 * - Fuente: Roboto (Apache 2.0) que trae el propio paquete `pdfmake` en `fonts/Roboto`. Se embebe en cada PDF (tildes y «ñ»). Se lee del
 *   disco UNA vez, perezosamente, y se pasa a pdfmake como `Buffer`; despues de eso `renderDocument` no toca disco ni red.
 * - Politicas de acceso: ningun archivo local ni URL puede entrar a un documento (los datos nunca son rutas, pero se cierra igual).
 * - `pdfmake` es un singleton: la configuracion se hace una sola vez, en la primera llamada.
 */

/** Definicion de un documento de pdfmake (el tipo no se exporta desde la raiz del paquete de tipos). */
export type PdfDocumentDefinition = Parameters<typeof pdfmake.createPdf>[0];

export const PDF_FONT_FAMILY = "Roboto";

let configured = false;

function configure(): void {
  if (configured) return;
  const requireFromHere = createRequire(import.meta.url);
  const fontsDir = path.join(
    path.dirname(requireFromHere.resolve("pdfmake/package.json")),
    "fonts",
    "Roboto",
  );
  const load = (file: string): Buffer => readFileSync(path.join(fontsDir, file));
  pdfmake.setFonts({
    [PDF_FONT_FAMILY]: {
      normal: load("Roboto-Regular.ttf"),
      bold: load("Roboto-Medium.ttf"),
      italics: load("Roboto-Italic.ttf"),
      bolditalics: load("Roboto-MediumItalic.ttf"),
    },
  });
  pdfmake.setLocalAccessPolicy(() => false);
  pdfmake.setUrlAccessPolicy(() => false);
  configured = true;
}

/** Arma el PDF en memoria. `definition` ya viene resuelta: la funcion no consulta nada. */
export async function renderDocument(definition: PdfDocumentDefinition): Promise<Buffer> {
  configure();
  return pdfmake.createPdf(definition).getBuffer();
}
