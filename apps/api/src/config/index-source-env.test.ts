import { describe, expect, it } from "vitest";
import { EnvError, loadWorkerEnv } from "./env.js";

const base = {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://u:p@localhost:5434/db",
  DATA_ENCRYPTION_KEY: "a".repeat(43) + "=",
};

describe("fuentes de indices (GM3-03)", () => {
  it("son opcionales: sin ellas el worker no programa el job", () => {
    const env = loadWorkerEnv(base);
    expect(env.INDEX_ICL_SOURCE_URL).toBeUndefined();
    expect(env.INDEX_IPC_SOURCE_URL).toBeUndefined();
    expect(env.WORKER_INDEX_SYNC_INTERVAL_MS).toBe(21_600_000);
  });

  it("aceptan una URL https", () => {
    const env = loadWorkerEnv({
      ...base,
      INDEX_ICL_SOURCE_URL: "https://api.example.test/estadisticas/v3.0/monetarias/40",
      INDEX_IPC_SOURCE_URL: "https://apis.example.test/series/api/series/?ids=abc",
      WORKER_INDEX_SYNC_INTERVAL_MS: "3600000",
    });
    expect(env.INDEX_ICL_SOURCE_URL).toBe(
      "https://api.example.test/estadisticas/v3.0/monetarias/40",
    );
    expect(env.WORKER_INDEX_SYNC_INTERVAL_MS).toBe(3_600_000);
  });

  it.each([
    "http://api.example.test/x",
    "https://user:pass@api.example.test/x",
    "https://api.example.test/x#frag",
    "no-es-una-url",
  ])("rechaza %s sin eco del valor", (value) => {
    try {
      loadWorkerEnv({ ...base, INDEX_ICL_SOURCE_URL: value });
      throw new Error("deberia fallar");
    } catch (error) {
      expect(error).toBeInstanceOf(EnvError);
      expect((error as Error).message).toContain("INDEX_ICL_SOURCE_URL");
      expect((error as Error).message).not.toContain("pass@");
    }
  });
});
