import { z } from "zod";

/** Avisos de facturación que el panel muestra (P8). El texto vive en el panel (i18n); acá solo el código. */
export const BILLING_NOTICE_CODES = [
  "payment_past_due",
  "panel_blocked",
  "site_suspended",
  "subscription_canceled",
] as const;
export const BillingNoticeCodeSchema = z.enum(
  BILLING_NOTICE_CODES,
  "El código del aviso no es válido",
);
export type BillingNoticeCode = z.infer<typeof BillingNoticeCodeSchema>;

export const BILLING_NOTICE_SEVERITIES = ["warning", "error"] as const;
export const BillingNoticeSeveritySchema = z.enum(
  BILLING_NOTICE_SEVERITIES,
  "La severidad del aviso no es válida",
);
export type BillingNoticeSeverity = z.infer<typeof BillingNoticeSeveritySchema>;
