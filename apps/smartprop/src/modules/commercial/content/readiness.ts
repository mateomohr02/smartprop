import { isProductionEnv } from "@/config/indexing";
import { COMMERCIAL_CONTACT } from "./contact";
import { HOME } from "./home";
import { HOW_IT_WORKS } from "./how-it-works";
import { COMMERCIAL_PRIVACY_POLICY_NOTE } from "./legal";
import { PENDING } from "./pending";
import { PRIVACY } from "./privacy";
import { PLAN_CARDS } from "./plans";
import { PRICING_COPY, PRICING_IS_PLACEHOLDER } from "./pricing";
import { USE_CASES } from "./use-cases";

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) collectStrings(item, out);
  else if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) collectStrings(item, out);
  }
  return out;
}

/** Lo que falta resolver antes de publicar el sitio comercial (vacio = listo). */
export function pendingBeforePublishing(): string[] {
  const pending: string[] = [];
  if (PRICING_IS_PLACEHOLDER) {
    pending.push("Los precios son valores de prueba (content/pricing.ts)");
  }
  const texts = collectStrings([
    HOME,
    HOW_IT_WORKS,
    USE_CASES,
    PLAN_CARDS,
    PRICING_COPY,
    PRIVACY,
    COMMERCIAL_CONTACT,
    COMMERCIAL_PRIVACY_POLICY_NOTE,
  ]);
  for (const text of texts) {
    if (text.includes(PENDING.slice(0, -1))) pending.push(text);
  }
  return pending;
}

/** En produccion el sitio comercial no se publica con precios de prueba ni con textos sin completar. */
export function assertReadyToPublish(vercelEnv: string | undefined): void {
  if (!isProductionEnv(vercelEnv)) return;
  const pending = pendingBeforePublishing();
  if (pending.length > 0) {
    throw new Error(`El sitio comercial no se puede publicar: ${pending.join(" | ")}`);
  }
}
