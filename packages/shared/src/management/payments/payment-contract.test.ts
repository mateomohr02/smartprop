import { describe, expect, it } from "vitest";
import { collectKeys } from "../../collect-keys.fixtures.js";
import {
  ContractDebtDtoSchema,
  ContractDebtQuerySchema,
  IdempotencyHeadersSchema,
  InstallmentDebtDtoSchema,
  InstallmentDetailWithCollectionDtoSchema,
  InstallmentVoidSchema,
  LeasePaymentCreateSchema,
  LeasePaymentDtoSchema,
  LeasePaymentListDtoSchema,
  LeasePaymentListQuerySchema,
  LeasePaymentReverseSchema,
  LeasePaymentSummaryDtoSchema,
  PAYMENT_REFERENCE_MAX,
  PAYMENT_REVERSAL_NOTE_MAX,
  PaymentOwnerShareDtoSchema,
  PaymentAllocationDtoSchema,
  PaymentPreviewDtoSchema,
  RECEIPT_LEGEND,
  ReceiptDtoSchema,
  allocatePayment,
  canonicalLeasePaymentRequest,
  computeContractDebt,
  debtToAllocatableInstallments,
  formatReceiptNumber,
  toPaymentPreviewDto,
  type ContractDebtDto,
  type LeasePaymentDto,
  type PaymentAllocationDto,
  type PaymentOwnerShareDto,
  type ReceiptDto,
} from "../../index.js";

const U1 = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const U2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const U3 = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const U4 = "6ba7b810-9dad-41d1-80b4-00c04fd430c8";
const U5 = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const U6 = "3d594650-3436-4a4f-9a41-8e8b0e3f0c11";
const NOW = "2026-08-20T12:00:00.000Z";

const create = {
  contractId: U1,
  cashAccountId: U2,
  amount: 20_000_000,
  receivedOn: "2026-08-20",
  method: "bank_transfer",
  reference: "TRF-1234",
};

