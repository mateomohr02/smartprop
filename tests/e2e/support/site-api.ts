import { createHash, createHmac, randomBytes } from "node:crypto";
import type { APIRequestContext } from "@playwright/test";
import { TENANT_A, TENANT_B } from "@smartprop/test-seed";
import { URLS } from "../environment";
import type { World } from "./world";

/**
 * Cliente de las rutas PUBLICAS de la API (`/api/v1/public/*`) que firma como lo hace el servidor del sitio
 * (`SP-HMAC-V1`, ver `apps/site/src/lib/api/signer.ts` y `validateSiteSignature`). Permite a las pruebas de
 * aislamiento y de privacidad pedir a la API directamente, con la clave de un tenant, el tenant que DECLARAN y un
 * reloj propio, para ejercitar SEC-02 (firma de A declarando B, clave inventada, firma vencida) y mirar el JSON que
 * el sitio no muestra tal cual (mapa, listado, sitemap).
 *
 * El protocolo se reimplementa a proposito: si el de la app cambia sin avisar, el control firmado de estas pruebas
 * (que debe dar 200) falla.
 */
export type SiteKeyOwner = "A" | "B" | "F";

export interface PublicCall {
  /** Ruta bajo `/api/v1/public` con su query (`/listings?pagina=1`). */
  path: string;
  /** Tenant cuya clave firma. `"invented"` firma con una clave que ninguna inmobiliaria tiene; `"none"`: sin firma. */
  signWith: SiteKeyOwner | "invented" | "none";
  /** Tenant que el request DECLARA en `x-sp-tenant-id`. */
  declare: SiteKeyOwner;
  /** Desplazamiento del reloj en segundos (negativo = firma vieja). */
  skewSeconds?: number;
  /** Cabeceras extra (p. ej. un `x-tenant-id` que la API debe ignorar). */
  headers?: Record<string, string>;
}

export function siteKeyOf(world: World, owner: SiteKeyOwner): { tenantId: string; key: string } {
  if (owner === "A") return { tenantId: TENANT_A.id, key: TENANT_A.siteApiKey };
  if (owner === "B") return { tenantId: TENANT_B.id, key: TENANT_B.siteApiKey };
  const f = world.tenants.F;
  return { tenantId: f.id, key: f.siteApiKey ?? "" };
}

export interface PublicReply {
  status: number;
  text: string;
  json: unknown;
  headers: Record<string, string>;
}

export async function publicCall(
  request: APIRequestContext,
  world: World,
  call: PublicCall,
  base: string = URLS.api,
): Promise<PublicReply> {
  const url = `/api/v1/public${call.path}`;
  const declared = siteKeyOf(world, call.declare).tenantId;
  const headers: Record<string, string> = { ...call.headers };
  if (call.signWith !== "none") {
    const key =
      call.signWith === "invented"
        ? randomBytes(24).toString("hex")
        : siteKeyOf(world, call.signWith).key;
    const timestamp = Math.floor(Date.now() / 1000) + (call.skewSeconds ?? 0);
    const nonce = randomBytes(16).toString("hex");
    const canonical = [
      "SP-HMAC-V1",
      "GET",
      url,
      String(timestamp),
      nonce,
      declared.toLowerCase(),
      createHash("sha256").update("").digest("hex"),
    ].join("\n");
    headers["x-sp-tenant-id"] = declared;
    headers["x-sp-timestamp"] = String(timestamp);
    headers["x-sp-nonce"] = nonce;
    headers["x-sp-signature"] = createHmac("sha256", key).update(canonical).digest("hex");
  }
  const response = await request.get(`${base}${url}`, { headers, maxRedirects: 0 });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status(), text, json, headers: response.headers() };
}

/** `data` del sobre `{ status, data }` de la API. */
export const dataOf = <T>(reply: PublicReply): T => (reply.json as { data: T }).data;
