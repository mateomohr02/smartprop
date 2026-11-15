import { loadWorld } from "./world";

/**
 * Cliente de la API HTTP de Mailpit del E2E (E2E-01, M5-06). Los emails llegan ahi desde el servidor de fakes: el worker
 * de la prueba usa `ResendEmailSender` REAL contra el fake de Resend (`<fakes>/resend`), que reenvia cada correo aceptado a
 * Mailpit. Cada prueba busca SOLO sus mensajes (por destinatario unico), asi que no necesita vaciar la bandeja.
 */
export interface MailAddress {
  Name: string;
  Address: string;
}

export interface MailSummary {
  ID: string;
  From: MailAddress;
  To: MailAddress[];
  Subject: string;
  Created: string;
}

export interface Mail extends Omit<MailSummary, "Created"> {
  /** Fecha del mensaje (el detalle la llama `Date`; la lista, `Created`). */
  Date: string;
  Text: string;
  HTML: string;
  ReplyTo: MailAddress[] | null;
}

const baseUrl = (): string => {
  const url = loadWorld().mailpitUrl;
  if (!url) throw new Error("El mundo de la corrida no tiene mailpitUrl");
  return url;
};

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${baseUrl()}${path}`);
  if (!response.ok) throw new Error(`Mailpit ${path}: ${String(response.status)}`);
  return (await response.json()) as T;
}

/** Mensajes dirigidos a `address` (mas recientes primero). */
export async function mailsTo(address: string): Promise<MailSummary[]> {
  const result = await getJson<{ messages: MailSummary[] | null }>(
    `/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}&limit=200`,
  );
  return result.messages ?? [];
}

/** Mensaje completo (cuerpo de texto y HTML). */
export const mailOf = (id: string): Promise<Mail> => getJson<Mail>(`/api/v1/message/${id}`);

/** Todos los mensajes completos dirigidos a `address`, del mas viejo al mas nuevo. */
export async function fullMailsTo(address: string): Promise<Mail[]> {
  const list = await mailsTo(address);
  const full = await Promise.all(list.map((item) => mailOf(item.ID)));
  return full.sort((a, b) => a.Date.localeCompare(b.Date));
}

/** Total de mensajes en la bandeja (para comprobar que algo NO envio nada). */
export async function mailboxTotal(): Promise<number> {
  const result = await getJson<{ messages_count: number }>(`/api/v1/messages?limit=1`);
  return result.messages_count;
}
