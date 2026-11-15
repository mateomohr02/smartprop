import { z } from "zod";

/** Medio de cobro (`Subscription.paymentProvider`, `Payment.provider`; D7). Extensible: hoy solo Mercado Pago. */
export const PAYMENT_PROVIDERS = ["mercadopago"] as const;
export const PaymentProviderSchema = z.enum(PAYMENT_PROVIDERS, "El medio de cobro no es válido");
export type PaymentProvider = z.infer<typeof PaymentProviderSchema>;
