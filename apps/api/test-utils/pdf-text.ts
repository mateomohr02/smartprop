import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

/**
 * Lectura de un PDF para las pruebas (arquitectura «Generacion de PDF»: se extrae el texto con `pdfjs-dist` y se comparan los importes
 * al centavo). Devuelve un texto por pagina (fragmentos unidos por un espacio) y la informacion del documento. Solo pruebas.
 */
export async function extractPdfText(
  pdf: Buffer,
): Promise<{ pages: string[]; info: Record<string, unknown> }> {
  const task = getDocument({ data: new Uint8Array(pdf), useSystemFonts: false });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const content = await (await doc.getPage(n)).getTextContent();
    pages.push(
      content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " "),
    );
  }
  const meta = await doc.getMetadata();
  await task.destroy();
  return { pages, info: meta.info as Record<string, unknown> };
}
