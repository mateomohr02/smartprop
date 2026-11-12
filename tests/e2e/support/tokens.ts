import { randomUUID } from "node:crypto";
import { generateOpaqueToken, hashToken } from "../../../apps/api/src/shared/crypto/index.js";
import type { TestDb } from "./db";

/**
 * ATAJO DOCUMENTADO (M1): el email de invitacion y de recuperacion todavia no se envia (el handler real de
 * `OutboxJob type=email` y el fake de Resend llegan con M5), y el token en claro nunca esta en el outbox
 * (solo IDs). Para poder recorrer el flujo completo por la interfaz, la prueba emite el token por la
 * misma via que lo haria el handler: genera un token opaco y deja en la fila SOLO su hash (`hashToken`,
 * SHA-256, igual que `credentials.service`). Cuando exista el handler, estas funciones se reemplazan por
 * "leer el enlace del email en Mailpit" y el resto del flujo no cambia.
 */

/** Token de recuperacion vigente (o ya vencido con `expiresInMs` negativo) para un usuario. */
export async function issueResetToken(
  db: TestDb,
  input: { tenantId: string; userId: string; expiresInMs?: number },
): Promise<string> {
  const token = generateOpaqueToken();
  await db.exec(
    `INSERT INTO "PasswordResetToken" ("tenantId","userId","tokenHash","expiresAt")
     VALUES ($1,$2,$3, now() + ($4::int * interval '1 millisecond'))`,
    [input.tenantId, input.userId, hashToken(token), input.expiresInMs ?? 30 * 60 * 1000],
  );
  return token;
}

/** Reemplaza el hash de una invitacion YA creada por la API por el de un token conocido por la prueba. */
export async function adoptInvitationToken(db: TestDb, invitationId: string): Promise<string> {
  const token = generateOpaqueToken();
  await db.exec(`UPDATE "Invitation" SET "tokenHash" = $1 WHERE "id" = $2`, [
    hashToken(token),
    invitationId,
  ]);
  return token;
}

/** Un id que no existe en ninguna tabla (para comparar el 404 de "no existe" con el de "es de otro tenant"). */
export const unknownId = (): string => randomUUID();
