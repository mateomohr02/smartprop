import "server-only";
import {
  PUBLIC_RESOURCE_TAGS,
  PublicSiteDtoSchema,
  type PublicSiteDto,
} from "@smartprop/shared/site";
import { cache } from "react";
import { getServerEnv } from "@/config/env";
import { apiFetch } from "./client";

/**
 * Red de seguridad de la revalidacion por tiempo. El mecanismo real es ISR bajo demanda con tags (el worker
 * llama a `/api/revalidate`); esto solo acota cuanto tarda en corregirse una revalidacion perdida.
 */
export const ISR_SAFETY_REVALIDATE_SECONDS = 3600;

/**
 * Configuracion publicada del sitio (`GET /public/site`, tag `tenant:<id>:site`). Envuelta en `cache` de React:
 * layout, metadata y pagina de un mismo render comparten una sola llamada (los requests firmados llevan un
 * nonce distinto, asi que el dedupe de `fetch` no los une).
 */
export const getPublicSite = cache(async (): Promise<PublicSiteDto> => {
  const { TENANT_ID } = getServerEnv();
  return apiFetch("/public/site", {
    schema: PublicSiteDtoSchema,
    tags: PUBLIC_RESOURCE_TAGS.site(TENANT_ID),
    revalidate: ISR_SAFETY_REVALIDATE_SECONDS,
  });
});