describe("LeasePaymentCreateSchema", () => {
  it("acepta un cobro válido y descarta lo que no le corresponde (tenantId, punitorios)", () => {
    const parsed = LeasePaymentCreateSchema.parse({
      ...create,
      tenantId: U3,
      lateFeeAmount: 1,
      principalAmount: 2,
    });
    expect(parsed).toEqual(create);
  });

  it("el monto es un entero positivo en centavos: ni decimal, ni cero, ni negativo, ni sobre el tope", () => {
    for (const amount of [10.5, 0, -1, 9_000_000_000_000_001, "100", null]) {
      expect(
        LeasePaymentCreateSchema.safeParse({ ...create, amount }).success,
        String(amount),
      ).toBe(false);
    }
    expect(LeasePaymentCreateSchema.safeParse({ ...create, amount: 1 }).success).toBe(true);
    expect(
      LeasePaymentCreateSchema.safeParse({ ...create, amount: 9_000_000_000_000_000 }).success,
    ).toBe(true);
  });

  it("exige contrato, caja, fecha y medio válidos", () => {
    for (const patch of [
      { contractId: "x" },
      { cashAccountId: "x" },
      { receivedOn: "2026-02-31" },
      { receivedOn: "20/08/2026" },
      { method: "bitcoin" },
    ]) {
      expect(LeasePaymentCreateSchema.safeParse({ ...create, ...patch }).success).toBe(false);
    }
    const missing: Record<string, unknown> = { ...create };
    delete missing.method;
    const result = LeasePaymentCreateSchema.safeParse(missing);
    expect(result.success).toBe(false);
  });

  it("la referencia es opcional, de hasta 60 caracteres y sin caracteres de control; vacía cuenta como ausente", () => {
    expect(
      LeasePaymentCreateSchema.safeParse({
        ...create,
        reference: "a".repeat(PAYMENT_REFERENCE_MAX),
      }).success,
    ).toBe(true);
    expect(
      LeasePaymentCreateSchema.safeParse({
        ...create,
        reference: "a".repeat(PAYMENT_REFERENCE_MAX + 1),
      }).success,
    ).toBe(false);
    expect(LeasePaymentCreateSchema.safeParse({ ...create, reference: "a\u0000b" }).success).toBe(
      false,
    );
    expect(
      LeasePaymentCreateSchema.parse({ ...create, reference: "   " }).reference,
    ).toBeUndefined();
    const without: Record<string, unknown> = { ...create };
    delete without.reference;
    expect(LeasePaymentCreateSchema.safeParse(without).success).toBe(true);
  });

  it("la clave de idempotencia va en la cabecera, no en el cuerpo", () => {
    expect(Object.keys(LeasePaymentCreateSchema.shape)).not.toContain("idempotencyKey");
    expect(IdempotencyHeadersSchema.safeParse({ "idempotency-key": "abcdefgh" }).success).toBe(
      true,
    );
    expect(IdempotencyHeadersSchema.safeParse({ "idempotency-key": "corta" }).success).toBe(false);
    expect(IdempotencyHeadersSchema.safeParse({}).success).toBe(false);
  });

  it("la forma canónica detecta el reintento idéntico y el cuerpo distinto", () => {
    const body = LeasePaymentCreateSchema.parse(create);
    expect(canonicalLeasePaymentRequest(body)).toBe(
      canonicalLeasePaymentRequest(LeasePaymentCreateSchema.parse({ ...create })),
    );
    expect(canonicalLeasePaymentRequest(body)).not.toBe(
      canonicalLeasePaymentRequest(
        LeasePaymentCreateSchema.parse({ ...create, amount: 20_000_001 }),
      ),
    );
    expect(canonicalLeasePaymentRequest(body)).not.toBe(
      canonicalLeasePaymentRequest(
        LeasePaymentCreateSchema.parse({ ...create, reference: undefined }),
      ),
    );
    // Un orden distinto de las claves del JSON de entrada no cambia la forma canónica.
    const reordered = LeasePaymentCreateSchema.parse({
      reference: "TRF-1234",
      method: "bank_transfer",
      receivedOn: "2026-08-20",
      amount: 20_000_000,
      cashAccountId: U2,
      contractId: U1,
    });
    expect(canonicalLeasePaymentRequest(reordered)).toBe(canonicalLeasePaymentRequest(body));
  });
});

describe("consultas y reversas de cobros", () => {
  it("el listado acepta filtros y pagina; un rango al revés es inválido", () => {
    const ok = LeasePaymentListQuerySchema.parse({
      contractId: U1,
      from: "2026-08-01",
      to: "2026-08-31",
      status: "posted",
      page: "2",
    });
    expect(ok.page).toBe(2);
    expect(LeasePaymentListQuerySchema.parse({}).page).toBe(1);
    expect(
      LeasePaymentListQuerySchema.safeParse({ from: "2026-09-01", to: "2026-08-01" }).success,
    ).toBe(false);
    expect(LeasePaymentListQuerySchema.safeParse({ status: "pending" }).success).toBe(false);
    expect(LeasePaymentListQuerySchema.safeParse({ contractId: "x" }).success).toBe(false);
  });

  it("la reversa de un cobro exige el motivo codificado y admite una nota de hasta 140", () => {
    expect(LeasePaymentReverseSchema.safeParse({ reasonCode: "wrong_amount" }).success).toBe(true);
    expect(
      LeasePaymentReverseSchema.safeParse({
        reasonCode: "wrong_amount",
        note: "x".repeat(PAYMENT_REVERSAL_NOTE_MAX),
      }).success,
    ).toBe(true);
    expect(
      LeasePaymentReverseSchema.safeParse({
        reasonCode: "wrong_amount",
        note: "x".repeat(PAYMENT_REVERSAL_NOTE_MAX + 1),
      }).success,
    ).toBe(false);
    expect(LeasePaymentReverseSchema.safeParse({ note: "sin motivo" }).success).toBe(false);
    expect(LeasePaymentReverseSchema.safeParse({ reasonCode: "porque sí" }).success).toBe(false);
    expect(
      LeasePaymentReverseSchema.parse({ reasonCode: "duplicate", note: " " }).note,
    ).toBeUndefined();
  });

  it("anular una cuota usa el motivo codificado (L22-17: sin motivo, 422)", () => {
    expect(InstallmentVoidSchema.safeParse({ reasonCode: "entered_in_error" }).success).toBe(true);
    expect(InstallmentVoidSchema.safeParse({}).success).toBe(false);
  });

  it("la deuda se consulta con una fecha opcional", () => {
    expect(ContractDebtQuerySchema.safeParse({}).success).toBe(true);
    expect(ContractDebtQuerySchema.safeParse({ asOf: "2026-08-20" }).success).toBe(true);
    expect(ContractDebtQuerySchema.safeParse({ asOf: "2026-13-01" }).success).toBe(false);
  });
});

