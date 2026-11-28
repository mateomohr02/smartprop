import type { InstallmentDetailDto } from "@smartprop/shared";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { formatInstant, formatLocalDay, formatPeriod } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import {
  LINE_KIND_LABELS,
  MESSAGES,
  REVIEW_REASON_TEXTS,
  STATUS_LABELS,
  STATUS_TONES,
} from "../messages";

const t = MESSAGES.detail;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-right text-sm font-medium break-words">{children}</dd>
    </div>
  );
}

export interface InstallmentDetailProps {
  installment: InstallmentDetailDto;
  timeZone: string;
  /** El borrador se edita en el formulario: las lineas no se repiten en solo lectura. */
  showLines: boolean;
}

/** Cabecera, motivo de revision y datos de una cuota (solo lectura); las lineas se muestran cuando no se editan. */
export function InstallmentDetail({ installment, timeZone, showLines }: InstallmentDetailProps) {
  const money = (amount: number) => formatMoney(amount, installment.currency);
  const draft = installment.status === "draft";
  const reason = installment.reviewReason ? REVIEW_REASON_TEXTS[installment.reviewReason] : null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 id="titulo-cuota" className="text-2xl font-bold break-words md:text-3xl">
          {t.title(formatPeriod(installment.periodMonth))}
        </h1>
        <Badge tone={STATUS_TONES[installment.status]}>{STATUS_LABELS[installment.status]}</Badge>
        {installment.isOverdue ? (
          <Badge tone="err">{MESSAGES.list.overdue(installment.daysOverdue)}</Badge>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">
        {`Contrato N.º ${installment.contractNumber} · ${installment.property.address} · ${installment.lessee.name}`}
      </p>

      {draft ? <Alert variant="info">{t.draftBanner}</Alert> : null}
      {draft && reason ? (
        <Alert variant="warning" className="space-y-1">
          <p className="font-medium">{reason.title}</p>
          <p>{reason.text}</p>
        </Alert>
      ) : null}
      {installment.status === "void" ? <Alert variant="info">{t.voidNote}</Alert> : null}

      <section aria-labelledby="datos-cuota" className="card p-4 md:p-5">
        <h2 id="datos-cuota" className="sr-only">
          Datos de la cuota
        </h2>
        <dl className="divide-y divide-border">
          <Fact label={t.facts.dueDate}>{formatLocalDay(installment.dueDate)}</Fact>
          <Fact label={draft ? t.facts.totalProvisional : t.facts.total}>
            {money(installment.totalAmount)}
          </Fact>
          {!draft && installment.status !== "void" ? (
            <>
              <Fact label={t.facts.paid}>{money(installment.paidAmount)}</Fact>
              <Fact label={t.facts.balance}>{money(installment.balanceAmount)}</Fact>
            </>
          ) : null}
          {installment.lateFeeUnpaid > 0 ? (
            <Fact label={t.facts.lateFee}>{money(installment.lateFeeUnpaid)}</Fact>
          ) : null}
          {installment.issuedAt ? (
            <Fact label={t.facts.issuedAt}>{formatInstant(installment.issuedAt, timeZone)}</Fact>
          ) : null}
          {installment.voidedAt ? (
            <Fact label={t.facts.voidedAt}>{formatInstant(installment.voidedAt, timeZone)}</Fact>
          ) : null}
        </dl>
      </section>

      {showLines ? (
        <section aria-labelledby="lineas-cuota" className="card p-4 md:p-5">
          <h2 id="lineas-cuota" className="text-base font-semibold md:text-lg">
            {t.lines}
          </h2>
          <ul className="mt-2 divide-y divide-border">
            {[...installment.lines]
              .sort((a, b) => a.position - b.position)
              .map((line) => (
                <li
                  key={line.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm"
                >
                  <span className="min-w-0 break-words">
                    <span className="font-medium">{line.description}</span>
                    <span className="block text-xs text-muted-foreground">
                      {LINE_KIND_LABELS[line.kind]}
                      {line.kind === "discount" ? ` · ${t.discountNote}` : ""}
                    </span>
                  </span>
                  <span className="font-medium whitespace-nowrap">
                    {line.amount === null ? t.noAmount : money(line.amount)}
                  </span>
                </li>
              ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
