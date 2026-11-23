import type { UserRole } from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";

/** Textos de interfaz de la gestion de usuarios. El panel no usa libreria de i18n: son constantes. */

export const ROLE_TEXT: Record<UserRole, string> = {
  owner: "Dueño",
  admin: "Administrador",
  agent: "Agente",
  superadmin: "Superadmin",
};

/** Lo que puede hacer cada rol, en palabras de la inmobiliaria (D10). */
export const ROLE_HINTS = {
  admin: "Gestiona todo y puede invitar y desactivar usuarios.",
  agent: "Atiende propiedades y consultas. No ve usuarios ni suscripción.",
} as const;

export const MESSAGES = {
  title: "Usuarios",
  loading: "Cargando los usuarios…",
  errorTitle: "No pudimos cargar los usuarios",
  errorText: "Probá de nuevo en unos minutos. Si el problema sigue, escribinos.",
  retry: "Reintentar",
  notFoundTitle: "Esta pantalla no existe",
  notFoundText: "No encontramos lo que buscás. Volvé al inicio del panel.",
  backHome: "Ir al inicio",
  invite: "Invitar usuario",
  you: "Vos",
  users: {
    heading: "Equipo",
    caption: "Usuarios de la inmobiliaria",
    columns: { name: "Nombre", email: "Email", role: "Rol", status: "Estado", actions: "Acciones" },
    active: "Activo",
    inactive: "Inactivo",
    changeRole: "Cambiar rol",
    changeRoleFor: (name: string) => `Cambiar rol de ${name}`,
    deactivate: "Desactivar",
    deactivateFor: (name: string) => `Desactivar a ${name}`,
    noResults: "No hay usuarios con esos filtros.",
    onlyOwnerHint: "El dueño no se edita acá: su titularidad solo se transfiere.",
  },
  invitations: {
    heading: "Invitaciones pendientes",
    caption: "Invitaciones pendientes",
    emptyTitle: "No hay invitaciones pendientes",
    emptyText: "Las invitaciones que mandes aparecen acá hasta que la persona las acepte o venzan.",
    columns: {
      name: "Nombre",
      email: "Email",
      role: "Rol",
      status: "Estado",
      expires: "Vence",
      actions: "Acciones",
    },
    noResults: "No hay invitaciones con esos filtros.",
    pending: "Pendiente",
    resend: "Reenviar invitación",
    resendFor: (name: string) => `Reenviar invitación a ${name}`,
    resending: "Reenviando…",
    resent: (name: string) => `Enviamos un enlace nuevo a ${name}; vence en 30 minutos.`,
    alreadyAccepted: (name: string) =>
      `${name} ya aceptó la invitación. Actualizamos la lista de usuarios.`,
    expired: (name: string) =>
      `La invitación a ${name} venció y no se puede reenviar. Invitala de nuevo con «Invitar usuario».`,
    notFound: "No encontramos esta invitación. Actualizamos la lista.",
    expires: (date: string) => `Vence el ${date}`,
    hint: "Si la persona ya tiene cuenta en otra inmobiliaria, no puede aceptar y la invitación queda pendiente hasta que venza.",
    errorTitle: "No pudimos cargar las invitaciones",
    errorText: "Probá de nuevo en unos minutos.",
  },
  inviteDialog: {
    title: "Invitar usuario",
    intro: "Le mandamos un email con un enlace para crear su contraseña.",
    name: "Nombre y apellido",
    email: "Email",
    role: "Rol",
    cancel: "Cancelar",
    submit: "Enviar invitación",
    sending: "Enviando…",
    sent: (email: string) => `Invitación enviada a ${email}.`,
  },
  roleDialog: {
    title: (name: string) => `Cambiar el rol de ${name}`,
    role: "Rol",
    cancel: "Cancelar",
    submit: "Guardar rol",
    saving: "Guardando…",
    done: (name: string, role: string) => `${name} ahora es ${role.toLowerCase()}.`,
  },
  deactivateDialog: {
    title: (name: string) => `¿Desactivar a ${name}?`,
    text: "No va a poder volver a entrar al panel y se le cierran todas las sesiones abiertas. Sus datos y su historial se conservan.",
    confirm: "Desactivar usuario",
    done: (name: string) => `${name} quedó desactivado.`,
  },
  ownership: {
    heading: "Titularidad de la cuenta",
    text: "Sos el dueño de la inmobiliaria. Podés pasar la titularidad a otro usuario activo; vos quedás como administrador.",
    button: "Transferir titularidad",
    noCandidates: "Para transferir la titularidad primero tiene que haber otro usuario activo.",
    dialogTitle: "Transferir la titularidad",
    user: "Nuevo dueño",
    userPlaceholder: "Elegí un usuario",
    password: "Tu contraseña",
    passwordHint: "La pedimos para confirmar que sos vos.",
    confirm:
      "Entiendo que voy a pasar a ser administrador, que se cerrará mi sesión y que solo el nuevo dueño podrá volver a transferir la titularidad.",
    cancel: "Cancelar",
    submit: "Transferir titularidad",
    sending: "Transfiriendo…",
    doneTitle: "La titularidad fue transferida",
    doneText: (name: string) =>
      `${name} es ahora el dueño de la cuenta y vos sos administrador. Cerramos tu sesión: volvé a ingresar para continuar.`,
    doneAction: "Volver a ingresar",
  },
  failures: {
    forbidden: "Tu rol no puede hacer esto. Pedile al dueño o a un administrador.",
    notFound: "No encontramos a este usuario. Actualizamos la pantalla.",
    rateLimited: "Hiciste muchos intentos seguidos. Esperá un momento y probá de nuevo.",
    rateLimitedWait: (wait: string) =>
      `Hiciste muchos intentos seguidos. Esperá ${wait} y probá de nuevo.`,
    unavailable: "No pudimos conectarnos con el servidor. Probá de nuevo en unos minutos.",
    unknown: "Ocurrió un error inesperado. Probá de nuevo.",
  },
} as const;

/** `45` -> `45 segundos`; `90` -> `2 minutos`. Redondea hacia arriba: nunca promete menos espera de la real. */
export function waitText(seconds: number): string {
  if (seconds < 60) {
    const s = Math.max(1, Math.ceil(seconds));
    return `${s} ${s === 1 ? "segundo" : "segundos"}`;
  }
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} ${minutes === 1 ? "minuto" : "minutos"}`;
}

/** Texto de un fallo de la API: el caso propio si existe y, si no, el mensaje que mando la API (ya en español). */
export function failureText(
  kind: CallFailureKind,
  apiMessage: string,
  retryAfterSeconds?: number,
): string {
  switch (kind) {
    case "forbidden":
      return MESSAGES.failures.forbidden;
    case "not_found":
      return MESSAGES.failures.notFound;
    case "rate_limited":
      return retryAfterSeconds === undefined
        ? MESSAGES.failures.rateLimited
        : MESSAGES.failures.rateLimitedWait(waitText(retryAfterSeconds));
    case "unavailable":
      return MESSAGES.failures.unavailable;
    case "conflict":
    case "validation":
      return apiMessage || MESSAGES.failures.unknown;
    case "feature":
    case "unknown":
      return MESSAGES.failures.unknown;
  }
}
