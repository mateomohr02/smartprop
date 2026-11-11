import { describe, expect, it } from "vitest";
import { parseEnv, parseServerEnv } from "./env";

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

describe("parseServerEnv", () => {
  // Los valores se arman en runtime: los literales con forma de secreto los marca gitleaks.
  const secret = "s".repeat(32);

  it("acepta un secreto de 32 caracteres o mas", () => {
    expect(parseServerEnv({ SMARTPROP_SERVER_SECRET: secret })).toEqual({
      SMARTPROP_SERVER_SECRET: secret,
    });
  });

  it("falla si falta o es corto, sin repetir el valor", () => {
    expect(() => parseServerEnv({})).toThrow(/SMARTPROP_SERVER_SECRET/);
    const short = "x".repeat(31);
    expect(() => parseServerEnv({ SMARTPROP_SERVER_SECRET: short })).toThrow(
      /SMARTPROP_SERVER_SECRET/,
    );
    try {
      parseServerEnv({ SMARTPROP_SERVER_SECRET: short });
    } catch (error) {
      expect(String(error)).not.toContain(short);
    }
  });
});
