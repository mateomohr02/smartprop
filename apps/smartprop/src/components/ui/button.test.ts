import { describe, expect, it } from "vitest";
import { buttonVariants } from "./button";

describe("buttonVariants", () => {
  it("la variante de peligro va en el rojo del sistema y no lleva el metal azul", () => {
    const classes = buttonVariants({ variant: "danger" }).split(/\s+/);
    expect(classes).toContain("bg-err");
    expect(classes).not.toContain("btn-metal");
  });

  it("la variante por defecto sigue siendo el metal", () => {
    expect(buttonVariants().split(/\s+/)).toContain("btn-metal");
  });
});
