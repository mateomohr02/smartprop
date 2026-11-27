"use client";

import {
  FEE_BASES,
  LATE_FEE_DESTINATIONS,
  LEASE_REGIMES,
  MANAGEMENT_CURRENCIES,
  type LeaseIndexType,
  type LeaseRegime,
} from "@smartprop/shared";
import { useFormContext } from "react-hook-form";
import { Checkbox, Select } from "@/components/ui/select";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import {
  allowedIndexTypes,
  amountOf,
  fixedAdjustMonths,
  indexDefaults,
  regimeDefaults,
  type LeaseFormValues,
} from "../schemas/lease-form.schema";
import {
  FEE_BASE_LABELS,
  INDEX_LABELS,
  LATE_FEE_DESTINATION_LABELS,
  MESSAGES,
  REGIME_LABELS,
} from "../messages";

/** Paso 2 · Plazo, monto y moneda (y dia de vencimiento). Al terminarlo se crea el borrador. */
export function StepTerms() {
  const t = MESSAGES.wizard.step2;
  const { register, formState } = useFormContext<LeaseFormValues>();
  const errors = formState.errors;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField id="lease-start" label={t.startDate} error={errors.startDate?.message}>
        {(control) => <Input type="date" {...control} {...register("startDate")} />}
      </FormField>
      <FormField id="lease-end" label={t.endDate} error={errors.endDate?.message}>
        {(control) => <Input type="date" {...control} {...register("endDate")} />}
      </FormField>
      <FormField id="lease-currency" label={t.currency} error={errors.currency?.message}>
        {(control) => (
          <Select {...control} {...register("currency")}>
            {MANAGEMENT_CURRENCIES.map((currency) => (
              <option key={currency} value={currency}>
                {currency}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <FormField
        id="lease-rent"
        label={t.baseRent}
        hint={t.baseRentHint}
        error={errors.baseRent?.message}
      >
        {(control) => (
          <Input inputMode="decimal" autoComplete="off" {...control} {...register("baseRent")} />
        )}
      </FormField>
      <FormField
        id="lease-due-day"
        label={t.dueDay}
        hint={t.dueDayHint}
        error={errors.dueDay?.message}
      >
        {(control) => (
          <Input inputMode="numeric" autoComplete="off" {...control} {...register("dueDay")} />
        )}
      </FormField>
    </div>
  );
}

/**
 * Paso 3 · Ajuste del alquiler. Las reglas por regimen salen de `packages/shared` (`LEASE_REGIME_RULES`): el regimen limita los
 * indices y puede fijar la periodicidad. Con el indice, el desfase (meses para IPC, dias para ICL) tiene su valor por defecto.
 */
export function StepAdjustment() {
  const t = MESSAGES.wizard.step3;
  const { register, formState, setValue, watch } = useFormContext<LeaseFormValues>();
  const errors = formState.errors;
  const regime = watch("regime");
  const indexType = watch("indexType");
  const adjust = watch("adjustEveryMonths");
  const fixed = fixedAdjustMonths(regime);
  const noIndex = indexType === "none";

  function apply(
    values: { indexType: LeaseIndexType; adjustEveryMonths: string },
    regimeNext: LeaseRegime,
  ) {
    const defaults = indexDefaults(regimeNext, values.indexType, values.adjustEveryMonths);
    setValue("indexType", values.indexType, { shouldDirty: true });
    setValue("adjustEveryMonths", defaults.adjustEveryMonths, { shouldDirty: true });
    setValue("indexLagMonths", defaults.indexLagMonths, { shouldDirty: true });
    setValue("indexLagDays", defaults.indexLagDays, { shouldDirty: true });
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField
        id="lease-regime"
        label={t.regime}
        error={errors.regime?.message}
        className="sm:col-span-2"
      >
        {(control) => (
          <Select
            {...control}
            {...register("regime", {
              onChange: (event: { target: { value: string } }) => {
                const next = event.target.value as LeaseRegime;
                apply(regimeDefaults(next, { indexType, adjustEveryMonths: adjust }), next);
              },
            })}
          >
            {LEASE_REGIMES.map((value) => (
              <option key={value} value={value}>
                {REGIME_LABELS[value]}
              </option>
            ))}
          </Select>
        )}
      </FormField>

      <FormField id="lease-index" label={t.index} error={errors.indexType?.message}>
        {(control) => (
          <Select
            {...control}
            {...register("indexType", {
              onChange: (event: { target: { value: string } }) => {
                const next = event.target.value as LeaseIndexType;
                apply({ indexType: next, adjustEveryMonths: adjust }, regime);
              },
            })}
          >
            {allowedIndexTypes(regime).map((value) => (
              <option key={value} value={value}>
                {INDEX_LABELS[value]}
              </option>
            ))}
          </Select>
        )}
      </FormField>

      <FormField
        id="lease-adjust"
        label={t.adjustEvery}
        hint={noIndex ? t.adjustEveryNone : fixed !== null ? t.adjustEveryFixed(fixed) : undefined}
        error={errors.adjustEveryMonths?.message}
      >
        {(control) => (
          <Select
            disabled={noIndex || fixed !== null}
            {...control}
            {...register("adjustEveryMonths")}
          >
            {noIndex ? <option value="" /> : null}
            {Array.from({ length: 12 }, (_, index) => index + 1).map((months) => (
              <option key={months} value={String(months)}>
                {t.monthsOption(months)}
              </option>
            ))}
          </Select>
        )}
      </FormField>

      {indexType === "ipc" ? (
        <FormField
          id="lease-lag-months"
          label={t.lagMonths}
          hint={t.lagMonthsHint}
          error={errors.indexLagMonths?.message}
        >
          {(control) => <Input inputMode="numeric" {...control} {...register("indexLagMonths")} />}
        </FormField>
      ) : null}
      {indexType === "icl" ? (
        <FormField
          id="lease-lag-days"
          label={t.lagDays}
          hint={t.lagDaysHint}
          error={errors.indexLagDays?.message}
        >
          {(control) => <Input inputMode="numeric" {...control} {...register("indexLagDays")} />}
        </FormField>
      ) : null}

      {!noIndex ? (
        <div className="sm:col-span-2">
          <Checkbox label={t.notify} {...register("notifyLessee")} />
        </div>
      ) : null}
    </div>
  );
}

/** Paso 4 · Punitorios y honorarios. Los porcentajes se escriben con coma y se guardan en basis points. */
export function StepFees() {
  const t = MESSAGES.wizard.step4;
  const { register, formState, watch } = useFormContext<LeaseFormValues>();
  const errors = formState.errors;
  const lateFee = amountOf(watch("lateFeePercent")) ?? 0;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField
        id="lease-late-fee"
        label={t.lateFee}
        hint={t.lateFeeHint}
        error={errors.lateFeePercent?.message}
      >
        {(control) => (
          <Input
            inputMode="decimal"
            autoComplete="off"
            {...control}
            {...register("lateFeePercent")}
          />
        )}
      </FormField>
      {lateFee > 0 ? (
        <FormField
          id="lease-late-fee-to"
          label={t.lateFeeTo}
          error={errors.lateFeeDestination?.message}
        >
          {(control) => (
            <Select {...control} {...register("lateFeeDestination")}>
              {LATE_FEE_DESTINATIONS.map((value) => (
                <option key={value} value={value}>
                  {LATE_FEE_DESTINATION_LABELS[value]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      ) : null}
      <FormField
        id="lease-admin-fee"
        label={t.adminFee}
        hint={t.adminFeeHint}
        error={errors.adminFeePercent?.message}
      >
        {(control) => (
          <Input
            inputMode="decimal"
            autoComplete="off"
            {...control}
            {...register("adminFeePercent")}
          />
        )}
      </FormField>
      <FormField
        id="lease-admin-fee-base"
        label={t.adminFeeBase}
        error={errors.adminFeeBase?.message}
      >
        {(control) => (
          <Select {...control} {...register("adminFeeBase")}>
            {FEE_BASES.map((value) => (
              <option key={value} value={value}>
                {FEE_BASE_LABELS[value]}
              </option>
            ))}
          </Select>
        )}
      </FormField>
    </div>
  );
}
