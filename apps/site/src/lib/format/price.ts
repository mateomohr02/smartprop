import type { PriceCurrency } from "@smartprop/shared/enums";
import { LOCALE_HREFLANG, type Locale, type PublicPrice } from "@smartprop/shared/site";

/**
 * Precio para mostrar. Los montos son enteros en la unidad MINIMA (centavos): se convierten a texto decimal exacto
 * (sin `float`) y se les da formato con `Intl` segun el idioma. `currencyDisplay: "code"` muestra `USD 145.000`
 * como el prototipo (S2/S3); sin decimales cuando el monto es entero.
 */
export function formatMinorAmount(minor: number, currency: PriceCurrency, locale: Locale): string {
  if (!Number.isSafeInteger(minor) || minor < 0) throw new RangeError("Monto invalido");
  const whole = Math.trunc(minor / 100);
  const cents = minor % 100;
  const decimal =
    cents === 0 ? String(whole) : `${String(whole)}.${String(cents).padStart(2, "0")}`;
  return new Intl.NumberFormat(LOCALE_HREFLANG[locale], {
    style: "currency",
    currency,
    currencyDisplay: "code",
    minimumFractionDigits: cents === 0 ? 0 : 2,
    maximumFractionDigits: 2,
    // Un string decimal evita pasar por `number` (Intl.NumberFormat v3 lo formatea exacto).
  }).format(decimal as unknown as number);
}

/** `null` si el precio esta oculto (el sitio muestra "Consultar precio"). */
export function formatPublicPrice(price: PublicPrice, locale: Locale): string | null {
  return price.visible ? formatMinorAmount(price.amount, price.currency, locale) : null;
}

/** Las expensas son siempre en ARS (D7). */
export function formatExpenses(amountArs: number, locale: Locale): string {
  return formatMinorAmount(amountArs, "ARS", locale);
}
