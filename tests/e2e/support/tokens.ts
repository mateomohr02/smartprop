import { randomUUID } from "node:crypto";
import { generateOpaqueToken, hashToken } from "../../../apps/api/src/shared/crypto/index.js";
import type { TestDb } from "./db";

/**
 * ATAJO ACOTADO (D29): el token de recuperacion y el de invitacion llegan por EMAIL (el worker los genera al enviar; las
 * pruebas los leen de Mailpit, ver `account-emails.ts`). Lo unico que queda sembrado a mano es un token de recuperacion YA
 * VENCIDO, porque la API usa el reloj del sistema y no se puede adelantar 30 minutos. El token en claro nunca esta en la
 * base: se deja solo su hash (`hashToken`, SHA-256, igual que el servicio).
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

/** Un id que no existe en ninguna tabla (para comparar el 404 de "no existe" con el de "es de otro tenant"). */
export const unknownId = (): string => randomUUID();
