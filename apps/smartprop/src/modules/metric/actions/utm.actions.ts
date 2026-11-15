"use server";

import { UtmLinkRequestSchema, UtmLinkResponseDataSchema } from "@smartprop/shared";
import { callAction } from "@/lib/api/server/action-call";
import { invalidInput, type ActionResult } from "../types/action-result";

/** Solo se muestran links web: un `javascript:` o `data:` nunca llega a la pantalla, venga de donde venga. */
function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * `POST /utm-links` (UC-10): arma el link con el dominio del tenant y la URL de la publicacion. El tenant sale de la
 * sesion; una publicacion de otra inmobiliaria responde 404. La accion vuelve a validar con el schema compartido (el
 * navegador no es confiable) y revisa que la respuesta sea una URL web.
 */
export async function createUtmLinkAction(input: unknown): Promise<ActionResult<{ url: string }>> {
  const parsed = UtmLinkRequestSchema.safeParse(input);
  if (!parsed.success) return invalidInput();
  const result = await callAction("/utm-links", {
    method: "POST",
    body: parsed.data,
    schema: UtmLinkResponseDataSchema,
  });
  if (result.ok && !isWebUrl(result.data.url)) {
    return {
      ok: false,
      kind: "unknown",
      statusCode: 200,
      message: "La respuesta del servidor no es válida.",
      fieldErrors: [],
    };
  }
  return result;
}
