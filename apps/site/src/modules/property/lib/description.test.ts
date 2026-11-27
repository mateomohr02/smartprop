import { describe, expect, it } from "vitest";
import { listingDescriptionOrTitle } from "./description";

describe("listingDescriptionOrTitle (D46)", () => {
  it("devuelve la descripcion cuando la hay", () => {
    expect(listingDescriptionOrTitle({ title: "Casa", description: "Con pileta." })).toBe(
      "Con pileta.",
    );
  });

  it.each(["", "   ", "\n\t \n"])("usa el titulo con descripcion vacia (%j)", (description) => {
    expect(listingDescriptionOrTitle({ title: "Casa en venta", description })).toBe(
      "Casa en venta",
    );
  });

  it("usa el titulo si la descripcion falta", () => {
    expect(listingDescriptionOrTitle({ title: "Casa en venta" })).toBe("Casa en venta");
    expect(listingDescriptionOrTitle({ title: "Casa en venta", description: null })).toBe(
      "Casa en venta",
    );
  });
});
