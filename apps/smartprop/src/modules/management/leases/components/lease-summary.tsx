import type { LeaseContractDetailDto } from "@smartprop/shared";
import { Badge } from "@/components/ui/badge";
import { formatInstant, formatLocalDay, formatPeriod } from "@/modules/management/shared/lib/dates";
import { formatBp, formatMoney } from "@/modules/management/shared/lib/money";
import {
  DEPOSIT_LABELS,
  FEE_BASE_LABELS,
  INDEX_LABELS,
  LATE_FEE_DESTINATION_LABELS,
  LINE_KIND_LABELS,
  MESSAGES,
  REGIME_LABELS,
  TERMINATION_LABELS,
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

function Card({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="card p-4 md:p-5">
      <h2 id={id} className="text-base font-semibold md:text-lg">
        {title}
      </h2>
      <div className="mt-2">{children}</div>
    </section>
  );
}

export interface LeaseSummaryProps {
  lease: LeaseContractDetailDto;
  timeZone: string;
}

/** Datos del contrato en solo lectura: partes, propietarios al firmar, condiciones y cargos (G5 «Resumen»). */
export function LeaseSummary({ lease, timeZone }: LeaseSummaryProps) {
  const money = (amount: number) => formatMoney(amount, lease.currency);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card id="resumen-partes" title={t.parties}>
        <dl className="divide-y divide-border">
          <Fact label={t.property}>{lease.property.address}</Fact>
          <Fact label={t.lessee}>{lease.lessee.name}</Fact>
        </dl>
        <h3 className="mt-3 text-sm font-semibold">{t.guarantors}</h3>
        {lease.guarantors.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">{t.noGuarantors}</p>
        ) : (
          <ul className="mt-1 list-disc pl-5 text-sm">
            {lease.guarantors.map((guarantor) => (
              <li key={guarantor.id} className="break-words">
                {guarantor.name}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card id="resumen-propietarios" title={t.owners}>
        {lease.owners.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.noOwners}</p>
        ) : (
          <ul className="divide-y divide-border">
            {lease.owners.map((owner) => (
              <li key={owner.person.id} className="flex justify-between gap-4 py-1.5 text-sm">
                <span className="break-words">{owner.person.name}</span>
                <span className="font-medium whitespace-nowrap">{formatBp(owner.shareBp)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted-foreground">
          {lease.status === "draft" ? t.ownersDraftNote : t.ownersNote}
        </p>
      </Card>

      <Card id="resumen-condiciones" title={t.terms}>
        <dl className="divide-y divide-border">
          <Fact label={t.term}>
            {formatLocalDay(lease.startDate)} – {formatLocalDay(lease.endDate)}
          </Fact>
          <Fact label={t.baseRent}>{money(lease.baseRentAmount)}</Fact>
          {lease.currentRentAmount !== lease.baseRentAmount ? (
            <Fact label={t.currentRent}>{money(lease.currentRentAmount)}</Fact>
          ) : null}
          <Fact label={t.dueDay}>{lease.dueDay}</Fact>
          <Fact label={t.regime}>{REGIME_LABELS[lease.regime]}</Fact>
          <Fact label={t.index}>{INDEX_LABELS[lease.indexType]}</Fact>
          {lease.adjustEveryMonths !== null ? (
            <Fact label={t.adjustEvery}>{t.months(lease.adjustEveryMonths)}</Fact>
          ) : null}
          {lease.indexType === "ipc" ? (
            <Fact label={t.lag}>{t.lagMonths(lease.indexLagMonths)}</Fact>
          ) : null}
          {lease.indexType === "icl" ? (
            <Fact label={t.lag}>{t.lagDays(lease.indexLagDays)}</Fact>
          ) : null}
          {lease.indexType !== "none" ? (
            <Fact label={t.notifyLessee}>{lease.notifyLesseeOfAdjustments ? t.yes : t.no}</Fact>
          ) : null}
          <Fact label={t.lateFee}>
            {formatBp(lease.lateFeeDailyBp)}
            {lease.lateFeeDailyBp > 0
              ? ` · ${LATE_FEE_DESTINATION_LABELS[lease.lateFeeDestination]}`
              : ""}
          </Fact>
          <Fact label={t.adminFee}>{formatBp(lease.adminFeeBp)}</Fact>
          {lease.adminFeeBp > 0 ? (
            <Fact label={t.adminFeeBase}>{FEE_BASE_LABELS[lease.adminFeeBase]}</Fact>
          ) : null}
          {lease.firstInstallmentPeriod ? (
            <Fact label={t.firstInstallment}>{formatPeriod(lease.firstInstallmentPeriod)}</Fact>
          ) : null}
          {lease.activatedAt ? (
            <Fact label={t.activatedAt}>{formatInstant(lease.activatedAt, timeZone)}</Fact>
          ) : null}
          {lease.terminatedOn ? (
            <Fact label={t.terminatedOn}>{formatLocalDay(lease.terminatedOn)}</Fact>
          ) : null}
          {lease.terminationReason ? (
            <Fact label={t.terminationReason}>{TERMINATION_LABELS[lease.terminationReason]}</Fact>
          ) : null}
        </dl>
      </Card>

      <Card id="resumen-cargos" title={t.lines}>
        {lease.lineTemplates.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.noLines}</p>
        ) : (
          <ul className="divide-y divide-border">
            {lease.lineTemplates.map((line) => (
              <li key={line.id} className="py-2 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium break-words">{line.description}</span>
                  <Badge tone={line.kind === "discount" ? "ok" : "neutral"}>
                    {LINE_KIND_LABELS[line.kind]}
                  </Badge>
                </div>
                <p className="text-muted-foreground">
                  {line.amount === null
                    ? t.variableAmount
                    : `${line.kind === "discount" ? "− " : ""}${money(line.amount)}`}
                  {" · "}
                  {t.fromTo(
                    formatPeriod(line.fromPeriod),
                    line.toPeriod ? formatPeriod(line.toPeriod) : null,
                  )}
                </p>
              </li>
            ))}
          </ul>
        )}
        <dl className="mt-3 border-t border-border pt-2">
          <Fact label={t.deposit}>
            {lease.depositAmount > 0
              ? `${money(lease.depositAmount)} · ${DEPOSIT_LABELS[lease.depositStatus]}`
              : DEPOSIT_LABELS.none}
          </Fact>
        </dl>
      </Card>
    </div>
  );
}
