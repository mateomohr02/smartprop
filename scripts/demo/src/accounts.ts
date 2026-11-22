import { LOCAL_ENV_FILE, readEnvVars } from "./env-file.js";

/**
 * Cuentas REALES de la demo (D30), con el mismo patron que Google (D28, `google.ts`): se usan solo si sus variables
 * estan en `apps/api/.env.local` (ignorado por git); si faltan, la demo sigue con Mailpit y el Cloudinary falso.
 *
 *  - Resend real: `RESEND_API_KEY`, `EMAIL_FALLBACK_FROM_ADDRESS` y `EMAIL_ALLOWED_RECIPIENTS`, las TRES. Solo esas
 *    direcciones reciben emails reales; el resto va a Mailpit (no rebotan contra direcciones inventadas).
 *  - Cloudinary real: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` y `CLOUDINARY_API_SECRET` (y, si la cuenta lo
 *    pide, `CLOUDINARY_UPLOAD_PRESET`).
 *  - Inmobiliaria real de prueba: `DEMO_REAL_ADMIN_EMAIL` y `DEMO_REAL_AGENT_EMAIL`, las dos.
 *
 * Nada de lo que se lee se imprime: se informa solo "REAL"/"FALSO" y los NOMBRES de las variables que faltan.
 */
export interface DemoResendReal {
  apiKey: string;
  fromAddress: string;
  /** Direcciones (en minusculas) a las que se permite enviar por Resend real. */
  allowedRecipients: string[];
}

export interface DemoCloudinaryReal {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  uploadPreset?: string;
}

export interface DemoRealUsers {
  adminEmail: string;
  agentEmail: string;
}

export interface DemoAccounts {
  resend: DemoResendReal | null;
  /** Nombres de las variables que faltan o no son validas (vacio si no hay ninguna de las tres o si esta todo). */
  resendMissing: string[];
  cloudinary: DemoCloudinaryReal | null;
  cloudinaryMissing: string[];
  realUsers: DemoRealUsers | null;
  realUsersMissing: string[];
}

const KEYS = [
  "RESEND_API_KEY",
  "EMAIL_FALLBACK_FROM_ADDRESS",
  "EMAIL_ALLOWED_RECIPIENTS",
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET",
  "CLOUDINARY_UPLOAD_PRESET",
  "DEMO_REAL_ADMIN_EMAIL",
  "DEMO_REAL_AGENT_EMAIL",
] as const;
type Key = (typeof KEYS)[number];
type Vars = Partial<Record<Key, string>>;

