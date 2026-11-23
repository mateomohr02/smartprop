import { beforeAll, describe, expect, it } from "vitest";
import { appRedirect } from "./app-redirect";

beforeAll(() => {
  process.env.NEXT_PUBLIC_API_URL = "https://api.example.test/api/v1";
  process.env.NEXT_PUBLIC_APP_URL = "https://example.test/smartprop";
  process.env.SMARTPROP_SERVER_SECRET = "p".repeat(40);
});

describe("appRedirect", () => {
  it("arma la URL publica de la app con su basePath, sin cache", () => {
    const response = appRedirect("/ingresar?next=%2Fpanel");
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "https://example.test/smartprop/ingresar?next=%2Fpanel",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each(["ingresar", "//evil.example", "/\\evil.example", "https://evil.example/x"])(
    "rechaza una ruta que no es interna: %s",
    (path) => {
      expect(() => appRedirect(path)).toThrow();
    },
  );
});
