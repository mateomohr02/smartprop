"use client";

import { CONTRACT_LINE_KINDS, MAX_LINE_TEMPLATES_PER_CONTRACT } from "@smartprop/shared";
import { useFieldArray, useFormContext } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { LINE_KIND_LABELS, MESSAGES } from "../messages";
import type { LeaseFormValues } from "../schemas/lease-form.schema";

const t = MESSAGES.wizard.step5;

/** Mes actual como `AAAA-MM`, para sugerir el inicio de un cargo nuevo. */
function suggestedMonth(startDate: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate.slice(0, 7) : "";
}

/** Paso 5 · Deposito en garantia y cargos programados (expensas, servicios, otros cargos y descuentos). */
export function StepDepositLines() {
  const { register, control, formState, getValues } = useFormContext<LeaseFormValues>();
  const { fields, append, remove } = useFieldArray({ control, name: "lineTemplates" });
  const errors = formState.errors;
  const currency = getValues("currency");

  return (
    <div className="space-y-6">
      <FormField
        id="lease-deposit"
        label={`${t.deposit} (${currency})`}
        hint={t.depositHint}
        error={errors.depositAmount?.message}
        className="sm:max-w-sm"
      >
        {(field) => (
          <Input inputMode="decimal" autoComplete="off" {...field} {...register("depositAmount")} />
        )}
      </FormField>

      <section aria-labelledby="lease-lines-title" className="space-y-3">
        <div>
          <h3 id="lease-lines-title" className="text-sm font-semibold">
            {t.lines}
          </h3>
          <p className="text-xs text-muted-foreground">{t.linesHint}</p>
        </div>

        {fields.length === 0 ? (
          <p className="rounded-lg bg-muted px-4 py-4 text-center text-sm text-muted-foreground">
            {t.empty}
          </p>
        ) : null}

        <ul className="space-y-3">
          {fields.map((item, index) => {
            const lineErrors = errors.lineTemplates?.[index];
            return (
              <li key={item.id} className="space-y-3 rounded-lg border border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">{`Cargo ${index + 1}`}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={t.remove(index + 1)}
                    onClick={() => remove(index)}
                  >
                    Quitar
                  </Button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField
                    id={`line-${index}-kind`}
                    label={t.kind}
                    error={lineErrors?.kind?.message}
                  >
                    {(field) => (
                      <Select {...field} {...register(`lineTemplates.${index}.kind`)}>
                        {CONTRACT_LINE_KINDS.map((kind) => (
                          <option key={kind} value={kind}>
                            {LINE_KIND_LABELS[kind]}
                          </option>
                        ))}
                      </Select>
                    )}
                  </FormField>
                  <FormField
                    id={`line-${index}-description`}
                    label={t.description}
                    error={lineErrors?.description?.message}
                  >
                    {(field) => (
                      <Input
                        maxLength={80}
                        autoComplete="off"
                        {...field}
                        {...register(`lineTemplates.${index}.description`)}
                      />
                    )}
                  </FormField>
                  <FormField
                    id={`line-${index}-amount`}
                    label={t.amount}
                    hint={t.amountHint}
                    error={lineErrors?.amount?.message}
                    className="sm:col-span-2"
                  >
                    {(field) => (
                      <Input
                        inputMode="decimal"
                        autoComplete="off"
                        {...field}
                        {...register(`lineTemplates.${index}.amount`)}
                      />
                    )}
                  </FormField>
                  <FormField
                    id={`line-${index}-from`}
                    label={t.from}
                    error={lineErrors?.fromMonth?.message}
                  >
                    {(field) => (
                      <Input
                        type="month"
                        {...field}
                        {...register(`lineTemplates.${index}.fromMonth`)}
                      />
                    )}
                  </FormField>
                  <FormField
                    id={`line-${index}-to`}
                    label={t.to}
                    error={lineErrors?.toMonth?.message}
                  >
                    {(field) => (
                      <Input
                        type="month"
                        {...field}
                        {...register(`lineTemplates.${index}.toMonth`)}
                      />
                    )}
                  </FormField>
                </div>
              </li>
            );
          })}
        </ul>

        {errors.lineTemplates?.message ? (
          <p className="text-xs text-err">{errors.lineTemplates.message}</p>
        ) : null}

        <Button
          type="button"
          variant="outline"
          disabled={fields.length >= MAX_LINE_TEMPLATES_PER_CONTRACT}
          onClick={() =>
            append({
              kind: "expenses",
              description: "",
              amount: "",
              fromMonth: suggestedMonth(getValues("startDate")),
              toMonth: "",
            })
          }
        >
          {t.add}
        </Button>
      </section>
    </div>
  );
}
