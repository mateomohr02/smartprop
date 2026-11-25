/**
 * Puesta en marcha y casos de uso. Fuente: L09 (onboarding) y D14; redactado para el cliente. El orden real no cambia
 * (la contratacion va antes de armar el sitio), pero se presenta desde lo que la inmobiliaria ve y decide en cada
 * etapa: primero conoce el producto entero, despues lo arma con nosotros y recien publica cuando lo aprueba.
 * Los casos de uso salen solo de funciones que ya incluye el plan Base (`plans.ts`, `home.ts`): sin cifras ni claims.
 */
export const HOW_IT_WORKS = {
  title: "Cómo funciona",
  lead: "Primero lo conocés entero. Después lo armamos con tus datos. Y se publica recién cuando vos lo aprobás.",
  phases: [
    {
      label: "Antes de decidir",
      title: "Lo ves funcionando",
      steps: [
        {
          title: "Recorrés los sitios de demo",
          text: "Tres inmobiliarias de ejemplo, una por plantilla, con propiedades, fichas, mapa y formulario de consulta. Los ves como los vería un cliente tuyo.",
        },
        {
          title: "Te mostramos el panel por dentro",
          text: "En una llamada te mostramos cómo se cargan propiedades, cómo llegan las consultas y qué métricas vas a ver. Preguntás todo lo que necesites.",
        },
        {
          title: "Comparás los planes con los precios a la vista",
          text: "Base o Premium. Los precios de la suscripción y de la puesta en marcha están publicados, sin letra chica.",
        },
      ],
    },
    {
      label: "Cuando decidís avanzar",
      title: "Lo armamos con vos",
      steps: [
        {
          title: "Contratás online",
          text: "Aceptás los términos y pagás la puesta en marcha y el primer mes con Mercado Pago, ya sabiendo exactamente qué vas a recibir.",
        },
        {
          title: "Nos pasás tu marca y tus datos",
          text: "Logo, colores, textos y datos de contacto, en un formulario.",
        },
        {
          title: "Revisás tu sitio antes de que salga",
          text: "Lo ves en una vista previa privada, que no aparece en buscadores, y ajustás textos y secciones desde el panel.",
        },
      ],
    },
    {
      label: "Cuando lo aprobás",
      title: "Sale con tu nombre",
      steps: [
        {
          title: "Lo publicamos en tu dominio",
          text: "Tu sitio queda en el dominio propio de tu inmobiliaria. No se publica nada sin tu aprobación.",
        },
        {
          title: "Empezás a usarlo",
          text: "Cargás propiedades, recibís consultas en el CRM y mirás tus métricas desde el panel.",
        },
      ],
    },
  ],
  useCases: {
    title: "Para qué te sirve en el día a día",
    lead: "Situaciones de todos los días en una inmobiliaria, y lo que SmartProp te muestra para resolverlas.",
    items: [
      {
        situation: "Una propiedad tiene muchas visitas y casi ninguna consulta",
        answer:
          "Ves visitas y consultas de cada propiedad lado a lado. Sabés cuál revisar: el precio, las fotos o la descripción.",
      },
      {
        situation: "Pagaste una campaña en redes y no sabés si sirvió",
        answer:
          "Armás un link con UTM para cada campaña y ves cuántas visitas y consultas trajo cada una.",
      },
      {
        situation: "Te piden algo que no tenés en cartera",
        answer:
          "Las búsquedas sin resultados te muestran qué zonas y tipos de propiedad busca la gente en tu sitio. Sabés qué salir a captar.",
      },
      {
        situation: "Un propietario te pregunta cómo va su propiedad",
        answer:
          "Le mostrás cuántas visitas y consultas tuvo su publicación, en lugar de un «se está moviendo».",
      },
      {
        situation: "Varias personas atienden las consultas",
        answer:
          "Cada consulta queda en el CRM con su estado y sus visitas agendadas. El equipo las sigue desde el mismo panel y ninguna se pierde.",
      },
      {
        situation: "No querés depender solo de los portales",
        answer:
          "Compartís el link de tu propio sitio, con tu marca, y las consultas te llegan directo a vos.",
      },
    ],
  },
} as const;
