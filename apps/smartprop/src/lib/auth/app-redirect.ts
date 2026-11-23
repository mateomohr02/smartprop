import "server-only";
import { NextResponse } from "next/server";
import { getEnv } from "@/config/env";
import { writeCookies, type ParsedCookie } from "./cookies";

/**
 * Redireccion a una ruta INTERNA armada sobre la URL publica de la app (`NEXT_PUBLIC_APP_URL`, con su basePath). Se usa en las
 * rutas que visita el navegador al volver de otro dominio (la API): la URL del pedido que ve el servidor puede traer otro host
 * o no traer el basePath, asi que no se usa; el destino nunca sale de un dato del pedido.
 */
export function appRedirect(path: string, cookies: readonly ParsedCookie[] = []): NextResponse {
  // Solo rutas internas absolutas (constantes o salida de `sanitizeNext`): nada que pueda tocar el origen.
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new Error("appRedirect: la ruta debe ser interna (empezar con una sola /)");
  }
  const base = getEnv().NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");
  const response = NextResponse.redirect(new URL(`${base}${path}`));
  writeCookies(response.cookies, cookies);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
