import { describe, expect, it } from "vitest";
import {
  bankAccount,
  cashBox,
  contractDebt,
  debtInstallment,
  TODAY,
  uuid,
  upcomingInstallment,
} from "../fixtures";
import {
  accountsForMethod,
  createPaymentFormSchema,
  evaluatePaymentForm,
  toPaymentBody,
  type PaymentFormContext,
  type PaymentFormValues,
} from "./payment-form";
import { debtAsOf, previewPayment } from "./preview";
import { apiPaymentQuery, parsePaymentSearch, paymentListHref } from "./list-query";

const bank = bankAccount(1);
const context = (over: Partial<PaymentFormContext> = {}): PaymentFormContext => ({
  debt: contractDebt(),
  today: TODAY,
  canBackdateBeyondLimit: true,
  cashAccounts: [bank, cashBox(2)],
  ...over,
});
const values = (over: Partial<PaymentFormValues> = {}): PaymentFormValues => ({
  receivedOn: TODAY,
  amount: "200.000",
  method: "bank_transfer",
  cashAccountId: bank.id,
  reference: "",
  ...over,
});
const fields = (v: PaymentFormValues, c = context()) =>
  evaluatePaymentForm(v, c).issues.map((issue) => issue.field);

describe("vista previa · allocatePayment sobre la deuda (CO-03)", () => {
  it("cobro parcial con mora: el punitorio va primero y el resto al capital", () => {
    const outcome = previewPayment({
      debt: contractDebt(),
      amount: 20_000_000,
      receivedOn: TODAY,
      today: TODAY,
      canBackdateBeyondLimit: false,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.preview.lateFeeAmount).toBe(500_000);
    expect(outcome.preview.principalAmount).toBe(19_500_000);
    expect(outcome.preview.allocations.map((a) => [a.kind, a.amount])).toEqual([
      ["late_fee", 500_000],
      ["line", 19_500_000],
    ]);
    expect(outcome.preview.installments[0]).toMatchObject({
      statusAfter: "partial",
      capitalPendingAfter: 30_500_000,
    });
  });

  it("un cobro que cubre varias cuotas imputa de la mas vieja a la mas nueva", () => {
    const debt = contractDebt([debtInstallment(), upcomingInstallment()]);
    const outcome = previewPayment({
      debt,
      amount: 70_500_000,
      receivedOn: TODAY,
      today: TODAY,
      canBackdateBeyondLimit: false,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.preview.installments.map((i) => [i.periodMonth, i.statusAfter])).toEqual([
      ["2026-08-01", "paid"],
      ["2026-09-01", "partial"],
    ]);
  });

  it.each([
    ["monto mayor que la deuda", { amount: 60_000_000 }, "PAYMENT_EXCEEDS_DEBT"],
    ["fecha futura", { receivedOn: "2026-08-21" }, "BACKDATE_NOT_ALLOWED"],
  ])("%s devuelve el codigo de la regla", (_name, over, code) => {
    const outcome = previewPayment({
      debt: contractDebt(),
      amount: 10_000_000,
      receivedOn: TODAY,
      today: TODAY,
      canBackdateBeyondLimit: false,
      ...over,
    });
    expect(outcome).toEqual({ ok: false, code });
  });

  it("sin deuda: NOTHING_TO_ALLOCATE; moneda distinta de la caja: CURRENCY_MISMATCH", () => {
    expect(
      previewPayment({
        debt: contractDebt([]),
        amount: 100,
        receivedOn: TODAY,
        today: TODAY,
        canBackdateBeyondLimit: false,
      }),
    ).toEqual({ ok: false, code: "NOTHING_TO_ALLOCATE" });
    expect(
      previewPayment({
        debt: contractDebt(),
        amount: 100,
        receivedOn: TODAY,
        today: TODAY,
        canBackdateBeyondLimit: false,
        cashAccountCurrency: "USD",
      }),
    ).toEqual({ ok: false, code: "CURRENCY_MISMATCH" });
  });

  it("un cobro anterior al ultimo cobro de la cuota es BACKDATE_NOT_ALLOWED", () => {
    const debt = contractDebt([debtInstallment({ lastPaymentOn: "2026-08-18" })]);
    expect(
      previewPayment({
        debt,
        amount: 100,
        receivedOn: "2026-08-15",
        today: TODAY,
        canBackdateBeyondLimit: false,
      }),
    ).toEqual({ ok: false, code: "BACKDATE_NOT_ALLOWED" });
  });

  it("la deuda a la fecha elegida recalcula los punitorios", () => {
    expect(debtAsOf(contractDebt(), "2026-08-20")).toEqual({
      capital: 50_000_000n,
      lateFee: 500_000n,
      total: 50_500_000n,
    });
    expect(debtAsOf(contractDebt(), "2026-08-30").lateFee).toBe(1_000_000n);
    expect(debtAsOf(contractDebt(), "2026-08-10").lateFee).toBe(0n);
  });
});

describe("formulario de cobro · errores por campo antes de enviar", () => {
  it("un cobro valido no tiene errores y trae la vista previa", () => {
    const result = evaluatePaymentForm(values(), context());
    expect(result.issues).toEqual([]);
    expect(result.amount).toBe(20_000_000);
    expect(result.preview?.lateFeeAmount).toBe(500_000);
  });

  it("monto vacio, ilegible o cero", () => {
    expect(fields(values({ amount: "" }))).toEqual(["amount"]);
    expect(fields(values({ amount: "abc" }))).toEqual(["amount"]);
    expect(fields(values({ amount: "0" }))).toEqual(["amount"]);
    expect(evaluatePaymentForm(values({ amount: "1,2,3" }), context()).issues[0]?.message).toBe(
      "Escribí un monto válido, por ejemplo 150.000,50.",
    );
  });

  it("monto mayor que la deuda: el error es del campo monto y dice cuanto es el maximo", () => {
    const result = evaluatePaymentForm(values({ amount: "600.000" }), context());
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.field).toBe("amount");
    expect(result.issues[0]?.message).toContain("505.000,00");
    expect(result.preview).toBeNull();
  });

  it("fecha futura y fecha de mas de 62 dias (solo el dueño la puede cargar)", () => {
    expect(fields(values({ receivedOn: "2026-08-21" }))).toEqual(["receivedOn"]);
    const old = values({ receivedOn: "2026-05-01" });
    expect(fields(old, context({ canBackdateBeyondLimit: true }))).toEqual([]);
    const admin = evaluatePaymentForm(old, context({ canBackdateBeyondLimit: false }));
    expect(admin.issues).toEqual([
      {
        field: "receivedOn",
        message: "Solo el dueño puede cargar un cobro de hace más de 62 días.",
      },
    ]);
    expect(fields(values({ receivedOn: "no es fecha" }))).toEqual(["receivedOn"]);
  });

  it("fecha anterior al ultimo cobro de una cuota", () => {
    const debt = contractDebt([debtInstallment({ lastPaymentOn: "2026-08-18" })]);
    expect(fields(values({ receivedOn: "2026-08-15" }), context({ debt }))).toEqual(["receivedOn"]);
  });

  it("sin caja, caja inexistente, de otra moneda o propia", () => {
    expect(fields(values({ cashAccountId: "" }))).toEqual(["cashAccountId"]);
    expect(fields(values({ cashAccountId: uuid(999) }))).toEqual(["cashAccountId"]);
    const usd = bankAccount(3, { currency: "USD" });
    const own = bankAccount(4, { custody: "own" });
    expect(fields(values({ cashAccountId: usd.id }), context({ cashAccounts: [usd] }))).toEqual([
      "cashAccountId",
    ]);
    expect(fields(values({ cashAccountId: own.id }), context({ cashAccounts: [own] }))).toEqual([
      "cashAccountId",
    ]);
  });

  it("efectivo exige una caja de efectivo (O-45: el error es del campo medio)", () => {
    expect(fields(values({ method: "cash" }))).toEqual(["method"]);
    const box = cashBox(2);
    expect(fields(values({ method: "cash", cashAccountId: box.id }))).toEqual([]);
    expect(accountsForMethod([bank, box], context(), "cash")).toEqual([box]);
    expect(accountsForMethod([bank, box], context(), "check")).toEqual([bank, box]);
  });

  it("referencia de mas de 60 caracteres", () => {
    expect(fields(values({ reference: "x".repeat(61) }))).toEqual(["reference"]);
    expect(fields(values({ reference: "x".repeat(60) }))).toEqual([]);
  });

  it("el schema de React Hook Form reporta los mismos errores por campo", () => {
    const schema = createPaymentFormSchema(context());
    const result = schema.safeParse(values({ amount: "", cashAccountId: "" }));
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues.map((issue) => issue.path[0])).toEqual(["amount", "cashAccountId"]);
    expect(schema.safeParse(values()).success).toBe(true);
  });

  it("el cuerpo del cobro se valida con el schema del contrato y no lleva tenantId", () => {
    const body = toPaymentBody(uuid(1), values({ reference: "  TR-123  " }));
    expect(body).toEqual({
      contractId: uuid(1),
      cashAccountId: bank.id,
      amount: 20_000_000,
      receivedOn: TODAY,
      method: "bank_transfer",
      reference: "TR-123",
    });
    expect(body).not.toHaveProperty("tenantId");
    expect(toPaymentBody(uuid(1), values({ amount: "x" }))).toBeNull();
    expect(toPaymentBody(uuid(1), values({ cashAccountId: "no-es-uuid" }))).toBeNull();
  });
});

describe("lista de cobros · filtros de la URL", () => {
  it("ignora valores invalidos", () => {
    expect(parsePaymentSearch({ estado: "otra", pagina: "-3" })).toEqual({
      filters: { status: "" },
      page: 1,
    });
    expect(parsePaymentSearch({ estado: "reversed", pagina: "2" })).toEqual({
      filters: { status: "reversed" },
      page: 2,
    });
  });

  it("arma la query de la API y los enlaces del panel", () => {
    expect(apiPaymentQuery({ status: "posted" }, 2, uuid(1))).toBe(
      `?contractId=${uuid(1)}&status=posted&page=2`,
    );
    expect(apiPaymentQuery({ status: "" }, 1)).toBe("");
    expect(paymentListHref({ status: "reversed" }, 3)).toBe(
      "/panel/gestion/cobranzas?estado=reversed&pagina=3",
    );
    expect(paymentListHref({ status: "" }, 1, uuid(1))).toBe(
      `/panel/gestion/contratos/${uuid(1)}/cobros`,
    );
  });
});
