/**
 * Puesta en marcha y casos de uso. Fuente: L09 (onboarding) y D14; redactado para el cliente. El orden real no cambia
 * (la contratacion va antes de armar el sitio), pero se presenta desde lo que la inmobiliaria ve y decide en cada
 * etapa: primero conoce el producto entero, despues lo arma con nosotros y recien publica cuando lo aprueba.
 * Los casos de uso viven en `use-cases.ts` (se muestran tambien en la home).
 */
export const HOW_IT_WORKS = {
  title: "Cómo funciona",
  lead: "Qué resolvés con SmartProp en el día a día, y cómo empezás a usarlo.",
  stepsTitle: "Cómo empezás",
  stepsLead:
    "Antes de contratar, ves cómo funciona. Después lo armamos con tus datos, y tu sitio sale recién cuando lo aprobás.",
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
} as const;
