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
 * entregó al panel tras validar la identidad de Google. La respuesta es la misma que la del 2FA (`LoginSuccess`)
 * más las cookies de sesión.
 */
export const GoogleExchangeSchema = z.object({
  ticket: z.string().min(20).max(300),
});
export type GoogleExchangeInput = z.infer<typeof GoogleExchangeSchema>;
