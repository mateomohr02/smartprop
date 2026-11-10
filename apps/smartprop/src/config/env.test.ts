import { describe, expect, it } from "vitest";
import { parseEnv } from "./env";

const valid = {
  NEXT_PUBLIC_API_URL: "https://api.example.test/api/v1",
  NEXT_PUBLIC_APP_URL: "https://example.test/smartprop",
  NODE_ENV: "production",
};

describe("parseEnv", () => {
  it("acepta un entorno valido", () => {
    expect(parseEnv(valid)).toEqual(valid);
  });

  it("usa development si NODE_ENV falta", () => {
    const { NODE_ENV: _omit, ...rest } = valid;
    expect(parseEnv(rest).NODE_ENV).toBe("development");
  });

  it("falla si falta la URL de la API, nombrando la variable", () => {
    const { NEXT_PUBLIC_API_URL: _omit, ...rest } = valid;
    expect(() => parseEnv(rest)).toThrow(/NEXT_PUBLIC_API_URL/);
  });

  it("falla con una URL invalida", () => {
    expect(() => parseEnv({ ...valid, NEXT_PUBLIC_APP_URL: "no-es-url" })).toThrow(
      /NEXT_PUBLIC_APP_URL/,
    );
  });

  it("falla con un NODE_ENV desconocido", () => {
    expect(() => parseEnv({ ...valid, NODE_ENV: "staging" })).toThrow(/NODE_ENV/);
  });
});
