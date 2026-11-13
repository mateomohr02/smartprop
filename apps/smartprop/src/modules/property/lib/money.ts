import { MAX_AMOUNT, type PriceCurrency } from "@smartprop/shared";

/**
 * Montos: la API trabaja con enteros en la unidad minima (centavos en las cuatro monedas del MVP). Aca se
 * convierte entre lo que escribe la persona ("145.000,50") y ese entero SIN pasar nunca por `float`: se
 * separa el texto en parte entera y parte decimal y se arma el entero con aritmetica de enteros.
 */
const MINOR_PER_UNIT = 100;

export type MoneyParse = { ok: true; minor: number | null } | { ok: false; message: string };

const GROUPED = /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/;
const PLAIN = /^\d+(,\d{1,2})?$/;

/**
 * Texto -> entero en la unidad minima. Vacio da `null`. El punto separa miles y la coma los decimales (formato
 * de Argentina): "145.000", "145000", "145.000,50". Cualquier otra forma se rechaza con un mensaje que explica
 * el formato, en vez de adivinar (un "145.5" leido como 1.455 seria un error de precio).
 */
export function parseMoneyInput(text: string): MoneyParse {
  const value = text.trim();
  if (value === "") return { ok: true, minor: null };
  if (!GROUPED.test(value) && !PLAIN.test(value)) {
    return {
      ok: false,
      message:
        "Escribí solo números. Usá punto para los miles y coma para los decimales (145.000,50)",
    };
  }
  const [whole = "", fraction = ""] = value.replaceAll(".", "").split(",");
  const minor = Number(whole) * MINOR_PER_UNIT + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(minor) || minor > MAX_AMOUNT) {
    return { ok: false, message: "El monto es demasiado grande" };
  }
  return { ok: true, minor };
}

function group(whole: number): string {
  return String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** Entero en la unidad minima -> texto editable ("14500050" -> "145.000,50"; sin decimales si son cero). */
export function minorToInput(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return "";
  const whole = Math.floor(minor / MINOR_PER_UNIT);
  const cents = minor % MINOR_PER_UNIT;
  const fraction = cents === 0 ? "" : `,${String(cents).padStart(2, "0")}`;
  return `${group(whole)}${fraction}`;
}

/** "USD 145.000" para mostrar; `Consultar` cuando el precio esta oculto o no cargado. */
export function formatMoney(
  minor: number | null | undefined,
  currency: PriceCurrency,
  visible = true,
): string {
  if (minor === null || minor === undefined || !visible) return "Consultar";
  return `${currency} ${minorToInput(minor)}`;
}
