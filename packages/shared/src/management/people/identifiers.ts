import { CuitSchema } from "../../admin/tenant-identity.js";
import type { PersonDocumentType } from "../../enums/management/person.enums.js";

/**
 * Validadores puros de documentos y cuentas de una persona (modelo-datos §8.3.2). Sin framework ni acceso a
 * datos: la API, el panel y las pruebas usan los mismos. Reglas de formato y dígitos verificadores; que el
 * documento exista en el mundo real no se puede verificar acá.
 */

/** Quita los separadores que una persona escribe en un número: espacios, puntos y guiones. */
function stripSeparators(raw: string): string {
  return raw.replace(/[\s.-]/g, "");
}

// ---------------------------------------------------------------------------------------------------------------
// DNI
// ---------------------------------------------------------------------------------------------------------------

/**
 * DNI: de 6 a 8 dígitos, sin ceros a la izquierda. El diseño solo dice «solo dígitos»; el rango es el de los
 * documentos argentinos reales (un DNI antiguo puede tener 6 dígitos, uno de extranjero ronda los 95 millones).
 */
const DNI_PATTERN = /^[1-9]\d{5,7}$/;

/** Número de DNI normalizado (solo dígitos) o `null` si no tiene el formato. Acepta `12.345.678`. */
export function normalizeDni(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const digits = stripSeparators(raw);
  return DNI_PATTERN.test(digits) ? digits : null;
}

export function isValidDni(value: unknown): boolean {
  return typeof value === "string" && normalizeDni(value) !== null;
}

// ---------------------------------------------------------------------------------------------------------------
// CUIT / CUIL
// ---------------------------------------------------------------------------------------------------------------

/**
 * CUIT o CUIL normalizado (11 dígitos sin guiones) o `null`. Es el **mismo** validador que `Tenant.cuit`
 * (`CuitSchema`: prefijo vigente 20, 23, 24, 27, 30, 33 o 34 y dígito verificador módulo 11); un CUIL tiene el
 * mismo formato que un CUIT.
 */
export function normalizeCuit(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const parsed = CuitSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function isValidCuit(value: unknown): boolean {
  return typeof value === "string" && normalizeCuit(value) !== null;
}

// ---------------------------------------------------------------------------------------------------------------
// CBU
// ---------------------------------------------------------------------------------------------------------------

/** Pesos del primer bloque del CBU (7 dígitos: banco y sucursal) y del segundo (13 dígitos de la cuenta). */
const CBU_BLOCK1_WEIGHTS = [7, 1, 3, 9, 7, 1, 3] as const;
const CBU_BLOCK2_WEIGHTS = [3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3] as const;

function weightedCheckDigit(digits: string, weights: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) sum += Number(digits[i]) * weights[i]!;
  return (10 - (sum % 10)) % 10;
}

/**
 * Los dos dígitos verificadores de un CBU a partir de sus 20 dígitos de datos (banco 3, sucursal 4, cuenta 13):
 * `{ branch, account }` son el dígito 8 y el dígito 22. Algoritmo del BCRA (módulo 10 con pesos 7-1-3-9 y
 * 3-9-7-1). Lanza `RangeError` si no son 20 dígitos: es para construir CBU de prueba y para validar.
 */
export function cbuCheckDigits(data20: string): { branch: number; account: number } {
  if (typeof data20 !== "string" || !/^\d{20}$/.test(data20)) {
    throw new RangeError("Se necesitan 20 dígitos");
  }
  return {
    branch: weightedCheckDigit(data20.slice(0, 7), CBU_BLOCK1_WEIGHTS),
    account: weightedCheckDigit(data20.slice(7, 20), CBU_BLOCK2_WEIGHTS),
  };
}

/** CBU normalizado (22 dígitos) o `null`. Acepta espacios, puntos y guiones entre dígitos. */
export function normalizeCbu(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const digits = stripSeparators(raw);
  if (!/^\d{22}$/.test(digits)) return null;
  // Datos: dígitos 1 a 7 (banco y sucursal) y 9 a 21 (cuenta); los verificadores son el 8 y el 22.
  const expected = cbuCheckDigits(digits.slice(0, 7) + digits.slice(8, 21));
  if (expected.branch !== Number(digits[7]) || expected.account !== Number(digits[21])) return null;
  return digits;
}

export function isValidCbu(value: unknown): boolean {
  return typeof value === "string" && normalizeCbu(value) !== null;
}

/** Alias de CBU: de 6 a 20 caracteres (letras, números, punto y guion). */
export const CBU_ALIAS_PATTERN = /^[A-Za-z0-9.-]{6,20}$/;

export function isValidCbuAlias(value: unknown): boolean {
  return typeof value === "string" && CBU_ALIAS_PATTERN.test(value);
}

// ---------------------------------------------------------------------------------------------------------------
// Documento de una persona (según su tipo)
// ---------------------------------------------------------------------------------------------------------------

/** Pasaporte u otro documento: letras, números, punto, guion y barra; de 3 a 20 caracteres. */
const OTHER_DOCUMENT_PATTERN = /^[A-Z0-9./-]{3,20}$/;

export type PersonDocumentCheck =
  { readonly ok: true; readonly value: string } | { readonly ok: false; readonly message: string };

/**
 * Valida y **normaliza** el número de documento según su tipo, como se guarda (`Person.documentNumber`, índice
 * único parcial `(tenantId, documentType, documentNumber)`): DNI solo dígitos; CUIT y CUIL de 11 dígitos con
 * dígito verificador; pasaporte y otros en mayúsculas y sin espacios.
 */
export function normalizePersonDocument(
  type: PersonDocumentType,
  raw: string,
): PersonDocumentCheck {
  if (typeof raw !== "string") return { ok: false, message: "El número de documento no es válido" };
  switch (type) {
    case "dni": {
      const value = normalizeDni(raw);
      return value
        ? { ok: true, value }
        : { ok: false, message: "El DNI debe tener entre 6 y 8 dígitos" };
    }
    case "cuit":
    case "cuil": {
      const value = normalizeCuit(raw);
      return value
        ? { ok: true, value }
        : { ok: false, message: `El ${type.toUpperCase()} no es válido` };
    }
    case "passport":
    case "other": {
      const value = raw.replace(/\s/g, "").toUpperCase();
      return OTHER_DOCUMENT_PATTERN.test(value)
        ? { ok: true, value }
        : { ok: false, message: "El número de documento no es válido" };
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Enmascarado
// ---------------------------------------------------------------------------------------------------------------

const MASK = "••••";

/**
 * Enmascara un número sensible dejando solo los últimos 4 caracteres: `••••1234`. Con 4 caracteres o menos no
 * muestra ninguno (no hay nada que ocultar con un resto). Lo usan las listas para el CBU y el documento: el
 * valor completo viaja solo en el detalle y solo a quien el diseño se lo permite (SEC-38).
 */
export function maskSensitiveNumber(value: string): string {
  if (typeof value !== "string") throw new TypeError("El valor a enmascarar debe ser un texto");
  return value.length <= 4 ? MASK : `${MASK}${value.slice(-4)}`;
}

/** Enmascarado de un CBU (`••••1234`). */
export const maskCbu = maskSensitiveNumber;
