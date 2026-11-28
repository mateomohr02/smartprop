import { describe, expect, it } from "vitest";
import { buildPaymentPosting, type PostingLine } from "./collections.logic.js";

const GARCIA = "00000000-0000-4000-8000-0000000000a1";
const LOPEZ = "00000000-0000-4000-8000-0000000000a2";
const CASH = { code: "1.2", cashAccountId: "00000000-0000-4000-8000-0000000000c1" } as const;
const CONTRACT = "00000000-0000-4000-8000-0000000000d1";

const sum = (lines: readonly PostingLine[], direction: "debit" | "credit"): bigint =>
  lines.filter((l) => l.direction === direction).reduce((total, l) => total + l.amount, 0n);

describe("buildPaymentPosting: neto negativo (O-43, honorario mayor que el bruto de un propietario)", () => {
  it("un neto negativo se asienta como Debe 2.1 y el asiento balancea", () => {
    const lines = buildPaymentPosting({
      cash: CASH,
      contractId: CONTRACT,
      amount: 1n,
      lateFeeAmount: 0n,
      agencyLateFeeAmount: 0n,
      owners: [
        { personId: GARCIA, grossAmount: 1n, netAmount: 1n, feeAmount: 0n },
        { personId: LOPEZ, grossAmount: 0n, netAmount: -1n, feeAmount: 1n },
      ],
    });
    const at = (code: string, direction: "debit" | "credit") =>
      lines
        .filter((l) => l.account.code === code && l.direction === direction)
        .map((l) => l.amount);
    expect(at("2.1", "debit")).toEqual([1n]);
    expect(at("2.1", "credit")).toEqual([1n]);
    expect(sum(lines, "debit")).toBe(sum(lines, "credit"));
  });
});
