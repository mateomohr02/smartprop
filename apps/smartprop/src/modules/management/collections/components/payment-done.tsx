"use client";

import type { LeasePaymentDto } from "@smartprop/shared";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { leasePaymentsPath, paymentPath } from "../lib/paths";
import { COLLECTION_MESSAGES } from "../messages";
import { ReceiptPdfButton } from "./receipt-pdf-button";

const t = COLLECTION_MESSAGES.success;

export interface PaymentDoneProps {
  payment: LeasePaymentDto;
  onAnother: () => void;
}

/** Confirmacion de un cobro registrado: numero del recibo, acceso al PDF y los pasos que siguen. */
export function PaymentDone({ payment, onAnother }: PaymentDoneProps) {
  return (
    <section aria-labelledby="cobro-registrado" className="card space-y-4 p-4 md:p-5">
      <Alert variant="success">
        <p id="cobro-registrado" className="font-medium">
          {t.title}
        </p>
        <p>{t.text(formatMoney(payment.amount, payment.currency))}</p>
      </Alert>
      {payment.receipt ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{t.receipt}</p>
          <p className="text-xl font-bold tabular-nums">{payment.receipt.label}</p>
          <ReceiptPdfButton receiptId={payment.receipt.id} label={payment.receipt.label} />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onAnother}>
          {t.another}
        </Button>
        <Link href={paymentPath(payment.id)} className={cn(buttonVariants({ variant: "outline" }))}>
          {t.detail}
        </Link>
        <Link
          href={leasePaymentsPath(payment.contractId)}
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          {t.toContract}
        </Link>
      </div>
    </section>
  );
}
