import { describe, expect, it } from "vitest";
import {
  assertMetricsBeaconConfig,
  localClientIpFallback,
  metricsBeaconEnabled,
  metricsBeaconMode,
} from "./metrics-beacon";

describe("metricsBeaconEnabled", () => {
  it("produccion de Vercel: habilitado", () => {
    expect(metricsBeaconEnabled({ VERCEL_ENV: "production" })).toBe(true);
    expect(metricsBeaconMode({ VERCEL_ENV: "production" })).toBe("production");
  });

  it.each(["preview", "development"])("VERCEL_ENV=%s sin la variable: deshabilitado", (env) => {
    expect(metricsBeaconEnabled({ VERCEL_ENV: env })).toBe(false);
  });

  it("sin VERCEL_ENV y sin la variable (desarrollo o build local): deshabilitado", () => {
    expect(metricsBeaconEnabled({})).toBe(false);
    expect(metricsBeaconEnabled({ NODE_ENV: "production" })).toBe(false);
  });

  it("sin VERCEL_ENV y con SITE_METRICS_BEACON=local: habilitado en modo local", () => {
    expect(metricsBeaconEnabled({ SITE_METRICS_BEACON: "local" })).toBe(true);
    expect(metricsBeaconMode({ SITE_METRICS_BEACON: "local" })).toBe("local");
  });

  it.each(["preview", "development", "production"])(
    "VERCEL_ENV=%s con la variable local: el arranque falla (nunca se habilita en Vercel)",
    (env) => {
      const source = { VERCEL_ENV: env, SITE_METRICS_BEACON: "local" };
      expect(() => metricsBeaconEnabled(source)).toThrow("SITE_METRICS_BEACON");
      expect(() => assertMetricsBeaconConfig(source)).toThrow("VERCEL_ENV");
    },
  );

  it("un valor distinto de local falla en vez de habilitar", () => {
    expect(() => metricsBeaconEnabled({ SITE_METRICS_BEACON: "true" })).toThrow("local");
  });

  it("una variable vacia equivale a no definirla", () => {
    expect(metricsBeaconEnabled({ SITE_METRICS_BEACON: "  " })).toBe(false);
    expect(metricsBeaconEnabled({ VERCEL_ENV: "preview", SITE_METRICS_BEACON: "" })).toBe(false);
  });
});

describe("localClientIpFallback", () => {
  it("solo existe en modo local", () => {
    expect(localClientIpFallback({ SITE_METRICS_BEACON: "local" })).toBe("127.0.0.1");
    expect(localClientIpFallback({ VERCEL_ENV: "production" })).toBeUndefined();
    expect(localClientIpFallback({})).toBeUndefined();
  });
});