const property = { id: U3, address: "Av. Siempreviva 742" };
const lessee = { id: U4, name: "Inés Pérez" };
const owner = { id: U5, name: "García" };
const receiptRef = {
  id: U6,
  pointOfSale: 1,
  number: 123,
  label: "R 0001-00000123",
  isVoided: false,
};

const allocationLate: PaymentAllocationDto = {
  id: U1,
  installmentId: U2,
  periodMonth: "2026-08-01",
  installmentLineId: null,
  lineKind: null,
  kind: "late_fee",
  amount: 500_000,
};
const allocationLine: PaymentAllocationDto = {
  id: U2,
  installmentId: U2,
  periodMonth: "2026-08-01",
  installmentLineId: U3,
  lineKind: "rent",
  kind: "line",
  amount: 19_500_000,
};
const share: PaymentOwnerShareDto = {
  id: U1,
  owner,
  kind: "collection",
  grossAmount: 19_500_000,
  lateFeeAmount: 0,
  feeAmount: 1_170_000,
  netAmount: 18_330_000,
  settlementId: null,
  voidedAt: null,
};
const paymentDto: LeasePaymentDto = {
  id: U1,
  contractId: U2,
  contractNumber: 3,
  property,
  lessee,
  cashAccountId: U3,
  cashAccountName: "Banco de terceros",
  currency: "ARS",
  amount: 20_000_000,
  principalAmount: 19_500_000,
  lateFeeAmount: 500_000,
  receivedOn: "2026-08-20",
  method: "bank_transfer",
  reference: "TRF-1234",
  status: "posted",
  receipt: receiptRef,
  createdAt: NOW,
  lateFeeDestination: "agency",
  allocations: [
    { ...allocationLate, installmentLineId: null, lineKind: null, kind: "late_fee" },
    { ...allocationLine, kind: "line" },
  ],
  ownerShares: [{ ...share, kind: "collection" }],
  reversedAt: null,
  reversalReasonCode: null,
  reversalNote: null,
};

