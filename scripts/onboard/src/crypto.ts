import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { StepError } from "./errors.js";

/**
 * Cifrado de `Tenant.revalidateSecretEnc` y `Tenant.siteApiKeyEnc`: MISMO formato que
 * `apps/api/src/shared/crypto/aes-gcm.ts` (AES-256-GCM, `v1.<iv>.<texto>.<etiqueta>` en base64url, AAD = id del
 * tenant en minusculas), porque la API descifra lo que este script cifra. Hay una prueba de compatibilidad
 * contra la implementacion de la API en la integracion.
 */
const VERSION = "v1";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface Cipher {
  encrypt(plaintext: string, aad: string): string;
  decrypt(payload: string, aad: string): string;
}

export function parseEncryptionKey(base64: string): Buffer {
  const key = Buffer.from(base64, "base64");
  if (key.length !== KEY_BYTES || key.toString("base64") !== base64.trim()) {
    throw new Error("La clave de cifrado debe ser de 32 bytes codificados en base64");
  }
  return key;
}

export function createAesGcmCipher(base64Key: string): Cipher {
  const key = parseEncryptionKey(base64Key);
  return {
    encrypt(plaintext, aad) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(Buffer.from(aad, "utf8"));
      const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return [
        VERSION,
        iv.toString("base64url"),
        body.toString("base64url"),
        cipher.getAuthTag().toString("base64url"),
      ].join(".");
    },
    decrypt(payload, aad) {
      const fail = (): never => {
        throw new StepError("SECRET_DECRYPT_FAILED", "No se pudo descifrar un secreto del tenant");
      };
      const parts = payload.split(".");
      if (parts.length !== 4 || parts[0] !== VERSION) return fail();
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[1]!, "base64url"), {
          authTagLength: TAG_BYTES,
        });
        decipher.setAAD(Buffer.from(aad, "utf8"));
        decipher.setAuthTag(Buffer.from(parts[3]!, "base64url"));
        return Buffer.concat([
          decipher.update(Buffer.from(parts[2]!, "base64url")),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        return fail();
      }
    },
  };
}

/** Secreto nuevo: 32 bytes aleatorios en base64url (43 caracteres; el sitio exige al menos 32). */
export function generateSecret(): string {
  return randomBytes(32).toString("base64url");
}
