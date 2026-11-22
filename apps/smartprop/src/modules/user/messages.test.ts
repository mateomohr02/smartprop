import { describe, expect, it } from "vitest";
import { failureText, waitText } from "./messages";

describe("waitText", () => {
  it.each([
    [1, "1 segundo"],
    [45, "45 segundos"],
    [59.2, "60 segundos"],
    [60, "1 minuto"],
    [61, "2 minutos"],
    [900, "15 minutos"],
  ])("%s s -> %s (redondeo hacia arriba)", (seconds, text) => {
    expect(waitText(seconds)).toBe(text);
  });
});

describe("failureText · 429", () => {
  it("con Retry-After dice cuanto esperar; sin el, un texto generico", () => {
    expect(failureText("rate_limited", "", 180)).toBe(
      "Hiciste muchos intentos seguidos. Esperá 3 minutos y probá de nuevo.",
    );
    expect(failureText("rate_limited", "")).toBe(
      "Hiciste muchos intentos seguidos. Esperá un momento y probá de nuevo.",
    );
  });
});