describe("DTOs de cobros", () => {
  it("un cobro completo es válido y no deja pasar claves internas", () => {
    expect(LeasePaymentDtoSchema.safeParse(paymentDto).success).toBe(true);
    const parsed = LeasePaymentDtoSchema.parse({
      ...paymentDto,
      tenantId: U1,
      requestHash: "abc",
      idempotencyKey: "abcdefgh",
      transactionId: U2,
      reversalTransactionId: U3,
    });
    for (const key of [
      "tenantId",
      "requestHash",
      "idempotencyKey",
      "transactionId",
      "reversalTransactionId",
    ]) {
      expect(parsed).not.toHaveProperty(key);
    }
  });

  it("ningún DTO de cobranzas declara claves internas del libro ni del tenant", () => {
    const keys = [
      ...collectKeys(LeasePaymentDtoSchema),
      ...collectKeys(LeasePaymentSummaryDtoSchema),
      ...collectKeys(ReceiptDtoSchema),
      ...collectKeys(ContractDebtDtoSchema),
      ...collectKeys(PaymentPreviewDtoSchema),
    ];
    for (const forbidden of [
      "tenantId",
      "idempotencyKey",
      "requestHash",
      "transactionId",
      "reversalTransactionId",
      "txid",
      "storageKey",
    ]) {
      expect(keys, forbidden).not.toContain(forbidden);
    }
  });

  it("capital + punitorios debe sumar el monto y las imputaciones también (INV-11)", () => {
    expect(
      LeasePaymentDtoSchema.safeParse({ ...paymentDto, principalAmount: 19_500_001 }).success,
    ).toBe(false);
    expect(
      LeasePaymentDtoSchema.safeParse({
        ...paymentDto,
        allocations: [paymentDto.allocations[0]],
      }).success,
    ).toBe(false);
    expect(
      LeasePaymentSummaryDtoSchema.safeParse({ ...paymentDto, lateFeeAmount: 1 }).success,
    ).toBe(false);
  });

  it("un montos decimal en un cobro no es válido", () => {
    expect(LeasePaymentDtoSchema.safeParse({ ...paymentDto, amount: 20_000_000.5 }).success).toBe(
      false,
    );
  });

  it("un cobro revertido lleva su fecha de reversa; uno vigente no", () => {
    const reversed = {
      ...paymentDto,
      status: "reversed",
      reversedAt: NOW,
      reversalReasonCode: "wrong_amount",
      reversalNote: "monto mal cargado",
    };
    expect(LeasePaymentDtoSchema.safeParse(reversed).success).toBe(true);
    expect(LeasePaymentDtoSchema.safeParse({ ...reversed, reversedAt: null }).success).toBe(false);
    expect(LeasePaymentDtoSchema.safeParse({ ...paymentDto, reversalNote: "x" }).success).toBe(
      false,
    );
    expect(LeasePaymentDtoSchema.safeParse({ ...paymentDto, status: "reversed" }).success).toBe(
      false,
    );
  });

  it("una imputación a punitorio no lleva línea y una imputación a línea sí", () => {
    expect(PaymentAllocationDtoSchema.safeParse(allocationLate).success).toBe(true);
    expect(PaymentAllocationDtoSchema.safeParse(allocationLine).success).toBe(true);
    expect(
      PaymentAllocationDtoSchema.safeParse({ ...allocationLate, installmentLineId: U3 }).success,
    ).toBe(false);
    expect(
      PaymentAllocationDtoSchema.safeParse({ ...allocationLine, installmentLineId: null }).success,
    ).toBe(false);
    expect(PaymentAllocationDtoSchema.safeParse({ ...allocationLine, amount: 0 }).success).toBe(
      false,
    );
  });

  it("la parte de un propietario: neto = bruto + punitorios − honorarios y signo según el tipo", () => {
    expect(PaymentOwnerShareDtoSchema.safeParse(share).success).toBe(true);
    expect(PaymentOwnerShareDtoSchema.safeParse({ ...share, netAmount: 18_330_001 }).success).toBe(
      false,
    );
    const reversal = {
      ...share,
      kind: "reversal",
      grossAmount: -19_500_000,
      feeAmount: -1_170_000,
      netAmount: -18_330_000,
    };
    expect(PaymentOwnerShareDtoSchema.safeParse(reversal).success).toBe(true);
    expect(PaymentOwnerShareDtoSchema.safeParse({ ...reversal, kind: "collection" }).success).toBe(
      false,
    );
    expect(PaymentOwnerShareDtoSchema.safeParse({ ...share, kind: "reversal" }).success).toBe(
      false,
    );
  });

  it("el listado de cobros es una página", () => {
    expect(
      LeasePaymentListDtoSchema.safeParse({
        items: [paymentDto],
        page: 1,
        pageSize: 20,
        total: 1,
        totalPages: 1,
      }).success,
    ).toBe(true);
    expect(LeasePaymentListDtoSchema.safeParse({ items: [{ id: U1 }] }).success).toBe(false);
  });
});

