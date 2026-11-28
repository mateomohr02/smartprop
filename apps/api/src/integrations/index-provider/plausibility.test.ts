import type { IndexObservation } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { assessIndexBatch, type PlausibilityStored } from "./plausibility.js";

const obs = (series: "icl" | "ipc", valueDate: string, valueE6: bigint): IndexObservation => ({
  series,
  valueDate,
  valueE6,
});
const stored = (
  valueDate: string,
  valueE6: bigint,
  source: "provider" | "manual" = "provider",
): PlausibilityStored => ({ valueDate, valueE6, source });

describe("assessIndexBatch (O-41)", () => {
  it("revision: 1 % exacto se acepta (limite estricto) y 1,01 % se rechaza", () => {
    const base = [stored("2026-11-20", 10_000_000n)];
    const ok = assessIndexBatch({
      series: "icl",
      observations: [obs("icl", "2026-11-20", 10_100_000n)],
      stored: base,
      before: null,
    });
    expect(ok).toEqual({ ok: true, revisions: 1 });
    const bad = assessIndexBatch({
      series: "icl",
      observations: [obs("icl", "2026-11-20", 10_101_000n)],
      stored: base,
      before: null,
    });
    expect(bad).toEqual({ ok: false, reason: "revision", valueDate: "2026-11-20" });
  });

  it("una revision a la baja tambien cuenta (valor absoluto)", () => {
    const verdict = assessIndexBatch({
      series: "ipc",
      observations: [obs("ipc", "2026-10-01", 98_000_000n)],
      stored: [stored("2026-10-01", 100_000_000n)],
      before: null,
    });
    expect(verdict).toMatchObject({ ok: false, reason: "revision" });
  });

  it("salto: ICL 2 % exacto se acepta y 2,01 % se rechaza; IPC 25 % exacto se acepta y 25,01 % se rechaza", () => {
    const run = (series: "icl" | "ipc", next: bigint) =>
      assessIndexBatch({
        series,
        observations: [obs(series, series === "ipc" ? "2026-11-01" : "2026-11-27", next)],
        stored: [stored(series === "ipc" ? "2026-10-01" : "2026-11-26", 100_000_000n)],
        before: null,
      });
    expect(run("icl", 102_000_000n).ok).toBe(true);
    expect(run("icl", 102_010_000n)).toMatchObject({ ok: false, reason: "jump" });
    expect(run("ipc", 125_000_000n).ok).toBe(true);
    expect(run("ipc", 125_010_000n)).toMatchObject({ ok: false, reason: "jump" });
  });

  it("el vecino anterior puede ser el valor previo al rango o un valor del propio lote", () => {
    expect(
      assessIndexBatch({
        series: "icl",
        observations: [obs("icl", "2026-11-27", 105_000_000n)],
        stored: [],
        before: stored("2026-11-01", 100_000_000n),
      }),
    ).toMatchObject({ ok: false, reason: "jump" });
    expect(
      assessIndexBatch({
        series: "icl",
        observations: [
          obs("icl", "2026-11-26", 100_000_000n),
          obs("icl", "2026-11-27", 101_000_000n),
        ],
        stored: [],
        before: null,
      }),
    ).toEqual({ ok: true, revisions: 0 });
  });

  it("sin vecino anterior (primer valor de la serie) no hay salto que medir", () => {
    expect(
      assessIndexBatch({
        series: "icl",
        observations: [obs("icl", "2026-11-27", 999_000_000n)],
        stored: [],
        before: null,
      }),
    ).toEqual({ ok: true, revisions: 0 });
  });

  it("un valor manual guardado no se compara ni cuenta como revision, pero si es vecino", () => {
    const verdict = assessIndexBatch({
      series: "icl",
      observations: [
        obs("icl", "2026-11-26", 500_000_000n),
        obs("icl", "2026-11-27", 100_500_000n),
      ],
      stored: [stored("2026-11-26", 100_000_000n, "manual")],
      before: null,
    });
    expect(verdict).toEqual({ ok: true, revisions: 0 });
  });
});
