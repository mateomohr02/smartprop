import {
  OwnerPendingDtoSchema,
  SettlementDetailDtoSchema,
  SettlementListDtoSchema,
} from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import {
  OWNER,
  TODAY,
  issuedSettlement,
  pendingOwner,
  sampleLines,
  settlementDetail,
  summary,
  uuid,
} from "../fixtures";
import { failureText } from "../messages";
import { apiSettlementQuery, parseSettlementSearch, settlementListHref } from "./list-query";
import { changesBetween, exclusionsBody, groupLines, itemsOfLines } from "./items";
import { createPayFormSchema, payableCashAccounts, toPayBody } from "./pay-form";

describe("G8 · las fábricas respetan el contrato de packages/shared", () => {
  it("detalle, lista y pendiente validan contra sus schemas", () => {
    expect(SettlementDetailDtoSchema.safeParse(settlementDetail()).success).toBe(true);
    expect(SettlementDetailDtoSchema.safeParse(issuedSettlement()).success).toBe(true);
    expect(
      SettlementListDtoSchema.safeParse({
        items: [summary(1)],
        page: 1,
        pageSize: 20,
        total: 1,
        totalPages: 1,
      }).success,
    ).toBe(true);
    expect(OwnerPendingDtoSchema.safeParse(pendingOwner()).success).toBe(true);
  });
});

describe("G8 · filtros de la lista en la URL", () => {
  it("ignora valores inválidos y arma la query de la API", () => {
    const parsed = parseSettlementSearch({
      estado: "hackeado",
      propietario: "no-uuid",
      pagina: "-3",
    });
    expect(parsed).toEqual({ filters: { status: "", ownerPersonId: "" }, page: 1 });
    const good = parseSettlementSearch({ estado: "paid", propietario: OWNER.id, pagina: "2" });
    expect(apiSettlementQuery(good.filters, good.page)).toBe(
      `?ownerPersonId=${OWNER.id}&status=paid&page=2`,
    );
    expect(settlementListHref(good.filters, 2)).toBe(
      `/panel/gestion/liquidaciones?propietario=${OWNER.id}&estado=paid&pagina=2`,
    );
    expect(apiSettlementQuery({ status: "", ownerPersonId: "" }, 1)).toBe("");
  });
});

describe("G8 · ítems del borrador", () => {
  it("agrupa cobro, punitorio y honorario de una misma parte y deja afuera el arrastre", () => {
    const items = itemsOfLines(sampleLines());
    expect(items).toHaveLength(3);
    const first = items[0]!;
    expect(first.referenceType).toBe("payment_owner_share");
    expect(first.amount).toBe(50_000_000 + 500_000 - 2_525_000);
    expect(items.some((i) => (i.referenceType as string) === "owner_settlement")).toBe(false);
  });

  it("el cuerpo de exclusiones lleva el conjunto completo y sin arrastre", () => {
    const items = itemsOfLines(sampleLines());
    const body = exclusionsBody(new Set([items[1]!.key]), items);
    expect(body).toEqual({
      excluded: [{ referenceType: items[1]!.referenceType, referenceId: items[1]!.referenceId }],
    });
    expect(exclusionsBody(new Set(), items)).toEqual({ excluded: [] });
  });

  it("agrupa por inmueble con subtotal y el arrastre al final", () => {
    const groups = groupLines(sampleLines());
    expect(groups.map((g) => g.address)).toEqual(["Av. Siempreviva 742", "Calle Falsa 123", null]);
    expect(groups[0]!.subtotal).toBe(BigInt(50_000_000 + 500_000 - 2_525_000 - 1_000_000));
    expect(groups[2]!.subtotal).toBe(-500_000n);
  });

  it("cuenta los cambios entre dos conjuntos", () => {
    expect(changesBetween(new Set(["a"]), new Set(["a"]))).toBe(0);
    expect(changesBetween(new Set(["a"]), new Set(["b"]))).toBe(2);
    expect(changesBetween(new Set(), new Set(["a", "b"]))).toBe(2);
  });
});

describe("G8 · formulario de pago", () => {
  const withCash = { needsCash: true, today: TODAY };
  const noCash = { needsCash: false, today: TODAY };

  it("con neto positivo exige la caja; sin neto positivo no", () => {
    const values = { cashAccountId: "", paidOn: TODAY, reference: "" };
    expect(createPayFormSchema(withCash).safeParse(values).success).toBe(false);
    expect(createPayFormSchema(noCash).safeParse(values).success).toBe(true);
  });

  it("rechaza fecha futura, inválida y referencia larga", () => {
    const base = { cashAccountId: uuid(1), paidOn: TODAY, reference: "" };
    const schema = createPayFormSchema(withCash);
    expect(schema.safeParse({ ...base, paidOn: "2026-11-21" }).success).toBe(false);
    expect(schema.safeParse({ ...base, paidOn: "2026-02-31" }).success).toBe(false);
    expect(schema.safeParse({ ...base, reference: "x".repeat(61) }).success).toBe(false);
    expect(schema.safeParse(base).success).toBe(true);
  });

  it("el cuerpo no lleva caja sin transferencia y descarta la referencia vacía", () => {
    expect(toPayBody({ cashAccountId: uuid(1), paidOn: TODAY, reference: "  " }, noCash)).toEqual({
      paidOn: TODAY,
    });
    expect(
      toPayBody({ cashAccountId: uuid(1), paidOn: TODAY, reference: "TR-1" }, withCash),
    ).toEqual({ cashAccountId: uuid(1), paidOn: TODAY, reference: "TR-1" });
  });

  it("solo ofrece cajas de terceros, activas y de la misma moneda", () => {
    const base = {
      kind: "bank",
      bankName: null,
      accountLast4: null,
      ledgerAccountCode: "1.2",
      balance: 1,
      createdAt: "2026-11-01T12:00:00.000Z",
    } as const;
    const accounts = [
      { ...base, id: uuid(1), name: "A", custody: "third_party", currency: "ARS", isActive: true },
      { ...base, id: uuid(2), name: "B", custody: "own", currency: "ARS", isActive: true },
      { ...base, id: uuid(3), name: "C", custody: "third_party", currency: "USD", isActive: true },
      { ...base, id: uuid(4), name: "D", custody: "third_party", currency: "ARS", isActive: false },
    ] as const;
    expect(payableCashAccounts([...accounts], "ARS").map((a) => a.name)).toEqual(["A"]);
    expect(payableCashAccounts(null, "ARS")).toEqual([]);
  });
});

describe("G8 · textos de error", () => {
  it("cada código del contrato tiene su texto", () => {
    for (const code of [
      "NOTHING_TO_LIQUIDATE",
      "SETTLEMENT_ITEMS_TAKEN",
      "SETTLEMENT_NOT_PAYABLE",
      "INSUFFICIENT_THIRD_PARTY_FUNDS",
    ]) {
      expect(failureText("conflict", code, "texto de la API")).not.toBe("texto de la API");
    }
  });

  it("el 422 del reenvío (O-60) y el 409 de la reversa (O-59) se explican por operación", () => {
    expect(failureText("validation", "VALIDATION_ERROR", "x", "resend")).toContain(
      "no tiene email",
    );
    expect(failureText("conflict", "INVALID_TRANSITION", "x", "reverse")).toContain("se arrastró");
    expect(failureText("conflict", "INVALID_TRANSITION", "x", "issue")).toContain(
      "ya no se puede emitir",
    );
  });
});