describe("recibo", () => {
  const receipt: ReceiptDto = {
    id: U6,
    paymentId: U1,
    pointOfSale: 1,
    number: 123,
    label: "R 0001-00000123",
    issuedOn: "2026-08-20",
    voidedAt: null,
    hasDocument: false,
    contractNumber: 3,
    property,
    lessee,
    currency: "ARS",
    amount: 20_000_000,
    principalAmount: 19_500_000,
    lateFeeAmount: 500_000,
    receivedOn: "2026-08-20",
    method: "bank_transfer",
    reference: null,
    allocations: paymentDto.allocations,
  };

  it("el número se imprime R 0001-00000123 y la leyenda es la del comprobante interno", () => {
    expect(formatReceiptNumber(1, 123)).toBe("R 0001-00000123");
    expect(formatReceiptNumber(9999, 12_345_678)).toBe("R 9999-12345678");
    expect(() => formatReceiptNumber(0, 1)).toThrow(RangeError);
    expect(() => formatReceiptNumber(1, 0)).toThrow(RangeError);
    expect(RECEIPT_LEGEND).toBe("Comprobante interno no válido como factura");
  });

  it("un recibo válido y uno anulado", () => {
    expect(ReceiptDtoSchema.safeParse(receipt).success).toBe(true);
    expect(
      ReceiptDtoSchema.safeParse({ ...receipt, voidedAt: NOW, hasDocument: true }).success,
    ).toBe(true);
  });

  it("rechaza un número mal formado, un punto de numeración fuera de rango y un monto decimal", () => {
    expect(ReceiptDtoSchema.safeParse({ ...receipt, label: "R 1-123" }).success).toBe(false);
    expect(ReceiptDtoSchema.safeParse({ ...receipt, pointOfSale: 10_000 }).success).toBe(false);
    expect(ReceiptDtoSchema.safeParse({ ...receipt, number: 0 }).success).toBe(false);
    expect(ReceiptDtoSchema.safeParse({ ...receipt, amount: 1.5 }).success).toBe(false);
  });
});

