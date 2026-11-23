"use client";

import {
  LISTING_LOCALES,
  LISTING_OPERATIONS,
  PRICE_CURRENCIES,
  type ListingLocale,
  type UserDto,
} from "@smartprop/shared";
import { useId, useRef, useState } from "react";
import { useFormContext } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Checkbox, Select, Textarea } from "@/components/ui/select";
import { messagesFor, type PublishIssue } from "../lib/publish-errors";
import { LOCALE_LABELS, OPERATION_LABELS } from "../messages";
import type { ListingFormValues } from "../schemas/listing-form.schema";

export interface StepListingProps {
  /** Usuarios activos para elegir al agente responsable (vacio para el rol agente: la API no se lo deja listar). */
  agents: readonly UserDto[];
  /** Una publicacion ya creada no cambia de operacion (D12: una publicacion por operacion). */
  operationLocked: boolean;
  /** Publicacion cerrada: solo lectura (no se reabre). */
  readOnly: boolean;
  publishIssues: readonly PublishIssue[];
}

/** Paso 2 · Publicación: operación, precio, agente y textos por idioma. */
export function StepListing({
  agents,
  operationLocked,
  readOnly,
  publishIssues,
}: StepListingProps) {
  const {
    register,
    watch,
    setValue,
    formState: { errors },
  } = useFormContext<ListingFormValues>();
  const [locale, setLocale] = useState<ListingLocale>("es");
  const tabs = useRef<Record<string, HTMLButtonElement | null>>({});
  const base = useId();
  const issue = (field: string) => messagesFor(publishIssues, 2, field);
  const priceVisible = watch("priceVisible");
  const financingAvailable = watch("financingAvailable");

  // Si un error cae en un idioma que no se esta viendo, se muestra esa pestana (si no, el error queda oculto).
  const translationErrors = errors.translations;
  const [seenErrors, setSeenErrors] = useState(translationErrors);
  if (seenErrors !== translationErrors) {
    setSeenErrors(translationErrors);
    const first = LISTING_LOCALES.find((code) => translationErrors?.[code]);
    if (first && !translationErrors?.[locale]) setLocale(first);
  }

  function onTabKeyDown(event: React.KeyboardEvent, index: number) {
    const last = LISTING_LOCALES.length - 1;
    const move =
      event.key === "ArrowRight"
        ? index === last
          ? 0
          : index + 1
        : event.key === "ArrowLeft"
          ? index === 0
            ? last
            : index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (move === null) return;
    event.preventDefault();
    const next = LISTING_LOCALES[move];
    if (next) {
      setLocale(next);
      tabs.current[next]?.focus();
    }
  }

  return (
    <fieldset disabled={readOnly} className="space-y-6">
      {readOnly ? (
        <Alert variant="info">
          Esta publicación está cerrada y no se puede reabrir. Si el inmueble vuelve al mercado,
          creá una publicación nueva.
        </Alert>
      ) : null}

      <div className="space-y-4 card p-4">
        <h3 className="text-base font-semibold">Operación y precio</h3>
        <div className="grid gap-3 sm:grid-cols-[1fr_8rem_1fr]">
          <FormField id="l-operation" label="Operación" error={errors.operation?.message}>
            {(control) => (
              <Select
                {...control}
                disabled={operationLocked || readOnly}
                {...register("operation")}
              >
                {LISTING_OPERATIONS.map((operation) => (
                  <option key={operation} value={operation}>
                    {OPERATION_LABELS[operation]}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField id="l-currency" label="Moneda" error={errors.priceCurrency?.message}>
            {(control) => (
              <Select {...control} {...register("priceCurrency")}>
                {PRICE_CURRENCIES.map((currency) => (
                  <option key={currency} value={currency}>
                    {currency}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField
            id="l-price"
            label="Precio"
            hint="Obligatorio para publicar aunque no se muestre. Usá coma para los decimales."
            error={errors.priceText?.message ?? issue("priceText")}
          >
            {(control) => <Input {...control} inputMode="decimal" {...register("priceText")} />}
          </FormField>
        </div>

        <Checkbox
          label={'Mostrar "Consultar precio" en lugar del precio'}
          checked={!priceVisible}
          onChange={(event) =>
            setValue("priceVisible", !event.target.checked, { shouldDirty: true })
          }
        />

        <FormField
          id="l-expenses"
          label="Expensas (ARS, opcional)"
          error={errors.expensesText?.message}
        >
          {(control) => <Input {...control} inputMode="decimal" {...register("expensesText")} />}
        </FormField>

        <Checkbox label="Acepta financiación" {...register("financingAvailable")} />
        {financingAvailable ? (
          <FormField
            id="l-financing-detail"
            label="Detalle de la financiación"
            hint="Opcional. Hasta 500 caracteres, por ejemplo: anticipo del 30% y saldo en 24 cuotas."
            error={errors.financingDetail?.message}
          >
            {(control) => (
              <Textarea {...control} rows={3} maxLength={500} {...register("financingDetail")} />
            )}
          </FormField>
        ) : null}

        <Checkbox label="Destacada en el sitio" {...register("isFeatured")} />

        {agents.length > 0 ? (
          <FormField
            id="l-agent"
            label="Agente responsable"
            hint="Recibe las consultas de esta publicación."
            error={errors.agentId?.message}
          >
            {(control) => (
              <Select {...control} {...register("agentId")}>
                <option value="">Sin asignar</option>
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        ) : null}
      </div>

      <div className="space-y-3 card p-4">
        <h3 className="text-base font-semibold">Textos por idioma</h3>
        <div role="tablist" aria-label="Idioma" className="flex flex-wrap gap-1">
          {LISTING_LOCALES.map((code, index) => {
            const selected = code === locale;
            return (
              <button
                key={code}
                type="button"
                role="tab"
                id={`${base}-tab-${code}`}
                aria-selected={selected}
                aria-controls={`${base}-panel-${code}`}
                tabIndex={selected ? 0 : -1}
                ref={(node) => {
                  tabs.current[code] = node;
                }}
                onClick={() => setLocale(code)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
                className="chip disabled:opacity-50"
              >
                {LOCALE_LABELS[code]}
              </button>
            );
          })}
        </div>

        {LISTING_LOCALES.map((code) => {
          const field = errors.translations?.[code];
          return (
            <div
              key={code}
              role="tabpanel"
              id={`${base}-panel-${code}`}
              aria-labelledby={`${base}-tab-${code}`}
              hidden={code !== locale}
              className="space-y-3"
            >
              {code !== "es" ? (
                <p className="text-xs text-muted-foreground">
                  Opcional. La traducción no se hace sola: la escribís vos. En el sitio solo se
                  muestra si la marcás como aprobada.
                </p>
              ) : null}
              <FormField
                id={`l-title-${code}`}
                label={`Título (${LOCALE_LABELS[code]})`}
                error={field?.title?.message ?? issue(`translations.${code}.title`)}
              >
                {(control) => (
                  <Input {...control} {...register(`translations.${code}.title` as const)} />
                )}
              </FormField>
              <FormField
                id={`l-description-${code}`}
                label={`Descripción (${LOCALE_LABELS[code]})`}
                error={field?.description?.message ?? issue(`translations.${code}.description`)}
              >
                {(control) => (
                  <Textarea
                    {...control}
                    rows={5}
                    {...register(`translations.${code}.description` as const)}
                  />
                )}
              </FormField>
              {code !== "es" ? (
                <>
                  <Checkbox
                    label="Traducción aprobada (se muestra en el sitio)"
                    {...register(`translations.${code}.approved` as const)}
                  />
                  {issue(`translations.${code}`) ? (
                    <p className="text-xs text-err">{issue(`translations.${code}`)}</p>
                  ) : null}
                </>
              ) : null}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
