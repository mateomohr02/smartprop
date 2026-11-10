import { describe, expect, it } from "vitest";
import {
  mercadoPagoManifest,
  signCloudinaryParams,
  signMercadoPagoWebhook,
  verifyMercadoPagoSignature,
} from "./signing.js";

describe("Mercado Pago signature", () => {
  it("builds the documented manifest", () => {
    expect(mercadoPagoManifest("123", "req-1", "1700000000")).toBe(
      "id:123;request-id:req-1;ts:1700000000;",
    );
  });

  it("verifies a valid signature and rejects tampered data or wrong secret", () => {
    const header = signMercadoPagoWebhook("secret", "123", "req-1", "1700000000");
    expect(verifyMercadoPagoSignature("secret", header, "123", "req-1")).toBe(true);
    expect(verifyMercadoPagoSignature("secret", header, "124", "req-1")).toBe(false);
    expect(verifyMercadoPagoSignature("other", header, "123", "req-1")).toBe(false);
    expect(verifyMercadoPagoSignature("secret", "garbage", "123", "req-1")).toBe(false);
  });
});

describe("Cloudinary signature", () => {
  it("ignores file/api_key and sorts params", () => {
    const a = signCloudinaryParams({ timestamp: "1", folder: "x", file: "f", api_key: "k" }, "s");
    const b = signCloudinaryParams({ folder: "x", timestamp: "1" }, "s");
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{40}$/);
  });
});
