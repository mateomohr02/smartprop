import "server-only";
import {
  PUBLIC_RESOURCE_TAGS,
  PublicSiteDtoSchema,
  type PublicSiteDto,
} from "@smartprop/shared/site";
import { randomUUID } from "node:crypto";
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
 * GENERACION DE LA INVALIDACION (carrera "render en curso" vs `revalidateTag`). `revalidateTag` marca el tag como vencido
 * en el instante T y Next da por FRESCA toda entrada escrita despues de T, sin mirar cuando se LEYERON sus datos. Una
 * lectura que empezo antes de T (la API aun no tenia el cambio) y termina despues se guardaba con marca posterior a T y
 * se servia hasta una hora con datos viejos: una inmobiliaria publica y su listado no lo muestra.
 *
 * Por eso la clave de cada lectura incluye la GENERACION de sus tags: el valor de una entrada centinela con esos mismos
 * tags (`epochProbe`), que Next regenera (id nuevo) en la primera lectura despues de cada invalidacion. Una lectura que
 * empezo antes de T guarda su resultado bajo la generacion VIEJA; toda lectura posterior a T usa la nueva y no la
 * encuentra. La generacion sale del estado de tags de Next (compartido entre instancias donde la plataforma lo comparte),
 * no de la memoria del proceso.
 *
 * Alcance: esto es exacto para los DATOS (y por lo tanto para toda pagina que se renderiza por pedido, como el listado). Una
 * PAGINA de ISR (home, detalle) cuyo render empezo antes de T tambien se guarda como fresca con su HTML viejo y Next no deja
 * descartarla desde adentro del render sin un 500: la cubre la segunda invalidacion diferida de `/api/revalidate`.
 */
const EPOCH_PROBE_KEY = "isr-epoch";

/** Entrada centinela de un tag: vale un id nuevo cada vez que el tag se invalida (sin vencimiento por tiempo). */
const epochProbe = (tag: string): (() => Promise<string>) =>
  unstable_cache(async () => randomUUID(), [EPOCH_PROBE_KEY, tag], {
    tags: [tag],
    revalidate: false,
  });

/** Generacion de cada tag que ya miro ESTE render: todas las lecturas de un render usan la misma (y quedan en un solo lado). */
const renderEpochs = cache(() => new Map<string, Promise<string>>());

/**
 * Generacion actual de un tag. Si la centinela falla (cache caida) se usa una generacion fija: el comportamiento anterior,
 * nunca un error para el visitante.
 */
export function epochOf(tag: string): Promise<string> {
  const epochs = renderEpochs();
  let epoch = epochs.get(tag);
  if (!epoch) {
    epoch = epochProbe(tag)().catch(() => "none");
    epochs.set(tag, epoch);
  }
  return epoch;
}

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
  return async () => {
    const epochs = await Promise.all(tags.map(epochOf));
    return unstable_cache(load, [...keyParts, ...epochs], {
      tags: [...tags],
      revalidate: options.revalidate ?? ISR_SAFETY_REVALIDATE_SECONDS,
    })();
  };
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
