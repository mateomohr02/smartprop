/**
 * Mensajes de la home. Fuente: el sitio estatico actual de Smart Business y `docs/` (D5, A1-A2). No se agregan
 * claims nuevos: sin logos de clientes, sin testimonios, sin cifras.
 */
export const HOME = {
  hero: {
    eyebrow: "SmartProp para inmobiliarias",
    title: "SmartProp: la suite de gestión para inmobiliarias",
    lead: "Un CMS y un CRM pensados para resolver, en un solo producto, lo que hoy estas empresas resuelven mal o no resuelven: mostrar sus propiedades y entender su propio negocio.",
  },
  problem: {
    title: "Las inmobiliarias venden con las herramientas equivocadas",
    lead: "Sobre todo las pequeñas y medianas: hoy dependen casi por completo de portales de terceros para mostrar sus propiedades, y no tienen forma real de saber qué está funcionando.",
    items: [
      {
        title: "Fricción sin fin",
        text: "Muchas consultas, agendas de visitas y conversaciones eternas con prospectos que, al final, terminan diciendo que no.",
      },
      {
        title: "Dependencia de terceros",
        text: "Sin un sitio propio y profesional, la marca de la inmobiliaria queda diluida dentro de portales genéricos.",
      },
      {
        title: "Cero visibilidad",
        text: "Sin métricas de propiedades, leads ni campañas, cada decisión se toma a ciegas.",
      },
    ],
  },
  product: {
    title: "Qué incluye SmartProp",
    items: [
      {
        title: "Sitio de propiedades propio",
        text: "Mostrá tu cartera con una marca profesional y en tu propio dominio, sin depender exclusivamente de portales externos.",
      },
      {
        title: "CRM de leads",
        text: "Centralizá consultas y seguimiento de prospectos en un solo lugar, sin planillas sueltas.",
      },
      {
        title: "Métricas reales",
        text: "Datos de propiedades, leads y campañas para tomar decisiones con información, no con intuición.",
      },
    ],
  },
  model: {
    title: "Un modelo simple, sin letra chica",
    items: [
      "Suscripción mensual, sin comisión por operación cerrada.",
      "Sin límites de propiedades, de leads ni de usuarios.",
      "Los planes se diferencian por funcionalidades, no por límites de uso.",
    ],
  },
  upcoming: {
    title: "Próximamente",
    text: "Gestión inmobiliaria, informe de mercado de tu zona e inteligencia artificial. No forman parte del producto inicial: son los siguientes pasos una vez que el core de SmartProp esté en producción.",
  },
  cta: {
    title: "¿Listo para dar el siguiente paso?",
    text: "Contanos sobre tu inmobiliaria y te mostramos SmartProp en una llamada.",
  },
} as const;
