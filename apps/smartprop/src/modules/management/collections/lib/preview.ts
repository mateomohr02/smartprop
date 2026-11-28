import {
  PaymentRuleError,
  allocatePayment,
  computeContractDebt,
  debtToAllocatableInstallments,
  toPaymentPreviewDto,
  type ContractDebtDto,
  type ManagementCurrency,
  type PaymentPreviewDto,
  type PaymentRuleErrorCode,
} from "@smartprop/shared";

/**
 * Vista previa de un cobro (L17, O-42): se calcula en el cliente con `allocatePayment` sobre la deuda de
 * `GET /contracts/:id/debt`. La API vuelve a calcular todo al registrar y nunca confia en esta vista previa.
 */
export type PreviewOutcome =
  | { ok: true; preview: PaymentPreviewDto }
  | { ok: false; code: PaymentRuleErrorCode | "INVALID_INPUT" };

export interface PreviewInput {
  debt: ContractDebtDto;
  /** Monto en la unidad minima (entero positivo). */
  amount: number;
  receivedOn: string;
  /** Hoy en el dia local de la inmobiliaria. */
  today: string;
  /** Moneda de la caja elegida; sin caja todavia se asume la del contrato (el selector solo ofrece esas). */
  cashAccountCurrency?: ManagementCurrency | undefined;
  /** Solo el dueño puede fechar un cobro a mas de 62 dias. */
  canBackdateBeyondLimit: boolean;
}

export function previewPayment(input: PreviewInput): PreviewOutcome {
  try {
    const result = allocatePayment({
      amount: BigInt(input.amount),
      receivedOn: input.receivedOn,
      today: input.today,
      canBackdateBeyondLimit: input.canBackdateBeyondLimit,
      currency: input.debt.currency,
      cashAccountCurrency: input.cashAccountCurrency ?? input.debt.currency,
      lateFeeDailyBp: input.debt.lateFeeDailyBp,
      installments: debtToAllocatableInstallments(input.debt),
    });
    return { ok: true, preview: toPaymentPreviewDto(result, input.receivedOn) };
  } catch (error) {
    if (error instanceof PaymentRuleError) return { ok: false, code: error.code };
    if (error instanceof RangeError || error instanceof TypeError) {
      return { ok: false, code: "INVALID_INPUT" };
    }
    throw error;
  }
}

/** Deuda del contrato (capital, punitorios y total) a la fecha elegida: lo que un cobro total tendria que cubrir. */
export function debtAsOf(
  debt: ContractDebtDto,
  receivedOn: string,
): { capital: bigint; lateFee: bigint; total: bigint } {
  const computed = computeContractDebt(
    debtToAllocatableInstallments(debt),
    debt.lateFeeDailyBp,
    receivedOn,
  );
  return {
    capital: computed.capitalPending,
    lateFee: computed.lateFeeDue,
    total: computed.totalDue,
  };
}
