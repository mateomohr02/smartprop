import { expect } from "@playwright/test";
import { mailOf, mailsTo, type Mail, type MailSummary } from "./mailpit";

/**
 * Emails de cuenta (D29): invitacion y recuperacion de contraseña. El token solo existe en el cuerpo del email (el outbox
 * lleva IDs y la base, su hash): la prueba lo lee de Mailpit, como lo haria la persona.
 */
export type AccountScreen = "restablecer" | "invitacion";

/**
 * Espera (condicion, sin esperas fijas) a que haya al menos `count` emails para `address` y devuelve el mas nuevo. El orden es
 * el de Mailpit (mas reciente primero, con milisegundos): `Date` del mensaje tiene resolucion de segundos y dos emails
 * seguidos empatarian.
 */
export async function newestMailTo(address: string, count = 1): Promise<Mail> {
  let list: MailSummary[] = [];
  await expect
    .poll(
      async () => {
        list = await mailsTo(address);
        return list.length;
      },
      { message: `llegan ${String(count)} email(s) a ${address}` },
    )
    .toBeGreaterThanOrEqual(count);
  return mailOf(list[0]!.ID);
}

/** Cantidad de emails ya entregados a `address`. */
export async function mailCount(address: string): Promise<number> {
  return (await mailsTo(address)).length;
}

export interface AccountLink {
  /** Enlace completo tal como llega por email. */
  url: string;
  token: string;
}

/** El enlace a `<origin>/smartprop/<screen>?token=...` del cuerpo del email. */
export function accountLink(mail: Mail, origin: string, screen: AccountScreen): AccountLink {
  const escaped = origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`${escaped}/smartprop/${screen}\\?token=([A-Za-z0-9_-]+)`).exec(
    mail.Text,
  );
  if (!match) throw new Error(`El email no lleva un enlace a /smartprop/${screen}`);
  return { url: match[0], token: match[1]! };
}
