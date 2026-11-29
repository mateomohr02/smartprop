/** Error de un job de email de gestion. Su mensaje es fijo: nunca lleva emails, nombres, montos ni claves de objetos. */
export class ManagementEmailJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManagementEmailJobError";
  }
}
