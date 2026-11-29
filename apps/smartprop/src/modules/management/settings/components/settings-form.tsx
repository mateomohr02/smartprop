"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  MANAGEMENT_SETTINGS_LIMITS,
  ManagementSettingsUpdateSchema,
  ReceiptPointOfSaleSchema,
  formatReceiptNumber,
  type ManagementSettingsDto,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm, useWatch, type FieldPath, type UseFormRegisterReturn } from "react-hook-form";
import type { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { failureText } from "@/modules/management/shared/messages";
import { formatLocalDay } from "@/modules/management/shared/lib/dates";
import { Fact, Facts } from "@/modules/management/shared/components/facts";
import type { UpdateSettingsAction } from "../actions/settings.actions";
import { MESSAGES } from "../messages";

const t = MESSAGES;

type Input_ = z.input<typeof ManagementSettingsUpdateSchema>;
type Output_ = z.output<typeof ManagementSettingsUpdateSchema>;
type FieldName = FieldPath<Input_>;

const FIELD_NAMES: readonly FieldName[] = [
  "receiptPointOfSale",
  "agentsCanCollect",
  "unsettledOwnerAlertDays",
  "contractEndAlertDays",
  "adjustmentLeadDays",
  "alertDigestEnabled",
];

export interface SettingsFormProps {
  settings: ManagementSettingsDto;
  /** Solo el dueño escribe. Para otro rol el formulario es de lectura (la API igual responde 403 a un PUT). */
  canEdit: boolean;
  updateAction: UpdateSettingsAction;
}

function toValues(settings: ManagementSettingsDto): Input_ {
  return {
    receiptPointOfSale: settings.receiptPointOfSale,
    agentsCanCollect: settings.agentsCanCollect,
    unsettledOwnerAlertDays: settings.unsettledOwnerAlertDays,
    contractEndAlertDays: settings.contractEndAlertDays,
    adjustmentLeadDays: settings.adjustmentLeadDays,
    alertDigestEnabled: settings.alertDigestEnabled,
  };
}

/**
 * G15 · Configuracion de la gestion: punto de numeracion de recibos, quien cobra, plazos de las alertas y resumen diario. Un
 * solo formulario con el schema compartido; la API vuelve a validar y decide el rol (solo el dueño guarda).
 */
export function SettingsForm({ settings, canEdit, updateAction }: SettingsFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    control,
    setError,
    formState: { errors, isDirty },
  } = useForm<Input_, unknown, Output_>({
    resolver: zodResolver(ManagementSettingsUpdateSchema),
    defaultValues: toValues(settings),
  });
  const point = useWatch({ control, name: "receiptPointOfSale" });
  const pointCheck = ReceiptPointOfSaleSchema.safeParse(point);

  const onSubmit = handleSubmit((values) => {
    setNotice(null);
    startTransition(async () => {
      const result = await updateAction(values);
      if (result.ok) {
        reset(toValues(result.data));
        setNotice({ tone: "success", text: t.saved });
        router.refresh();
        return;
      }
      for (const issue of result.fieldErrors) {
        if ((FIELD_NAMES as readonly string[]).includes(issue.field)) {
          setError(issue.field as FieldName, { type: "server", message: issue.message });
        }
      }
      setNotice({ tone: "error", text: failureText(result.kind, result.code, result.message) });
    });
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4" aria-busy={isPending}>
      {!canEdit ? <Alert variant="info">{t.readOnly}</Alert> : null}
      {notice ? <Alert variant={notice.tone}>{notice.text}</Alert> : null}

      <fieldset disabled={!canEdit || isPending} className="min-w-0 space-y-4">
        <section aria-labelledby="cfg-recibos" className="card space-y-4 p-4 md:p-5">
          <h2 id="cfg-recibos" className="text-base font-semibold md:text-lg">
            {t.receipts.title}
          </h2>
          <FormField
            id="cfg-punto"
            label={t.receipts.pointOfSale}
            hint={t.receipts.hint}
            error={errors.receiptPointOfSale?.message}
          >
            {(field) => (
              <Input
                {...field}
                type="number"
                inputMode="numeric"
                min={MANAGEMENT_SETTINGS_LIMITS.receiptPointOfSale.min}
                max={MANAGEMENT_SETTINGS_LIMITS.receiptPointOfSale.max}
                className="max-w-40 tabular-nums"
                {...register("receiptPointOfSale", { valueAsNumber: true })}
              />
            )}
          </FormField>
          {pointCheck.success ? (
            <p className="text-sm text-muted-foreground tabular-nums">
              {t.receipts.preview(formatReceiptNumber(pointCheck.data, 123))}
            </p>
          ) : null}
        </section>

        <section aria-labelledby="cfg-cobra" className="card space-y-4 p-4 md:p-5">
          <h2 id="cfg-cobra" className="text-base font-semibold md:text-lg">
            {t.collecting.title}
          </h2>
          <Switch
            id="cfg-agentes"
            label={t.collecting.agentsCanCollect}
            hint={t.collecting.agentsHint}
            {...register("agentsCanCollect")}
          />
        </section>

        <section aria-labelledby="cfg-alertas" className="card space-y-4 p-4 md:p-5">
          <h2 id="cfg-alertas" className="text-base font-semibold md:text-lg">
            {t.alerts.title}
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            <DaysField
              id="cfg-liquidar"
              label={t.alerts.unsettledOwnerAlertDays}
              hint={t.alerts.unsettledHint}
              error={errors.unsettledOwnerAlertDays?.message}
              limits={MANAGEMENT_SETTINGS_LIMITS.unsettledOwnerAlertDays}
              registration={register("unsettledOwnerAlertDays", { valueAsNumber: true })}
            />
            <DaysField
              id="cfg-fin"
              label={t.alerts.contractEndAlertDays}
              hint={t.alerts.contractEndHint}
              error={errors.contractEndAlertDays?.message}
              limits={MANAGEMENT_SETTINGS_LIMITS.contractEndAlertDays}
              registration={register("contractEndAlertDays", { valueAsNumber: true })}
            />
            <DaysField
              id="cfg-ajuste"
              label={t.alerts.adjustmentLeadDays}
              hint={t.alerts.adjustmentHint}
              error={errors.adjustmentLeadDays?.message}
              limits={MANAGEMENT_SETTINGS_LIMITS.adjustmentLeadDays}
              registration={register("adjustmentLeadDays", { valueAsNumber: true })}
            />
          </div>
        </section>

        <section aria-labelledby="cfg-resumen" className="card space-y-4 p-4 md:p-5">
          <h2 id="cfg-resumen" className="text-base font-semibold md:text-lg">
            {t.digest.title}
          </h2>
          <Switch
            id="cfg-digest"
            label={t.digest.enabled}
            hint={t.digest.hint}
            {...register("alertDigestEnabled")}
          />
        </section>
      </fieldset>

      <section aria-labelledby="cfg-corridas" className="card space-y-2 p-4 md:p-5">
        <h2 id="cfg-corridas" className="text-base font-semibold md:text-lg">
          {t.lastRuns.title}
        </h2>
        <Facts className="max-w-none">
          <Fact label={t.lastRuns.alerts}>
            {settings.alertsLastRunOn ? formatLocalDay(settings.alertsLastRunOn) : t.lastRuns.never}
          </Fact>
          <Fact label={t.lastRuns.adjustments}>
            {settings.adjustmentsLastRunOn
              ? formatLocalDay(settings.adjustmentsLastRunOn)
              : t.lastRuns.never}
          </Fact>
        </Facts>
      </section>

      {canEdit ? (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {!isDirty && !isPending ? (
            <p className="text-sm text-muted-foreground">{t.noChanges}</p>
          ) : null}
          <Button type="submit" disabled={!isDirty || isPending}>
            {isPending ? t.saving : t.save}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

function DaysField({
  id,
  label,
  hint,
  error,
  limits,
  registration,
}: {
  id: string;
  label: string;
  hint: string;
  error: string | undefined;
  limits: { min: number; max: number };
  registration: UseFormRegisterReturn;
}) {
  return (
    <FormField id={id} label={label} hint={hint} error={error}>
      {(field) => (
        <div className="flex items-center gap-2">
          <Input
            {...field}
            type="number"
            inputMode="numeric"
            min={limits.min}
            max={limits.max}
            className="max-w-28 tabular-nums"
            {...registration}
          />
          <span className="text-sm text-muted-foreground">{t.alerts.unit}</span>
        </div>
      )}
    </FormField>
  );
}

/** Casilla con su explicacion debajo: area de toque de 44 px y el texto es parte de la etiqueta. */
function Switch({
  id,
  label,
  hint,
  ...rest
}: { id: string; label: string; hint: string } & React.ComponentProps<"input">) {
  return (
    <label htmlFor={id} className="flex min-h-11 items-start gap-3 text-sm">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]"
        {...rest}
      />
      <span>
        <span className="font-medium">{label}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}
