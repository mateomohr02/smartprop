import type { NextFunction, Request, RequestHandler, Response } from "express";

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