describe("deuda del contrato y vista previa de la imputación", () => {
  const debt: ContractDebtDto = {
    contractId: U1,
    contractNumber: 3,
    currency: "ARS",
    asOf: "2026-08-20",
    lateFeeDailyBp: 10,
    lateFeeDestination: "agency",
    installments: [
      {
        installmentId: U2,
        periodMonth: "2026-08-01",
        dueDate: "2026-08-10",
        status: "issued",
        daysOverdue: 10,
        interestFromDate: "2026-08-10",
        lastPaymentOn: null,
        capitalPending: 50_000_000,
        lateFeeUnpaid: 0,
        lateFeeAccrued: 500_000,
        lateFeeDue: 500_000,
        totalDue: 50_500_000,
        lines: [
          {
            id: U3,
            position: 1,
            kind: "rent",
            description: "Alquiler",
            amount: 50_000_000,
            paidAmount: 0,
            pendingAmount: 50_000_000,
          },
        ],
      },
    ],
    capitalPending: 50_000_000,
    lateFeeDue: 500_000,
    totalDue: 50_500_000,
  };

  it("la deuda válida cierra sus totales", () => {
    expect(ContractDebtDtoSchema.safeParse(debt).success).toBe(true);
    expect(ContractDebtDtoSchema.safeParse({ ...debt, totalDue: 50_500_001 }).success).toBe(false);
    expect(ContractDebtDtoSchema.safeParse({ ...debt, capitalPending: 1 }).success).toBe(false);
  });

  it("una cuota con deuda cierra capital, punitorios y líneas", () => {
    const first = debt.installments[0];
    expect(first).toBeDefined();
    expect(InstallmentDebtDtoSchema.safeParse({ ...first, lateFeeDue: 1 }).success).toBe(false);
    expect(InstallmentDebtDtoSchema.safeParse({ ...first, totalDue: 1 }).success).toBe(false);
    expect(InstallmentDebtDtoSchema.safeParse({ ...first, status: "paid" }).success).toBe(false);
    expect(
      InstallmentDebtDtoSchema.safeParse({
        ...first,
        capitalPending: 49_999_999,
        totalDue: 50_499_999,
      }).success,
    ).toBe(false);
  });

  it("la deuda de la API se convierte en las cuotas de allocatePayment y coincide con computeContractDebt", () => {
    const installments = debtToAllocatableInstallments(debt);
    const computed = computeContractDebt(installments, debt.lateFeeDailyBp, debt.asOf);
    expect(computed.capitalPending).toBe(BigInt(debt.capitalPending));
    expect(computed.lateFeeDue).toBe(BigInt(debt.lateFeeDue));
    expect(computed.totalDue).toBe(BigInt(debt.totalDue));
  });

  it("la vista previa del panel es idéntica al cálculo del servidor y es un DTO válido", () => {
    const result = allocatePayment({
      amount: 20_000_000n,
      receivedOn: "2026-08-20",
      today: "2026-08-20",
      currency: "ARS",
      cashAccountCurrency: "ARS",
      lateFeeDailyBp: debt.lateFeeDailyBp,
      installments: debtToAllocatableInstallments(debt),
    });
    const preview = toPaymentPreviewDto(result, "2026-08-20");
    expect(PaymentPreviewDtoSchema.safeParse(preview).success).toBe(true);
    expect(preview).toMatchObject({
      amount: 20_000_000,
      principalAmount: 19_500_000,
      lateFeeAmount: 500_000,
      totalDebtBefore: 50_500_000,
    });
    expect(preview.installments[0]).toMatchObject({
      capitalPendingAfter: 30_500_000,
      statusAfter: "partial",
      interestFromDateAfter: "2026-08-20",
    });
    // Un DTO cuyas imputaciones no suman el monto no es válido.
    expect(PaymentPreviewDtoSchema.safeParse({ ...preview, amount: 20_000_001 }).success).toBe(
      false,
    );
  });
});

describe("detalle de la cuota con sus cobros (expand de GM3)", () => {
  const detail = {
    id: U1,
    contractId: U2,
    contractNumber: 3,
    property,
    lessee,
    periodMonth: "2026-08-01",
    dueDate: "2026-08-10",
    status: "partial",
    reviewReason: null,
    currency: "ARS",
    totalAmount: 50_000_000,
    paidAmount: 19_500_000,
    balanceAmount: 30_500_000,
    isOverdue: true,
    daysOverdue: 10,
    lines: [],
    interestFromDate: "2026-08-20",
    lateFeeUnpaid: 0,
    issuedAt: NOW,
    voidedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const collection = {
    allocations: [
      {
        paymentId: U4,
        paymentStatus: "posted",
        receivedOn: "2026-08-20",
        kind: "line",
        installmentLineId: U3,
        amount: 19_500_000,
        receipt: receiptRef,
      },
    ],
    lateFeeAsOf: "2026-08-30",
    lateFeeAccrued: 305_000,
    lastPaymentOn: "2026-08-20",
  };

  it("el detalle de GM3 sigue siendo válido y el de GM4 suma las imputaciones", () => {
    const parsed = InstallmentDetailWithCollectionDtoSchema.parse({ ...detail, ...collection });
    expect(parsed.allocations).toHaveLength(1);
    expect(parsed.lateFeeAccrued).toBe(305_000);
    expect(InstallmentDetailWithCollectionDtoSchema.safeParse(detail).success).toBe(false);
    expect(
      InstallmentDetailWithCollectionDtoSchema.safeParse({
        ...detail,
        ...collection,
        lateFeeAccrued: -1,
      }).success,
    ).toBe(false);
  });
});
