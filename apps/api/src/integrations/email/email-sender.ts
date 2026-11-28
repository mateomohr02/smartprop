/**
 * Envio de emails transaccionales (L03, D17) detras de una interfaz: el worker nunca llama al proveedor desde otro
 * lugar. Hay una implementacion real (`ResendEmailSender`, API de Resend) y una falsa en memoria
 * (`FakeEmailSender`). Las pruebas NUNCA llaman a Resend real.
 *
 * Cuerpo multipart: texto plano (siempre) y HTML opcional con el estilo de la inmobiliaria. El HTML lo arma SOLO el layout
 * comun (`html-layout.ts`), que escapa todo texto: nada de lo que escribe el visitante llega como marcado.
 */
export interface EmailAddress {
  /** Direccion (`persona@dominio.tld`). Sin espacios, comillas ni angulos. */
  address: string;
  /** Nombre visible opcional. Sin saltos de linea ni caracteres de control. */
  name?: string;
}

/**
 * Adjunto de un email (liquidaciones y recibos en PDF de la gestion; arquitectura "Emails por outbox"). Va por *expand*: un
 * mensaje sin `attachments` no cambia. El contenido ya viene resuelto (el handler lo lee de `DocumentStorage` al enviar): el
 * emisor no lee ni la red ni el disco para armar un adjunto.
 */
export interface EmailAttachment {
  /** Nombre del archivo. Se sanea al enviar (`sanitizeAttachmentFilename`): sin rutas, controles, comillas ni angulos. */
  filename: string;
  /** Solo `application/pdf`, `image/png` o `image/jpeg` (los tipos que admite `Document`). */
  contentType: string;
  content: Buffer;
}

export const ATTACHMENT_CONTENT_TYPES = ["application/pdf", "image/png", "image/jpeg"] as const;
/** Cantidad maxima de adjuntos por mensaje. */
export const MAX_ATTACHMENTS = 5;
/** Tope del total de bytes adjuntos por mensaje (10 MB; Resend admite 40 MB con la codificacion base64). */
export const MAX_ATTACHMENTS_BYTES = 10 * 1024 * 1024;
const MAX_FILENAME = 120;

/**
 * Nombre de archivo seguro para una cabecera MIME: sin rutas (se queda con lo que sigue al ultimo `/` o `\`), sin caracteres
 * de control ni de direccion de lectura, sin comillas, angulos, `:`, `;`, `*`, `?`, `|` ni `%`, sin puntos ni espacios en los
 * extremos y a lo sumo 120 caracteres (conserva la extension). Devuelve `""` si no queda nada.
 */
