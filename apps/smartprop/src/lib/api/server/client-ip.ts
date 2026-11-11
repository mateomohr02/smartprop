import { createHmac } from "node:crypto";
import { isIP } from "node:net";

/** Cabeceras con las que el servidor de SmartProp le dice a la API la IP real del visitante. */
export const CLIENT_IP_HEADERS = {
  ip: "X-SP-Client-Ip",
  ts: "X-SP-Client-Ts",
  sig: "X-SP-Client-Sig",
} as const;

interface HeaderReader {
  get(name: string): string | null;
}

/** Primer valor valido de una lista separada por comas (`x-forwarded-for`); ignora basura y vacios. */
function firstValidIp(value: string | null): string | null {
  if (value === null) return null;
  for (const part of value.split(",")) {
    const candidate = part.trim();
    if (candidate.length > 0 && candidate.length <= 45 && isIP(candidate) !== 0) return candidate;
  }
  return null;
}

/**
 * IP del visitante segun el borde de Vercel. Vercel sobrescribe estas cabeceras con la IP real del
 * cliente, por eso se prefiere `x-vercel-forwarded-for`, luego `x-real-ip` y por ultimo el primer valor
 * valido de `x-forwarded-for`. Fuera de Vercel (desarrollo local) estas cabeceras las controla quien
 * hace el pedido: la API solo confia en la IP si la firma valida, y el secreto solo lo tiene el servidor.
 * Devuelve `null` si ninguna es una IP valida.
 */
export function resolveClientIp(headers: HeaderReader): string | null {
  return (
    firstValidIp(headers.get("x-vercel-forwarded-for")) ??
    firstValidIp(headers.get("x-real-ip")) ??
    firstValidIp(headers.get("x-forwarded-for"))
  );
}

/** hex(HMAC-SHA256(secreto, `${ip}\n${ts}`)). */
export function signClientIp(secret: string, ip: string, timestampSeconds: number): string {
  return createHmac("sha256", secret).update(`${ip}\n${timestampSeconds}`).digest("hex");
}

/**
 * Cabeceras firmadas para una llamada a la superficie `auth`. Sin IP valida no se manda nada: la API
 * ignora una IP que falte o no valide y usa la del socket.
 */
export function buildClientIpHeaders(
  headers: HeaderReader,
  secret: string,
  nowMs: number,
): Record<string, string> {
  const ip = resolveClientIp(headers);
  if (ip === null) return {};
  const ts = Math.floor(nowMs / 1000);
  return {
    [CLIENT_IP_HEADERS.ip]: ip,
    [CLIENT_IP_HEADERS.ts]: String(ts),
    [CLIENT_IP_HEADERS.sig]: signClientIp(secret, ip, ts),
  };
}
