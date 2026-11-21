import { z } from "zod";

/**
 * D28 · Inicio de sesión con Google. Contratos nuevos (solo se agregan; expand/contract).
 *
 * `GET /auth/providers` (sin sesión): qué proveedores de acceso están disponibles. Solo un booleano; nunca
 * secretos ni el client id.
 */
export const AuthProvidersSchema = z.object({
  google: z.boolean(),
});
export type AuthProviders = z.infer<typeof AuthProvidersSchema>;

/**
 * `POST /auth/google/exchange` (solo lo llama el servidor de SmartProp): canjea el ticket de un solo uso que la API
 * entregó al panel tras validar la identidad de Google, junto con el `binding` del navegador que inició el flujo. La respuesta es la misma que la del 2FA (`LoginSuccess`)
 * más las cookies de sesión.
 */
/** 32 bytes aleatorios en base64url (sin relleno): 43 caracteres. Es el `binding` del navegador (anti login CSRF). */
export const GOOGLE_BINDING_REGEX = /^[A-Za-z0-9_-]{43}$/;

export const GoogleExchangeSchema = z.object({
  ticket: z.string().min(20).max(400),
  /** Secreto de la cookie `sp_google_bind` del navegador que inicio el flujo; el ticket solo se canjea con el. */
  binding: z.string().regex(GOOGLE_BINDING_REGEX),
});
export type GoogleExchangeInput = z.infer<typeof GoogleExchangeSchema>;
