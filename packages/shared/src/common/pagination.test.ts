import { describe, expect, it } from "vitest";
import { MAX_PAGE, paginationShape } from "./pagination.schema.js";
import { z } from "zod";

const Query = z.object({ ...paginationShape });

describe("paginationShape · page", () => {
  it("válido: 1, el tope y el valor por defecto", () => {
    expect(Query.parse({}).page).toBe(1);
    expect(Query.parse({ page: "1" }).page).toBe(1);
    expect(Query.parse({ page: String(MAX_PAGE) }).page).toBe(MAX_PAGE);
  });

  it("inválido: 0, negativo, decimal, texto y por encima del tope (sin 500 por un OFFSET enorme)", () => {
    for (const page of ["0", "-1", "1.5", "abc", String(MAX_PAGE + 1), "9007199254740993"]) {
      expect(Query.safeParse({ page }).success, page).toBe(false);
    }
  });
});
