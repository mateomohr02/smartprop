import { PENDING } from "./pending";

/** Marcador visible `[A COMPLETAR: detalle]` (empieza igual que `PENDING`, asi que `readiness` lo detecta). */
function todo(detail: string): string {
  return `${PENDING.slice(0, -1)}: ${detail}]`;
}

/**
 * Politica de privacidad de smartbusiness.ar/smartprop (BORRADOR). Todo lo que dice sale de `docs/`
 * (modelo-datos, seguridad-validacion, decisiones D3, D6, D11, D13, D20, D27, D28 y la seccion Privacidad de
 * CLAUDE.md). Los datos de la empresa no estan definidos en `docs/`: van como `[A COMPLETAR: ...]`.
 */
export const PRIVACY_PENDING = {
  legalName: todo("razón social de Smart Business"),
  taxId: todo("CUIT"),
  address: todo("domicilio legal"),
  contactEmail: todo("email de contacto para consultas sobre datos personales"),
  updatedAt: todo("fecha de vigencia de esta política"),
} as const;

export interface PrivacySection {
  id: string;
  title: string;
  paragraphs?: readonly string[];
  items?: readonly string[];
}

export const PRIVACY = {
  title: "Política de privacidad",
  lead: "Qué datos guarda SmartProp, para qué, por cuánto tiempo y cómo ejercer tus derechos.",
  draftNote:
    "Borrador pendiente de revisión: este texto todavía no fue revisado ni aprobado. Los datos de la empresa están marcados como pendientes y deben completarse antes de publicar.",
  sections: [
    {
      id: "responsable",
      title: "Quién es el responsable",
      paragraphs: [
        "SmartProp es un producto de Smart Business: un sitio web propio y un panel de gestión para inmobiliarias.",
      ],
      items: [
        `Responsable: ${PRIVACY_PENDING.legalName}`,
        `CUIT: ${PRIVACY_PENDING.taxId}`,
        `Domicilio: ${PRIVACY_PENDING.address}`,
        `Email para consultas sobre datos personales: ${PRIVACY_PENDING.contactEmail}`,
      ],
    },
    {
      id: "roles",
      title: "Dos roles distintos",
      paragraphs: [
        "Smart Business es responsable de los datos de las personas que usan el panel y de quienes nos escriben desde este sitio comercial.",
        "En cambio, los datos de las personas que consultan en el sitio web de una inmobiliaria pertenecen a esa inmobiliaria. Smart Business los trata por cuenta de ella, para prestar el servicio, y no los usa para otros fines.",
      ],
    },
    {
      id: "usuarios-del-panel",
      title: "Usuarios del panel",
      paragraphs: [
        "Guardamos los datos necesarios para que una persona pueda ingresar y trabajar:",
      ],
      items: [
        "Email, nombre y rol dentro de la inmobiliaria.",
        "Una versión protegida (hash) de la contraseña. Nunca guardamos la contraseña en claro.",
        "Los registros de sesión necesarios para mantenerla abierta, también protegidos (hash). La sesión vive en cookies seguras que los scripts del navegador no pueden leer.",
        "Un registro de auditoría de las acciones realizadas en el panel (quién, qué y cuándo).",
      ],
    },
    {
      id: "google",
      title: "Ingreso con Google",
      paragraphs: [
        "Si está habilitado, podés ingresar con tu cuenta de Google. Solo funciona para una cuenta del panel que ya existe y está activa: Google no crea usuarios.",
        "De Google usamos el email verificado para encontrar tu cuenta la primera vez y guardamos únicamente el identificador de cuenta de Google (sub), para comprobar que sigas siendo la misma persona. No guardamos tu perfil de Google (nombre, foto u otros datos) ni sus tokens, y no accedemos a tu correo, contactos ni otros servicios de Google.",
      ],
    },
    {
      id: "visitantes",
      title: "Personas que consultan en el sitio de una inmobiliaria",
      paragraphs: [
        "Quien navega el sitio de una inmobiliaria no nos entrega datos personales. Solo si envía el formulario de consulta, guardamos lo que completa:",
      ],
      items: [
        "Nombre, y email o teléfono (al menos uno de los dos).",
        "El mensaje, si lo escribe.",
        "La propiedad por la que consulta, el idioma y el origen de la visita (por ejemplo, un buscador o un enlace de campaña).",
        "La constancia de que aceptó el consentimiento, con la versión del texto que vio y la fecha.",
      ],
    },
    {
      id: "contacto-comercial",
      title: "Consultas desde este sitio comercial",
      paragraphs: [
        "Si usás el formulario de contacto de este sitio guardamos tu nombre, email, teléfono (opcional) y mensaje, solo para responderte. A los 90 días se anonimizan.",
      ],
    },
    {
      id: "medicion",
      title: "Cookies, IP y medición",
      items: [
        "Este sitio y los sitios de las inmobiliarias no usan cookies ni almacenamiento del navegador para medir visitas.",
        "No guardamos direcciones IP. Para contar visitantes únicos del día se calcula, en el servidor, un código irreversible que cambia todos los días y no permite identificar a la persona.",
        "Del visitante registramos solo el país y la región que informa la plataforma de alojamiento.",
        "Si una inmobiliaria activa herramientas de terceros (Google Analytics, Meta Pixel o Google Tag Manager), su sitio muestra un aviso y esos scripts no cargan hasta que aceptás.",
        "Con los datos de uso se elaboran estadísticas agregadas y anónimas.",
      ],
    },
    {
      id: "retencion",
      title: "Cuánto tiempo los conservamos",
      items: [
        "Consultas y contactos de una inmobiliaria: se anonimizan a los 24 meses sin actividad, o antes si lo pedís.",
        "Consultas desde este sitio comercial: se anonimizan a los 90 días.",
        "Eventos de medición sin procesar: 30 días. Después quedan solo los resúmenes agregados, sin datos personales.",
        "Registro de auditoría: 2 años. Registro de errores: 90 días. Copias de seguridad: 30 días.",
        "Si una inmobiliaria se da de baja, sus datos personales se conservan 180 días (con su autorización expresa) para poder exportarlos y después se anonimizan de forma irreversible o se borran.",
      ],
    },
    {
      id: "encargados",
      title: "Con quién compartimos datos",
      paragraphs: [
        "No vendemos datos personales. Usamos proveedores que los tratan por nuestra cuenta, solo para prestar el servicio:",
      ],
      items: [
        "Railway: alojamiento de la aplicación y la base de datos.",
        "Vercel: alojamiento de los sitios web.",
        "Cloudflare: DNS, protección delante de la aplicación y verificación anti-spam (Turnstile) en los formularios.",
        "Resend: envío de emails (avisos de consultas, invitaciones y recuperación de contraseña).",
        "Cloudinary: almacenamiento de las fotos de las propiedades.",
        "Mercado Pago: cobro de la suscripción de las inmobiliarias.",
      ],
    },
    {
      id: "seguridad",
      title: "Seguridad",
      paragraphs: [
        "Los datos de cada inmobiliaria están aislados de los de las demás, también a nivel de base de datos. El personal de Smart Business no consulta los contactos ni las consultas de las inmobiliarias. Las contraseñas y los secretos se guardan protegidos, y los datos personales no se incluyen en los registros técnicos.",
      ],
    },
    {
      id: "derechos",
      title: "Tus derechos",
      paragraphs: [
        "Según la Ley 25.326 de Protección de los Datos Personales de la República Argentina, podés acceder a tus datos, rectificarlos, actualizarlos y pedir su supresión, sin costo. Para ejercer estos derechos escribinos al email de contacto indicado arriba; si cargaste tus datos en el sitio de una inmobiliaria, gestionamos el pedido junto con ella.",
        "La Agencia de Acceso a la Información Pública (AAIP) es el órgano de control de la ley y atiende denuncias y reclamos por incumplimientos.",
      ],
    },
    {
      id: "cambios",
      title: "Cambios en esta política",
      paragraphs: [
        "Si cambiamos esta política, publicamos la nueva versión en esta página con su fecha de vigencia.",
        `Vigencia: ${PRIVACY_PENDING.updatedAt}`,
      ],
    },
  ],
} as const satisfies {
  title: string;
  lead: string;
  draftNote: string;
  sections: readonly PrivacySection[];
};
