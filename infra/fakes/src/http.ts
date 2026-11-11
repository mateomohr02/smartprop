import type { NextFunction, Request, RequestHandler, Response } from "express";

/** Hosts a los que el fake puede entregar webhooks: loopback y nombres de servicio de compose. */
export const WEBHOOK_ALLOWED_HOSTS: readonly string[] = [
  "localhost",
  "127.0.0.1",
  "[::1]",
  "host.docker.internal",
  "api",
  "worker",
  "fakes",
];

/** Solo http(s) hacia un host permitido y sin credenciales en la URL (evita SSRF desde /__control). */
export function isAllowedWebhookUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (parsed.username !== "" || parsed.password !== "") return false;
  return WEBHOOK_ALLOWED_HOSTS.includes(parsed.hostname);
}

/** Lee un valor de query/body como texto o undefined. */
export function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

export function obj(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Exige `Authorization: Bearer <algo>`; los fakes no validan el token, solo que exista. */
export const requireBearer: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  const header = req.header("authorization") ?? "";
  if (!/^Bearer\s+\S+/.test(header)) {
    res.status(401).json({ error: "missing_bearer_token" });
    return;
  }
  next();
};
