"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { MAX_INSTALLMENT_LINES, type InstallmentDetailDto } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { replaceInstallmentLinesAction } from "../actions/installments.actions";
import {
  EDITABLE_LINE_KINDS,
  LinesFormSchema,
  formFieldOfLineError,
  formToPayload,
  formTotal,
  linesToForm,
  payloadProblem,
  type LinesFormValues,
} from "../lib/lines-form";
import { LINE_KIND_LABELS, MESSAGES, failureText } from "../messages";

const t = MESSAGES.editor;

export interface InstallmentLinesEditorProps {
  installment: InstallmentDetailDto;
}

/**
 * Edicion de las lineas de un borrador (G5 · Cuotas): completar los montos variables y el alquiler de un periodo parcial.
 * Reemplaza todas las lineas (`PUT /installments/:id/lines`). Quien puede editar lo decide la API (dueño, admin y agente).
 */
export function InstallmentLinesEditor({ installment }: InstallmentLinesEditorProps) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const form = useForm<LinesFormValues>({
    resolver: zodResolver(LinesFormSchema),
    defaultValues: linesToForm(installment.lines),
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "lines" });
  const { errors, isSubmitting } = form.formState;
  const watched = useWatch({ control: form.control, name: "lines" });
  const { total, hasMissing } = formTotal(watched ?? []);
  const negative = total < 0n;
  const money = (minor: bigint) => formatMoney(minor, installment.currency);

  async function onSubmit(values: LinesFormValues) {
    setFormError(null);
    setSaved(false);
    const payload = formToPayload(values);
    const problem = payloadProblem(payload);
    if (problem) {
      setFormError(problem);
      return;
    }
    const result = await replaceInstallmentLinesAction(installment.id, payload);
    if (result.ok) {
      setSaved(true);
      router.refresh();
      return;
    }
    let placed = false;
    for (const fieldError of result.fieldErrors) {
      const name = formFieldOfLineError(fieldError.field);
      if (name) {
        form.setError(name, { message: fieldError.message });
        placed = true;
      }
    }
    setFormError(
      placed && result.kind === "validation"
        ? t.invalid
        : failureText(result.kind, result.code, result.message),
    );
    // Un borrador que dejo de serlo (409): se vuelve a leer para mostrar el estado real.
    if (result.kind === "conflict") router.refresh();
  }

  return (
    <section aria-labelledby="editar-lineas" className="card p-4 md:p-5">
      <h2 id="editar-lineas" className="text-base font-semibold md:text-lg">
        {t.title}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{t.intro}</p>
      <form noValidate className="mt-4 space-y-4" onSubmit={form.handleSubmit(onSubmit)}>
        <ol className="space-y-4">
          {fields.map((field, index) => {
            const kind = watched?.[index]?.kind ?? field.kind;
            return (
              <li key={field.id} className="space-y-3 rounded-lg border border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold">{t.lineLabel(index + 1)}</p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => remove(index)}
                    disabled={fields.length <= 1 || isSubmitting}
                    aria-label={t.removeLine(index + 1)}
                  >
                    Quitar
                  </Button>
                </div>
                <FormField
                  id={`line-${index}-description`}
                  label={t.description}
                  error={errors.lines?.[index]?.description?.message}
                >
                  {(control) => (
                    <Input {...control} {...form.register(`lines.${index}.description`)} />
                  )}
                </FormField>
                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField
                    id={`line-${index}-kind`}
                    label={t.kind}
                    error={errors.lines?.[index]?.kind?.message}
                  >
                    {(control) => (
                      <Select {...control} {...form.register(`lines.${index}.kind`)}>
                        {EDITABLE_LINE_KINDS.map((option) => (
                          <option key={option} value={option}>
                            {LINE_KIND_LABELS[option]}
                          </option>
                        ))}
                      </Select>
                    )}
                  </FormField>
                  <FormField
                    id={`line-${index}-amount`}
                    label={t.amount}
                    hint={kind === "discount" ? t.discountHint : t.amountHint(installment.currency)}
                    error={errors.lines?.[index]?.amount?.message}
                  >
                    {(control) => (
                      <Input
                        inputMode="decimal"
                        autoComplete="off"
                        {...control}
                        {...form.register(`lines.${index}.amount`)}
                      />
                    )}
                  </FormField>
                </div>
              </li>
            );
          })}
        </ol>

        {errors.lines?.root?.message || errors.lines?.message ? (
          <p className="text-sm text-err" role="alert">
            {errors.lines?.root?.message ?? errors.lines?.message}
          </p>
        ) : null}

        <Button
          type="button"
          variant="outline"
          disabled={fields.length >= MAX_INSTALLMENT_LINES || isSubmitting}
          onClick={() =>
            append({
              kind: "charge",
              description: "",
              amount: "",
              templateId: null,
              reimbursesExpenseId: null,
            })
          }
        >
          {t.addLine}
        </Button>

        <p className="flex items-baseline justify-between gap-3 border-t border-border pt-3 text-sm">
          <span className="font-medium">{t.total}</span>
          <span className="font-semibold whitespace-nowrap" aria-live="polite">
            {hasMissing ? `${money(total)} (provisorio)` : money(total)}
          </span>
        </p>
        {negative ? <Alert variant="warning">{t.totalNegative}</Alert> : null}
        {formError ? <Alert variant="error">{formError}</Alert> : null}
        {saved ? <Alert variant="success">{t.saved}</Alert> : null}

        <div className="flex justify-end">
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? t.saving : t.save}
          </Button>
        </div>
      </form>
    </section>
  );
}