// Misma forma que `isSafeAddress` de la API: sin espacios, comillas, angulos ni comas.
const EMAIL = /^[^@\s<>",;()\\]+@[^@\s<>",;()\\]+\.[^@\s<>",;()\\]+$/;
export const isEmail = (value: string): boolean => value.length <= 254 && EMAIL.test(value);

function resolveResend(vars: Vars): Pick<DemoAccounts, "resend" | "resendMissing"> {
  const names = [
    "RESEND_API_KEY",
    "EMAIL_FALLBACK_FROM_ADDRESS",
    "EMAIL_ALLOWED_RECIPIENTS",
  ] as const;
  if (names.every((name) => vars[name] === undefined)) return { resend: null, resendMissing: [] };
  const missing: string[] = names.filter((name) => vars[name] === undefined);
  const from = vars.EMAIL_FALLBACK_FROM_ADDRESS;
  if (from !== undefined && !isEmail(from))
    missing.push("EMAIL_FALLBACK_FROM_ADDRESS (no es un email)");
  const list = (vars.EMAIL_ALLOWED_RECIPIENTS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== "");
  if (vars.EMAIL_ALLOWED_RECIPIENTS !== undefined && list.some((entry) => !isEmail(entry))) {
    missing.push("EMAIL_ALLOWED_RECIPIENTS (hay entradas que no son un email)");
  }
  const apiKey = vars.RESEND_API_KEY;
  if (missing.length > 0 || apiKey === undefined || from === undefined) {
    return { resend: null, resendMissing: missing };
  }
  return {
    resend: { apiKey, fromAddress: from, allowedRecipients: [...new Set(list)] },
    resendMissing: [],
  };
}

function resolveCloudinary(vars: Vars): Pick<DemoAccounts, "cloudinary" | "cloudinaryMissing"> {
  const names = ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"] as const;
  if (names.every((name) => vars[name] === undefined)) {
    return { cloudinary: null, cloudinaryMissing: [] };
  }
  const missing: string[] = names.filter((name) => vars[name] === undefined);
  const { CLOUDINARY_CLOUD_NAME: cloudName, CLOUDINARY_API_KEY: apiKey } = vars;
  const { CLOUDINARY_API_SECRET: apiSecret, CLOUDINARY_UPLOAD_PRESET: uploadPreset } = vars;
  if (missing.length > 0 || !cloudName || !apiKey || !apiSecret) {
    return { cloudinary: null, cloudinaryMissing: missing };
  }
  return {
    cloudinary: { cloudName, apiKey, apiSecret, ...(uploadPreset ? { uploadPreset } : {}) },
    cloudinaryMissing: [],
  };
}

function resolveRealUsers(vars: Vars): Pick<DemoAccounts, "realUsers" | "realUsersMissing"> {
  const names = ["DEMO_REAL_ADMIN_EMAIL", "DEMO_REAL_AGENT_EMAIL"] as const;
  if (names.every((name) => vars[name] === undefined)) {
    return { realUsers: null, realUsersMissing: [] };
  }
  const missing: string[] = names.filter((name) => vars[name] === undefined);
  const admin = vars.DEMO_REAL_ADMIN_EMAIL?.trim().toLowerCase();
  const agent = vars.DEMO_REAL_AGENT_EMAIL?.trim().toLowerCase();
  if (admin !== undefined && !isEmail(admin))
    missing.push("DEMO_REAL_ADMIN_EMAIL (no es un email)");
  if (agent !== undefined && !isEmail(agent))
    missing.push("DEMO_REAL_AGENT_EMAIL (no es un email)");
  if (admin !== undefined && admin === agent) {
    missing.push("DEMO_REAL_AGENT_EMAIL (igual a DEMO_REAL_ADMIN_EMAIL)");
  }
  if (missing.length > 0 || admin === undefined || agent === undefined) {
    return { realUsers: null, realUsersMissing: missing };
  }
  return { realUsers: { adminEmail: admin, agentEmail: agent }, realUsersMissing: [] };
}

/** Funcion pura: de las variables del archivo local a las cuentas que la demo puede usar. */
export function resolveAccounts(vars: Vars): DemoAccounts {
  return { ...resolveResend(vars), ...resolveCloudinary(vars), ...resolveRealUsers(vars) };
}

/** Lee `apps/api/.env.local`; sin archivo (o sin variables) todo queda en modo falso. */
export function readAccounts(file: string = LOCAL_ENV_FILE): DemoAccounts {
  return resolveAccounts(readEnvVars(KEYS, file));
}

/** Sin cuentas: todo falso (valor por defecto de las funciones de entorno y de las pruebas). */
export const NO_ACCOUNTS: DemoAccounts = resolveAccounts({});

/** `true` si un email a esa direccion saldria por Resend real (esta en la lista); `false` si va a Mailpit. */
export function sendsReal(accounts: DemoAccounts, address: string): boolean {
  return accounts.resend?.allowedRecipients.includes(address.trim().toLowerCase()) ?? false;
}

/** Lineas para la consola: REAL/FALSO y NOMBRES de variables, jamas valores ni direcciones. */
export function describeAccounts(accounts: DemoAccounts): string[] {
  const lines: string[] = [];
  if (accounts.resend) {
    lines.push(
      `Resend: REAL (apps/api/.env.local). Solo reciben emails reales las ${String(accounts.resend.allowedRecipients.length)} direcciones de EMAIL_ALLOWED_RECIPIENTS; el resto va a Mailpit.`,
    );
  } else {
    lines.push("Resend: FALSO (los emails van a Mailpit).");
    if (accounts.resendMissing.length > 0) {
      lines.push(
        `  Para usar Resend real falta en apps/api/.env.local: ${accounts.resendMissing.join(", ")}`,
      );
    }
  }
  if (accounts.cloudinary) {
    lines.push(
      "Cloudinary: REAL (apps/api/.env.local). Las fotos van a smartprop/<id de inmobiliaria>/ de tu cuenta; pnpm demo:reset solo borra esas carpetas.",
    );
  } else {
    lines.push("Cloudinary: FALSO (servidor de fakes local).");
    if (accounts.cloudinaryMissing.length > 0) {
      lines.push(
        `  Para usar Cloudinary real falta en apps/api/.env.local: ${accounts.cloudinaryMissing.join(", ")}`,
      );
    }
  }
  if (accounts.realUsers) {
    const real = [accounts.realUsers.adminEmail, accounts.realUsers.agentEmail].filter((address) =>
      sendsReal(accounts, address),
    ).length;
    lines.push(
      `Inmobiliaria Prueba Real: SI (invitaciones al admin y al agente de DEMO_REAL_*; ${String(real)} de 2 salen por Resend real, el resto va a Mailpit).`,
    );
  } else {
    lines.push(
      accounts.realUsersMissing.length > 0
        ? `Inmobiliaria Prueba Real: NO. Falta en apps/api/.env.local: ${accounts.realUsersMissing.join(", ")}`
        : "Inmobiliaria Prueba Real: NO (defini DEMO_REAL_ADMIN_EMAIL y DEMO_REAL_AGENT_EMAIL en apps/api/.env.local para crearla).",
    );
  }
  return lines;
}
