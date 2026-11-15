import { PREVIEW_CACHE_CONTROL, PREVIEW_ROBOTS_TAG } from "@smartprop/shared/admin";
import { describe, expect, it } from "vitest";
import {
  DRAFT_MODE_COOKIE,
  PREVIEW_CACHE_CONTROL_VALUE,
  PREVIEW_ROBOTS_VALUE,
  previewHeadersRule,
  previewRoutesHeadersRule,
} from "./preview-headers";

describe("cabeceras de la vista previa", () => {
  it("coinciden con las constantes del contrato (la API las usa en el canje)", () => {
    expect(PREVIEW_CACHE_CONTROL_VALUE).toBe(PREVIEW_CACHE_CONTROL);
    expect(PREVIEW_ROBOTS_VALUE).toBe(PREVIEW_ROBOTS_TAG);
  });

  it("la regla solo aplica con la cookie del draft mode: el camino normal no cambia", () => {
    const rule = previewHeadersRule();
    expect(rule.source).toBe("/:path*");
    expect(rule.has).toEqual([{ type: "cookie", key: DRAFT_MODE_COOKIE }]);
    expect(DRAFT_MODE_COOKIE).toBe("__prerender_bypass");
    expect(Object.fromEntries(rule.headers.map((h) => [h.key, h.value]))).toEqual({
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    });
  });

  it("las rutas /api/preview llevan Referrer-Policy: no-referrer", () => {
    const rule = previewRoutesHeadersRule();
    expect(rule.source).toBe("/api/preview/:path*");
    expect(rule.headers).toEqual([{ key: "Referrer-Policy", value: "no-referrer" }]);
  });
});
