import { describe, expect, it } from "vitest";
import { cookieMaxAgeSeconds, isPreviewSessionId } from "./session-cookie";

describe("isPreviewSessionId", () => {
  it("acepta la forma del contrato (43 a 64 caracteres base64url) y nada mas", () => {
    expect(isPreviewSessionId("a".repeat(43))).toBe(true);
    expect(isPreviewSessionId("A-_".repeat(20) + "abcd")).toBe(true);
    expect(isPreviewSessionId("a".repeat(64))).toBe(true);
    for (const bad of [
      undefined,
      "",
      "a".repeat(42),
      "a".repeat(65),
      `${"a".repeat(43)}.`,
      "../".repeat(20),
    ]) {
      expect(isPreviewSessionId(bad), String(bad)).toBe(false);
    }
  });
});

describe("cookieMaxAgeSeconds", () => {
  const now = Date.parse("2026-11-15T12:00:00.000Z");
  it("es lo que le queda a la sesion, con tope de 900 s y minimo de 1 s", () => {
    expect(cookieMaxAgeSeconds("2026-11-15T12:02:00.000Z", now)).toBe(120);
    expect(cookieMaxAgeSeconds("2026-11-15T14:00:00.000Z", now)).toBe(900);
    expect(cookieMaxAgeSeconds("2026-11-15T11:00:00.000Z", now)).toBe(1);
    expect(cookieMaxAgeSeconds("no-es-una-fecha", now)).toBe(900);
  });
});
