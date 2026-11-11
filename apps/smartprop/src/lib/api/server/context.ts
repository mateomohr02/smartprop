import "server-only";
import { headers } from "next/headers";
import { getServerEnv } from "@/config/env";
import type { AuthCallContext } from "./auth-api";
import { buildClientIpHeaders } from "./client-ip";

/** Contexto firmado (IP real del visitante) para las llamadas a /auth desde Server Actions y Route Handlers. */
export async function authCallContext(): Promise<AuthCallContext> {
  const incoming = await headers();
  return {
    clientIp: buildClientIpHeaders(incoming, getServerEnv().SMARTPROP_SERVER_SECRET, Date.now()),
  };
}
