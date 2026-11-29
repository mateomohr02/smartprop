/** Textos de interfaz de la configuracion de la gestion (G15). */
export const MESSAGES = {
  title: "Configuración de la gestión",
  intro:
    "Cómo se numeran los recibos, quién puede cobrar y cuándo te avisamos de lo que necesita atención.",
  back: "Volver al resumen",
  loading: "Cargando la configuración",
  readOnly:
    "Solo el dueño de la inmobiliaria puede cambiar la configuración. Acá la podés consultar.",
  receipts: {
    title: "Recibos",
    pointOfSale: "Punto de numeración",
    hint: "Va al principio del número de cada recibo. Es una numeración interna, no un punto de venta fiscal.",
    preview: (number: string) => `Así se va a ver un recibo: ${number}`,
  },
  collecting: {
    title: "Quién cobra",
    agentsCanCollect: "Los agentes pueden registrar cobros",
    agentsHint:
      "El agente ve y registra cobros y las cajas donde entran, pero no ve los honorarios. El dueño y los administradores siempre pueden cobrar.",
  },
  alerts: {
    title: "Plazos de las alertas",
    unsettledOwnerAlertDays: "Propietario sin liquidar",
    unsettledHint:
      "Avisamos cuando un propietario tiene saldo a favor y pasan estos días sin liquidarle.",
    contractEndAlertDays: "Contrato por vencer",
    contractEndHint: "Avisamos cuando faltan estos días o menos para que termine un contrato.",
    adjustmentLeadDays: "Anticipación del ajuste",
    adjustmentHint: "Preparamos la propuesta de ajuste de alquiler con estos días de anticipación.",
    unit: "días",
  },
  digest: {
    title: "Resumen diario por email",
    enabled: "Enviar un resumen diario de alertas por email",
    hint: "El email lleva solo cantidades de alertas, sin nombres. Las alertas siguen en el panel aunque lo apagues.",
  },
  lastRuns: {
    title: "Última revisión automática",
    alerts: "Alertas",
    adjustments: "Ajustes",
    never: "Todavía no corrió",
  },
  save: "Guardar la configuración",
  saving: "Guardando…",
  saved: "Guardamos la configuración.",
  noChanges: "No hay cambios para guardar.",
  error: {
    title: "No pudimos cargar la configuración",
    text: "Tuvimos un problema al conectarnos. Probá de nuevo en unos segundos.",
    retry: "Reintentar",
  },
} as const;