export function sanitizeAttachmentFilename(value: string): string {
  const base = value.normalize("NFKC").split(/[\\/]/).pop() ?? "";
  const clean = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
    .replace(/[<>"':;*?|%]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (clean.length <= MAX_FILENAME) return clean;
  const dot = clean.lastIndexOf(".");
  const extension = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : "";
  return `${clean.slice(0, MAX_FILENAME - extension.length).trimEnd()}${extension}`;
}

export interface EmailMessage {
  from: EmailAddress;
  /** Una o mas direcciones. El worker envia un mensaje por destinatario (los agentes no ven las direcciones de los otros). */
  to: readonly string[];
  /** Direccion de respuesta (opcional). */
  replyTo?: string;
  subject: string;
  /** Cuerpo en texto plano (siempre presente: es la version alternativa del HTML). */
  text: string;
  /** Cuerpo HTML opcional (del layout comun: tablas y estilos en linea, sin scripts ni recursos remotos salvo el logo). */
  html?: string;
  /** Clave de idempotencia (la del job del outbox): el proveedor no duplica un envio repetido con la misma clave. */
  idempotencyKey: string;
  /** Adjuntos opcionales (PDF, PNG o JPEG; hasta 5 y 10 MB en total). Sin ellos, el mensaje es el de siempre. */
  attachments?: readonly EmailAttachment[];
  /** Se cancela cuando vence la reserva del job. */
  signal?: AbortSignal;
}

export interface EmailSender {
  /** Lanza `EmailSendError` si el proveedor no responde o rechaza el mensaje. */
  send(message: EmailMessage): Promise<void>;
}

export type EmailSendErrorCode =
  /** Sin respuesta (timeout, red, redireccion) o 5xx/429: se reintenta. */
  | "unavailable"
  /** El proveedor rechazo el mensaje (4xx): clave, remitente o contenido invalidos. El job se reintenta igual (puede ser una verificacion de dominio en curso). */
  | "rejected"
  /** El mensaje no pasa la validacion local (cabeceras con saltos de linea, direcciones invalidas): nunca sale. */
  | "invalid_message";

/** El mensaje y los campos NUNCA llevan direcciones, el asunto, el cuerpo ni la respuesta del proveedor: solo el codigo y el status. */
export class EmailSendError extends Error {
  readonly code: EmailSendErrorCode;
  readonly status: number | undefined;

  constructor(code: EmailSendErrorCode, status?: number) {
    super(`Envio de email: ${code}${status === undefined ? "" : ` (HTTP ${String(status)})`}`);
    this.name = "EmailSendError";
    this.code = code;
    this.status = status;
  }
}

/** Tope del cuerpo HTML (Gmail recorta cerca de 102 KB). */
const MAX_HTML = 100_000;
const ADDRESS = /^[^@\s<>",;()\\]+@[^@\s<>",;()\\]+\.[^@\s<>",;()\\]+$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

export function isSafeAddress(value: string): boolean {
  return value.length <= 254 && ADDRESS.test(value);
}

/**
 * Validacion local previa a cualquier envio (real o falso): una cabecera con saltos de linea permitiria inyectar
 * cabeceras (`Bcc:`); una direccion con angulos o comillas, falsificar el remitente.
 */
export function assertSafeMessage(message: EmailMessage): void {
  const addresses = [
    message.from.address,
    ...message.to,
    ...(message.replyTo ? [message.replyTo] : []),
  ];
  if (message.to.length === 0 || message.to.length > 50) {
    throw new EmailSendError("invalid_message");
  }
  if (!addresses.every(isSafeAddress)) throw new EmailSendError("invalid_message");
  const name = message.from.name;
  if (name !== undefined && (CONTROL.test(name) || /[<>"]/.test(name) || name.length > 120)) {
    throw new EmailSendError("invalid_message");
  }
  if (
    CONTROL.test(message.subject) ||
    message.subject.length === 0 ||
    message.subject.length > 200
  ) {
    throw new EmailSendError("invalid_message");
  }
  if (message.text.length === 0 || message.text.length > 20_000) {
    throw new EmailSendError("invalid_message");
  }
  if (message.html !== undefined && (message.html.length === 0 || message.html.length > MAX_HTML)) {
    throw new EmailSendError("invalid_message");
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9:_.-]{0,159}$/.test(message.idempotencyKey)) {
    throw new EmailSendError("invalid_message");
  }
  if (message.attachments !== undefined) assertSafeAttachments(message.attachments);
}

function assertSafeAttachments(attachments: readonly EmailAttachment[]): void {
  if (attachments.length > MAX_ATTACHMENTS) throw new EmailSendError("invalid_message");
  let total = 0;
  for (const attachment of attachments) {
    const allowed = (ATTACHMENT_CONTENT_TYPES as readonly string[]).includes(
      attachment.contentType,
    );
    if (
      !allowed ||
      !Buffer.isBuffer(attachment.content) ||
      attachment.content.length === 0 ||
      sanitizeAttachmentFilename(attachment.filename) === ""
    ) {
      throw new EmailSendError("invalid_message");
    }
    total += attachment.content.length;
  }
  if (total > MAX_ATTACHMENTS_BYTES) throw new EmailSendError("invalid_message");
}
