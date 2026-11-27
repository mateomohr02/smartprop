import type { RequestHandler } from "express";
import type { Sequelize } from "sequelize";
import { RateLimitedError } from "../../shared/ratelimit/rateLimit.middleware.js";

/** Tope por defecto de subidas simultaneas por proceso. */
export const DEFAULT_UPLOAD_CONCURRENCY = 4;
/** Tope por defecto de subidas simultaneas de un mismo usuario. */
export const DEFAULT_UPLOADS_PER_USER = 2;
/** Tope por defecto de subidas simultaneas de un mismo tenant (por proceso). */
export const DEFAULT_UPLOADS_PER_TENANT = 2;
/** Plazo maximo para recibir el cuerpo de una subida (N1 de la 2.ª verificacion de GM2). */
export const DEFAULT_UPLOAD_BODY_TIMEOUT_MS = 30_000;
/** Segundos que se sugieren esperar (`Retry-After`) cuando el tope de subidas simultaneas esta lleno. */
const UPLOAD_BUSY_RETRY_SECONDS = 2;

export interface DocumentUploadLimits {
  /** Subidas simultaneas por proceso (sin cola). */
  concurrency?: number;
  /** Subidas simultaneas de un mismo usuario (por proceso). */
  perUser?: number;
  /** Subidas simultaneas de un mismo tenant (por proceso): varios usuarios de una inmobiliaria no suman mas que esto. */
  perTenant?: number;
  /** Plazo maximo para recibir el cuerpo multipart; vencido, 408 y se aborta la lectura. */
  bodyTimeoutMs?: number;
}

/**
 * Por defecto, menos que la mitad del pool (entre 1 y `DEFAULT_UPLOAD_CONCURRENCY`): cada subida retiene la conexion de la
 * transaccion del request desde `authenticate` y necesita otra para confirmar `pending` y `available`; con tantas subidas como
 * conexiones, todas esperarian a todas (espera circular, M3-08).
 */
export function defaultUploadConcurrency(sequelize: Sequelize): number {
  const poolMax = Number(sequelize.config.pool?.max ?? 0);
  const fromPool = poolMax > 0 ? Math.floor((poolMax - 1) / 2) : DEFAULT_UPLOAD_CONCURRENCY;
  return Math.max(1, Math.min(DEFAULT_UPLOAD_CONCURRENCY, fromPool));
}

/**
 * Cupo de subidas simultaneas (por proceso y por usuario) ANTES de leer el cuerpo (N1). La transaccion del request ya retiene una
 * conexion del pool desde `authenticate`; si el cupo se tomara despues de leer el cuerpo, un cliente lento retendria conexiones
 * sin tope. Sin cupo: 429 `RATE_LIMITED` al instante, sin leer nada. El cupo se libera SIEMPRE al terminar la respuesta o al
 * cortarse la conexion (`close`: tambien ante un aborto del cliente o un error), una sola vez.
 */
export function createUploadSlotGate(limits: {
  concurrency: number;
  perUser: number;
  perTenant: number;
}): RequestHandler {
  let active = 0;
  const byUser = new Map<string, number>();
  const byTenant = new Map<string, number>();
  const decrement = (map: Map<string, number>, key: string): void => {
    const left = (map.get(key) ?? 1) - 1;
    if (left <= 0) map.delete(key);
    else map.set(key, left);
  };

  return (_req, res, next) => {
    const userId = res.locals.session?.userId;
    const tenantId = res.locals.session?.tenantId;
    if (!userId || !tenantId) {
      next(new RateLimitedError(UPLOAD_BUSY_RETRY_SECONDS));
      return;
    }
    const mine = byUser.get(userId) ?? 0;
    const ofTenant = byTenant.get(tenantId) ?? 0;
    if (active >= limits.concurrency || mine >= limits.perUser || ofTenant >= limits.perTenant) {
      next(new RateLimitedError(UPLOAD_BUSY_RETRY_SECONDS));
      return;
    }
    active += 1;
    byUser.set(userId, mine + 1);
    byTenant.set(tenantId, ofTenant + 1);
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      active -= 1;
      decrement(byUser, userId);
      decrement(byTenant, tenantId);
    };
    res.once("close", release);
    res.once("finish", release);
    next();
  };
}
