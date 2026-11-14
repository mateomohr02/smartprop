import "server-only";
import {
  PUBLIC_RESOURCE_TAGS,
  PublicSiteDtoSchema,
  type PublicSiteDto,
} from "@smartprop/shared/site";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { getServerEnv } from "@/config/env";
import { apiFetch } from "./client";

/**
 * Red de seguridad de la revalidacion por tiempo. El mecanismo real es ISR bajo demanda con tags (el worker
 * llama a `/api/revalidate`); esto solo acota cuanto tarda en corregirse una revalidacion perdida.
 */
export const ISR_SAFETY_REVALIDATE_SECONDS = 3600;

/**
 * Por que NO se usa el Data Cache de `fetch`: cada request firmado lleva `x-sp-nonce`, `x-sp-timestamp` y
 * `x-sp-signature` distintos y Next incluye los headers en la clave del cache, asi que un `fetch` etiquetado nunca
 * acierta. Resultado medido: una pagina cacheada (ISR) no vuelve a llamar a la API, pero CADA URL distinta (en
 * especial las desconocidas, que un bot puede generar sin fin) hacia una llamada firmada a la API.
 *
 * `unstable_cache` guarda el RESULTADO (no la respuesta HTTP) con una clave propia que no depende de la firma:
 * una sola llamada a la API sirve a todas las paginas hasta que un tag la invalide (`revalidateTag`) o venza la
 * red de seguridad. Los tags se propagan a las paginas que lo usan, asi que `/api/revalidate` sigue regenerandolas.
 * El `fetch` de adentro no lleva tags ni revalidate: el que cachea es `unstable_cache`.
 */
export function cachedApiCall<T>(
  keyParts: readonly string[],
  tags: readonly string[],
  load: () => Promise<T>,
  /** TTL propio (segundos) para claves que un visitante puede inventar sin fin (precios, paginas): vencen pronto. */
  options: { revalidate?: number | undefined } = {},
): () => Promise<T> {
  return unstable_cache(load, [...keyParts], {
    tags: [...tags],
    revalidate: options.revalidate ?? ISR_SAFETY_REVALIDATE_SECONDS,
  });
}

let siteLoader: (() => Promise<PublicSiteDto>) | undefined;

/**
 * Configuracion publicada del sitio (`GET /public/site`, tag `tenant:<id>:site`). Envuelta ademas en `cache` de
 * React: layout, metadata y pagina de un mismo render comparten una sola lectura.
 */
export const getPublicSite = cache(async (): Promise<PublicSiteDto> => {
  const { TENANT_ID } = getServerEnv();
  siteLoader ??= cachedApiCall(
    ["public-site", TENANT_ID],
    PUBLIC_RESOURCE_TAGS.site(TENANT_ID),
    () => apiFetch("/public/site", { schema: PublicSiteDtoSchema }),
  );
  return siteLoader();
});
