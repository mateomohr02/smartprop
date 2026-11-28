import type { RentAdjustmentDetailDto } from "@smartprop/shared";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { formatLocalDay, formatPeriod } from "@/modules/management/shared/lib/dates";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { formatFactor, formatIndexLevel, formatVariation } from "../lib/format";
import {
  MESSAGES,
  NOTICE_TEXTS,
  SERIES_LABELS,
  SKIP_REASON_LABELS,
  SOURCE_LABELS,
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

export interface AdjustmentPreviewProps {
  adjustment: RentAdjustmentDetailDto;
}

/**
 * Vista previa del ajuste (G7): la ventana del indice (niveles inicial y final), el factor, el alquiler actual y el nuevo,
 * y el aviso destacado si baja. En un ajuste ya resuelto muestra la copia de lo que se uso al calcularlo.
 */
export function AdjustmentPreview({ adjustment }: AdjustmentPreviewProps) {
  const money = (amount: number) => formatMoney(amount, adjustment.currency);
  const open = adjustment.status === "pending_index" || adjustment.status === "proposed";
  const difference =
    adjustment.newAmount === null ? null : adjustment.newAmount - adjustment.previousAmount;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 id="titulo-ajuste" className="text-2xl font-bold break-words md:text-3xl">
          {adjustment.property.address}
        </h1>
        <Badge tone={STATUS_TONES[adjustment.status]}>{STATUS_LABELS[adjustment.status]}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {`Contrato N.º ${adjustment.contractNumber} · ${adjustment.lessee.name} · rige desde ${formatPeriod(adjustment.effectivePeriod)}`}
      </p>

      {adjustment.blocksInstallment ? <Alert variant="error">{t.blocksBanner}</Alert> : null}

      {adjustment.status === "pending_index" ? (
        <Alert variant="warning" className="space-y-2">
          <p className="font-medium">{t.pendingBannerTitle}</p>
          <p>{t.pendingBannerText}</p>
          {adjustment.missingIndexValues.length > 0 ? (
            <ul className="list-disc pl-5">
              {adjustment.missingIndexValues.map((value) => (
                <li key={`${value.series}-${value.valueDate}`}>
                  {t.missingValue(SERIES_LABELS[value.series], formatLocalDay(value.valueDate))}
                </li>
              ))}
            </ul>
          ) : null}
        </Alert>
      ) : null}

      {adjustment.isDecrease && adjustment.status !== "reverted" ? (
        <Alert variant="warning" className="space-y-1">
          <p className="font-medium">{t.decreaseTitle}</p>
          {open ? <p>{t.decreaseText}</p> : null}
        </Alert>
      ) : null}

      <section aria-labelledby="vista-previa" className="card p-4 md:p-5">
        <h2 id="vista-previa" className="text-base font-semibold md:text-lg">
          {open ? t.previewTitle : t.previewTitleDone}
        </h2>
        {adjustment.status === "proposed" ? (
          <p className="mt-1 text-sm text-muted-foreground">{t.proposedHint}</p>
        ) : null}
        <dl className="mt-2 divide-y divide-border">
          <Fact label={`${t.startLevel} (${formatLocalDay(adjustment.startIndexDate)})`}>
            {adjustment.startIndexE6 === null
              ? t.notAvailable
              : formatIndexLevel(adjustment.startIndexE6)}
          </Fact>
          <Fact label={`${t.endLevel} (${formatLocalDay(adjustment.endIndexDate)})`}>
            {adjustment.endIndexE6 === null
              ? t.notAvailable
              : formatIndexLevel(adjustment.endIndexE6)}
          </Fact>
          {adjustment.factorE6 !== null ? (
            <>
              <Fact label={t.factor}>{formatFactor(adjustment.factorE6)}</Fact>
              <Fact label={t.variation}>{formatVariation(adjustment.factorE6)}</Fact>
            </>
          ) : null}
          <Fact label={t.previousAmount}>{money(adjustment.previousAmount)}</Fact>
          <Fact label={t.newAmount}>
            {adjustment.newAmount === null
              ? MESSAGES.list.noNewAmount
              : money(adjustment.newAmount)}
          </Fact>
          {difference !== null ? (
            <Fact label={t.difference}>{`${difference > 0 ? "+" : ""}${money(difference)}`}</Fact>
          ) : null}
          <Fact label={t.effectivePeriod}>{formatPeriod(adjustment.effectivePeriod)}</Fact>
          {adjustment.status === "applied" || adjustment.status === "reverted" ? (
            <Fact label={t.source}>{SOURCE_LABELS[adjustment.source]}</Fact>
          ) : null}
          {adjustment.skipReason ? (
            <Fact label={t.skipReason}>{SKIP_REASON_LABELS[adjustment.skipReason]}</Fact>
          ) : null}
          {adjustment.note ? <Fact label={t.note}>{adjustment.note}</Fact> : null}
        </dl>
      </section>

      {adjustment.status === "applied" && adjustment.noticeStatus ? (
        <section aria-labelledby="aviso-inquilino" className="card p-4 md:p-5">
          <h2 id="aviso-inquilino" className="text-base font-semibold md:text-lg">
            {t.noticeTitle}
          </h2>
          <p className="mt-1 text-sm">{NOTICE_TEXTS[adjustment.noticeStatus]}</p>
        </section>
      ) : null}
    </div>
  );
}
