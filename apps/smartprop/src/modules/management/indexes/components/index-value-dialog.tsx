"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { AdminIndexValueDto, IndexSeries } from "@smartprop/shared";
import { useMemo, useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import type { SaveIndexValueAction } from "../actions/indexes.actions";
import { formatLocalDay } from "../lib/dates";
import { formatIndexInput, formatIndexValue } from "../lib/decimal";
import { describeIndexFailure } from "../lib/errors";
import { INDEXES_MESSAGES, SERIES_LABELS } from "../messages";
import {
  buildIndexLoadSchema,
  type IndexLoadInput,
  type IndexLoadOutput,
} from "../schemas/index-load.schema";

const t = INDEXES_MESSAGES.form;

/** Que se carga: una fecha ya elegida (corregir o completar un faltante) o ninguna (alta libre). */
export interface IndexValueTarget {
  valueDate: string | null;
  /** La fecha no se puede cambiar (corregir un valor, o completar un faltante de un solo dia). */
  lockDate: boolean;
  /** Valor actual de esa fecha, para precargar el campo. */
  current?: AdminIndexValueDto | undefined;
}

export interface IndexValueDialogProps {
  open: boolean;
  series: IndexSeries;
  /** Hoy en Buenos Aires (`YYYY-MM-DD`): la fecha del valor no puede ser posterior. */
  today: string;
  target: IndexValueTarget;
  /** Valor guardado de una fecha (de la tabla mostrada), para avisar que se reemplaza. */
  findValue: (valueDate: string) => AdminIndexValueDto | undefined;
  saveAction: SaveIndexValueAction;
  onClose: () => void;
  onSaved: (value: AdminIndexValueDto) => void;
}

/**
 * Carga o correccion manual de un valor (L16-04). Dos pasos en el mismo dialogo: el formulario (React Hook Form + el
 * schema que convierte el texto a `valueE6` sin float) y la confirmacion, que avisa si el valor pasa de proveedor a
 * manual. La API vuelve a validar todo (422 `INDEX_VALUE_INVALID`) y deja el registro en la auditoria.
 */
export function IndexValueDialog(props: IndexValueDialogProps) {
  const label = SERIES_LABELS[props.series];
  const title = props.target.current ? t.titleCorrect(label) : t.titleNew(label);
  return (
    <Modal open={props.open} title={title} onClose={props.onClose}>
      <IndexValueForm {...props} />
    </Modal>
  );
}

function IndexValueForm({
  series,
  today,
  target,
  findValue,
  saveAction,
  onClose,
  onSaved,
}: IndexValueDialogProps) {
  const [isPending, startTransition] = useTransition();
  const [confirm, setConfirm] = useState<IndexLoadOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(() => buildIndexLoadSchema(series, today), [series, today]);
  const label = SERIES_LABELS[series];

  const initialDate = target.valueDate
    ? series === "ipc"
      ? target.valueDate.slice(0, 7)
      : target.valueDate
    : "";
  const {
    register,
    handleSubmit,
    setError: setFieldError,
    formState: { errors },
  } = useForm<IndexLoadInput, unknown, IndexLoadOutput>({
    resolver: zodResolver(schema),
    defaultValues: {
      valueDate: initialDate,
      value: target.current ? formatIndexInput(target.current.valueE6) : "",
    },
  });

  const onReview = handleSubmit((output) => {
    setError(null);
    setConfirm(output);
  });

  function save() {
    if (confirm === null) return;
    setError(null);
    startTransition(async () => {
      const result = await saveAction(series, confirm.valueDate, { valueE6: confirm.valueE6 });
      if (result.ok) {
        onSaved(result.data);
        return;
      }
      const view = describeIndexFailure(result);
      let general = view.general;
      if (view.fields.value) setFieldError("value", { type: "server", message: view.fields.value });
      if (view.fields.valueDate) {
        if (target.lockDate) general = [view.fields.valueDate, general].filter(Boolean).join(" ");
        else setFieldError("valueDate", { type: "server", message: view.fields.valueDate });
      }
      // Un error de un campo se corrige en el formulario; el resto se avisa donde esta la persona.
      if (view.fields.value || (view.fields.valueDate && !target.lockDate)) setConfirm(null);
      setError(general);
    });
  }

  if (confirm !== null) {
    const existing = findValue(confirm.valueDate);
    return (
      <div className="space-y-4" aria-busy={isPending}>
        <p className="text-sm text-muted-foreground">{t.confirmTitle}</p>
        {error ? <Alert variant="error">{error}</Alert> : null}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">{t.summarySeries}</dt>
          <dd className="font-medium">{label}</dd>
          <dt className="text-muted-foreground">{t.summaryDate}</dt>
          <dd className="font-medium">{formatLocalDay(confirm.valueDate)}</dd>
          <dt className="text-muted-foreground">{t.summaryValue}</dt>
          <dd className="font-mono font-semibold">{formatIndexValue(confirm.valueE6)}</dd>
        </dl>
        <ConfirmNotice existing={existing} valueE6={confirm.valueE6} />
        <p className="text-xs text-muted-foreground">{t.effect}</p>
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setError(null);
              setConfirm(null);
            }}
            disabled={isPending}
          >
            {t.back}
          </Button>
          <Button type="button" onClick={save} disabled={isPending}>
            {isPending ? t.saving : t.confirm}
          </Button>
        </div>
      </div>
    );
  }

  const isIpc = series === "ipc";
  return (
    <form onSubmit={onReview} noValidate className="space-y-4">
      {error ? <Alert variant="error">{error}</Alert> : null}
      {target.lockDate ? (
        <div className="space-y-1">
          <p className="text-sm font-medium">{t.date}</p>
          <p className="text-sm">{target.valueDate ? formatLocalDay(target.valueDate) : ""}</p>
          <input type="hidden" {...register("valueDate")} />
        </div>
      ) : (
        <FormField
          id="index-date"
          label={isIpc ? t.month : t.date}
          hint={isIpc ? t.dateIpc : t.dateIcl}
          error={errors.valueDate?.message}
        >
          {(control) => (
            <Input
              {...control}
              type={isIpc ? "month" : "date"}
              max={isIpc ? today.slice(0, 7) : today}
              {...register("valueDate")}
            />
          )}
        </FormField>
      )}
      <FormField id="index-value" label={t.value} hint={t.valueHint} error={errors.value?.message}>
        {(control) => (
          <Input
            {...control}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            {...register("value")}
          />
        )}
      </FormField>
      <div className="flex flex-wrap justify-end gap-2 pt-2">
        <Button type="button" variant="outline" onClick={onClose}>
          {t.cancel}
        </Button>
        <Button type="submit">{t.review}</Button>
      </div>
    </form>
  );
}

/** Que le pasa al valor que ya existe en esa fecha: nuevo, del proveedor que pasa a manual, o manual que se reemplaza. */
function ConfirmNotice({
  existing,
  valueE6,
}: {
  existing: AdminIndexValueDto | undefined;
  valueE6: number;
}) {
  if (existing === undefined) return <Alert variant="info">{t.isNew}</Alert>;
  const current = formatIndexValue(existing.valueE6);
  if (existing.source === "provider") {
    return <Alert variant="warning">{t.replacesProvider(current)}</Alert>;
  }
  return (
    <Alert variant="info">
      {t.replacesManual(current)}
      {existing.valueE6 === valueE6 ? ` ${t.sameValue}` : ""}
    </Alert>
  );
}
