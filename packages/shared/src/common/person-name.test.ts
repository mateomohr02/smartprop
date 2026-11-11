import { describe, expect, it } from "vitest";
import { PersonNameSchema } from "./index.js";

describe("PersonNameSchema", () => {
  it("acepta acentos, eñes y apóstrofos", () => {
    for (const n of ["Ana Pérez", "Nuño Muñoz", "José Ñandú", "D'Alessandro", "李雷"]) {
      expect(PersonNameSchema.safeParse(n).success).toBe(true);
    }
  });

  it("recorta los espacios de los bordes", () => {
    expect(PersonNameSchema.parse("  Ana Pérez \t")).toBe("Ana Pérez");
  });

  it("acepta 1 y 120 caracteres; rechaza 121", () => {
    expect(PersonNameSchema.safeParse("A").success).toBe(true);
    expect(PersonNameSchema.safeParse("a".repeat(120)).success).toBe(true);
    const r = PersonNameSchema.safeParse("a".repeat(121));
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues[0]?.message).toBe("El nombre no puede superar los 120 caracteres");
    }
  });

  it("rechaza vacío y solo espacios", () => {
    for (const n of ["", "   ", "\t \n"]) {
      const r = PersonNameSchema.safeParse(n);
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.issues[0]?.message).toBe("El nombre es obligatorio");
    }
  });

  it("rechaza caracteres de control en cualquier posición", () => {
    for (const n of ["Ana\u0000", "An\na", "An\u0007a", "Ana\u007Fx", "A\u0085na", "A\tna"]) {
      const r = PersonNameSchema.safeParse(n);
      expect(r.success).toBe(false);
      if (!r.success) {
        expect(r.error.issues[0]?.message).toBe("El nombre contiene caracteres no permitidos");
      }
    }
  });

  it("rechaza tipos que no son texto", () => {
    expect(PersonNameSchema.safeParse(undefined).success).toBe(false);
    expect(PersonNameSchema.safeParse(42).success).toBe(false);
  });
});
