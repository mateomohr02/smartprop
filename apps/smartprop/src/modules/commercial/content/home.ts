/**
 * Mensajes de la home. Fuente: el sitio estatico actual de Smart Business, la landing v2 y `docs/` (D5, A1-A2).
 * No se agregan claims nuevos: sin logos de clientes, sin testimonios, sin cifras. Las listas de cada funcion salen
 * de lo que incluye el plan Base (`plans.ts`).
 */
export const HOME = {
  hero: {
    title: "SmartProp le da a tu inmobiliaria sitio propio y números claros",
    lead: "Mostrá tus propiedades con tu marca y en tu dominio, ordená las consultas y mirá qué funciona. Sin límite de propiedades, de leads ni de usuarios.",
    pilotLabel: "Quiero ser cliente piloto",
  },
  product: {
    title: "SmartProp: el sitio y el panel de gestión para inmobiliarias",
    lead: "Un CMS y un CRM pensados para resolver, en un solo producto, lo que hoy estos negocios resuelven mal o no resuelven: mostrar sus propiedades y entender su propio negocio.",
  },
  features: [
    {
      id: "sitio",
      icon: "globe",
      title: "Tu cartera, con tu marca y en tu dominio",
      text: "Mostrá tus propiedades con una imagen profesional, sin depender exclusivamente de portales externos.",
      points: ["Propiedades con fotos y mapa", "Blog propio", "En el dominio de tu inmobiliaria"],
    },
    {
      id: "crm",
      icon: "users",
      title: "Cada consulta, en un solo lugar",
      text: "Centralizá consultas y seguimiento de prospectos, sin planillas sueltas.",
      points: [
        "Consultas del sitio y carga manual",
        "Estado de cada prospecto",
        "Visitas agendadas",
      ],
    },
    {
      id: "metricas",
      icon: "chart",
      title: "Sabé qué está funcionando",
      text: "Datos de propiedades, leads y campañas para decidir con información, no con intuición.",
      points: [
        "Visitas y consultas por propiedad",
        "Links con UTM para tus campañas",
        "Búsquedas sin resultados",
      ],
    },
  ],
  problem: {
    title: "Las inmobiliarias venden con las herramientas equivocadas",
    lead: "Sobre todo las pequeñas y medianas: hoy dependen casi por completo de portales de terceros para mostrar sus propiedades, y no tienen forma real de saber qué está funcionando.",
    items: [
      {
        icon: "repeat",
        title: "Fricción sin fin",
        text: "Muchas consultas, agendas de visitas y conversaciones eternas con prospectos que, al final, terminan diciendo que no.",
      },
      {
        icon: "globe",
        title: "Dependencia de terceros",
        text: "Sin un sitio propio y profesional, la marca de la inmobiliaria queda diluida dentro de portales genéricos.",
      },
      {
        icon: "trend-down",
        title: "Cero visibilidad",
        text: "Sin métricas de propiedades, leads ni campañas, cada decisión se toma a ciegas.",
      },
    ],
  },
  first: {
    title: "SmartProp es el primero. No el único.",
    lead: "Smart Business nació como agencia de desarrollo web. Hoy construimos algo distinto: una empresa de software con productos propios, pensados industria por industria. SmartProp es nuestro punto de partida en real estate, y la base para llevar soluciones a medida a otros rubros en el futuro.",
    items: [
      {
        title: "Real estate: SmartProp",
        text: "En desarrollo activo. Primeros clientes piloto.",
        active: true,
      },
      {
        title: "Próximas industrias",
        text: "Estamos evaluando qué rubro sigue. Si tu negocio tiene un problema parecido, contanos.",
        active: false,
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
    text: "Contanos sobre tu inmobiliaria y te mostramos el panel de administración en una llamada.",
  },
} as const;
