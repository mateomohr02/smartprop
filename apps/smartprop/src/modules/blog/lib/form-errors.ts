/**
 * Primer mensaje de un error de React Hook Form. Un problema dentro del documento del editor
 * (`translations.0.contentJson.content.1.attrs.alt`) llega como un arbol de errores y no como un mensaje: se busca el
 * primero. Nunca devuelve el valor del campo.
 */
export function firstMessage(error: unknown, depth = 0): string | undefined {
  if (typeof error !== "object" || error === null || depth > 12) return undefined;
  const record = error as Record<string, unknown>;
  if (typeof record.message === "string" && record.message !== "") return record.message;
  for (const key of Object.keys(record)) {
    if (key === "ref") continue;
    const found = firstMessage(record[key], depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** Cuenta las traducciones (por indice) que tienen algun error, para marcar los idiomas en la barra. */
export function localesWithErrors(translationsErrors: unknown): Set<number> {
  const out = new Set<number>();
  if (typeof translationsErrors !== "object" || translationsErrors === null) return out;
  for (const [key, value] of Object.entries(translationsErrors)) {
    if (/^\d+$/.test(key) && firstMessage(value) !== undefined) out.add(Number(key));
  }
  return out;
}
