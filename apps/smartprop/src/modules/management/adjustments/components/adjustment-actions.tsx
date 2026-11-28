"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { RentAdjustmentDetailDto } from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Checkbox, Select, Textarea } from "@/components/ui/select";
import { formatPeriod } from "@/modules/management/shared/lib/dates";
import { formatMoney, parseMoneyInput } from "@/modules/management/shared/lib/money";
import { leaseInstallmentsPath } from "@/modules/management/shared/routes";
import type { ActionResult } from "@/modules/management/leases/types/action-result";
import {
  applyAdjustmentAction,
  revertAdjustmentAction,
  skipAdjustmentAction,
} from "../actions/adjustments.actions";
import {
  SKIP_REASONS,
  SkipFormSchema,
  manualFormSchema,
  manualPayload,
  skipPayload,
  type ManualFormValues,
  type SkipFormValues,
} from "../lib/forms";
import {
  MESSAGES,
  NOTICE_TEXTS,
  SKIP_REASON_LABELS,
  failureText,
  shouldRefresh,
} from "../messages";

type Dialog = "apply" | "manual" | "skip" | "revert" | null;
type Failure = Extract<ActionResult<unknown>, { ok: false }>;

interface Notice {
  tone: "success" | "error";
  text: string;
  /** Que paso con el aviso al inquilino (solo al aplicar). */
  extra?: string;
  code?: string;
}

export interface AdjustmentActionsProps {
  adjustment: RentAdjustmentDetailDto;
}

/**
 * Acciones de un ajuste (G7): aplicar con confirmacion (una baja exige confirmar de forma explicita), aplicar con monto manual y
 * nota, omitir con motivo y revertir. Solo dueño y admin llegan a esta pantalla (la API responde 403 al agente); ocultar un
 * boton no es un control. Los fallos de la API se traducen por codigo: `INDEX_CHANGED` actualiza la vista previa.
 */
export function AdjustmentActions({ adjustment }: AdjustmentActionsProps) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [reverting, setReverting] = useState(false);
  const money = (amount: number) => formatMoney(amount, adjustment.currency);
  const t = MESSAGES.actions;

  function fail(result: Failure) {
    setDialog(null);
    setNotice({
      tone: "error",
      text: failureText(
        result.kind,
        result.code,
        result.message,
        result.fieldErrors.map((e) => e.field),
      ),
      ...(result.code ? { code: result.code } : {}),
    });
    if (shouldRefresh(result.code)) router.refresh();
  }

  function done(text: string, data: RentAdjustmentDetailDto) {
    setDialog(null);
    setNotice({
      tone: "success",
      text,
      ...(data.status === "applied" && data.noticeStatus
        ? { extra: NOTICE_TEXTS[data.noticeStatus] }
        : {}),
    });
    router.refresh();
  }

  async function revert() {
    setReverting(true);
    const result = await revertAdjustmentAction(adjustment.id);
    setReverting(false);
    if (result.ok) done(MESSAGES.revertDialog.done(money(adjustment.previousAmount)), result.data);
    else fail(result);
  }

  const proposed = adjustment.status === "proposed";
  const open = proposed || adjustment.status === "pending_index";
  const canApply = proposed && adjustment.startIndexE6 !== null && adjustment.endIndexE6 !== null;

  return (
    <div className="space-y-3">
      {open || adjustment.status === "applied" ? (
        <div className="flex flex-wrap items-center gap-2">
          {canApply ? (
            <Button type="button" onClick={() => setDialog("apply")}>
              {t.apply}
            </Button>
          ) : null}
          {open ? (
            <Button
              type="button"
              variant={canApply ? "outline" : "default"}
              onClick={() => setDialog("manual")}
            >
              {t.manual}
            </Button>
          ) : null}
          {open ? (
            <Button type="button" variant="ghost" onClick={() => setDialog("skip")}>
              {t.skip}
            </Button>
          ) : null}
          {adjustment.status === "applied" ? (
            <Button type="button" variant="outline" onClick={() => setDialog("revert")}>
              {t.revert}
            </Button>
          ) : null}
        </div>
      ) : null}

      {notice ? (
        <Alert variant={notice.tone} className="space-y-1">
          <p>{notice.text}</p>
          {notice.extra ? <p>{notice.extra}</p> : null}
          {notice.code === "ADJUSTMENT_PERIOD_ISSUED" ? (
            <p>
              <Link
                href={leaseInstallmentsPath(adjustment.contractId)}
                className="font-medium underline underline-offset-2"
              >
                {MESSAGES.detail.installments}
              </Link>
            </p>
          ) : null}
        </Alert>
      ) : null}

      <Modal
        open={dialog === "apply"}
        title={MESSAGES.applyDialog.title}
        onClose={() => setDialog(null)}
      >
        <ApplyForm
          adjustment={adjustment}
          onClose={() => setDialog(null)}
          onFailure={fail}
          onDone={done}
        />
      </Modal>
      <Modal
        open={dialog === "manual"}
        title={MESSAGES.manualDialog.title}
        onClose={() => setDialog(null)}
      >
        <ManualForm
          adjustment={adjustment}
          onClose={() => setDialog(null)}
          onFailure={fail}
          onDone={done}
        />
      </Modal>
      <Modal
        open={dialog === "skip"}
        title={MESSAGES.skipDialog.title}
        onClose={() => setDialog(null)}
      >
        <SkipForm
          adjustment={adjustment}
          onClose={() => setDialog(null)}
          onFailure={fail}
          onDone={done}
        />
      </Modal>
      <ConfirmDialog
        open={dialog === "revert"}
        title={MESSAGES.revertDialog.title}
        confirmLabel={MESSAGES.revertDialog.confirm}
        danger
        pending={reverting}
        onConfirm={() => void revert()}
        onCancel={() => setDialog(null)}
      >
        {MESSAGES.revertDialog.text(money(adjustment.previousAmount))}
      </ConfirmDialog>
    </div>
  );
}

interface FormProps {
  adjustment: RentAdjustmentDetailDto;
  onClose: () => void;
  onFailure: (result: Failure) => void;
  onDone: (text: string, data: RentAdjustmentDetailDto) => void;
}

/** Un 422 de un campo se queda en el dialogo (se corrige y se reenvia); el resto cierra y avisa en la pantalla. */
function isFieldProblem(result: Failure): boolean {
  return result.kind === "validation" && result.fieldErrors.length > 0;
}

// ---------------------------------------------------------------------------------------------------------------
// Aplicar con el indice
// ---------------------------------------------------------------------------------------------------------------

const ApplyFormSchema = z.object({ acknowledge: z.boolean() });
type ApplyValues = z.infer<typeof ApplyFormSchema>;

function ApplyForm({ adjustment, onClose, onFailure, onDone }: FormProps) {
  const t = MESSAGES.applyDialog;
  const [error, setError] = useState<string | null>(null);
  const form = useForm<ApplyValues>({
    resolver: zodResolver(ApplyFormSchema),
    defaultValues: { acknowledge: false },
  });
  const { isSubmitting } = form.formState;
  const acknowledged = useWatch({ control: form.control, name: "acknowledge" });
  const decrease = adjustment.isDecrease;
  const money = (amount: number) => formatMoney(amount, adjustment.currency);
  const next = adjustment.newAmount;

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit(async (values) => {
        if (adjustment.startIndexE6 === null || adjustment.endIndexE6 === null) return;
        setError(null);
        const result = await applyAdjustmentAction(adjustment.id, {
          expectedStartIndexE6: adjustment.startIndexE6,
          expectedEndIndexE6: adjustment.endIndexE6,
          ...(decrease && values.acknowledge ? { acknowledgeDecrease: true } : {}),
        });
        if (result.ok) {
          onDone(
            t.done(money(result.data.newAmount ?? next ?? adjustment.previousAmount)),
            result.data,
          );
        } else if (isFieldProblem(result)) {
          setError(
            failureText(
              result.kind,
              result.code,
              result.message,
              result.fieldErrors.map((e) => e.field),
            ),
          );
        } else {
          onFailure(result);
        }
      })}
    >
      {next !== null ? (
        <p className="text-sm">
          {t.text(
            money(adjustment.previousAmount),
            money(next),
            formatPeriod(adjustment.effectivePeriod),
          )}
        </p>
      ) : null}
      {decrease ? (
        <>
          <Alert variant="warning">
            <p className="font-medium">{MESSAGES.detail.decreaseTitle}</p>
          </Alert>
          <Checkbox label={t.acknowledge} {...form.register("acknowledge")} />
        </>
      ) : null}
      {error ? <Alert variant="error">{error}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={isSubmitting} onClick={onClose}>
          {MESSAGES.actions.cancel}
        </Button>
        <Button
          type="submit"
          variant={decrease ? "danger" : "default"}
          disabled={isSubmitting || (decrease && !acknowledged)}
        >
          {isSubmitting ? MESSAGES.actions.working : decrease ? t.confirmDecrease : t.confirm}
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Monto manual
// ---------------------------------------------------------------------------------------------------------------

function ManualForm({ adjustment, onClose, onFailure, onDone }: FormProps) {
  const t = MESSAGES.manualDialog;
  const [error, setError] = useState<string | null>(null);
  const schema = useMemo(
    () => manualFormSchema(adjustment.previousAmount),
    [adjustment.previousAmount],
  );
  const form = useForm<ManualFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { amount: "", note: "", acknowledge: false },
  });
  const { errors, isSubmitting } = form.formState;
  const amountText = useWatch({ control: form.control, name: "amount" });
  const noteText = useWatch({ control: form.control, name: "note" });
  const parsed = parseMoneyInput(amountText ?? "");
  const isDecrease = parsed !== null && parsed > 0 && parsed < adjustment.previousAmount;
  const isSame = parsed !== null && parsed === adjustment.previousAmount;
  const money = (amount: number) => formatMoney(amount, adjustment.currency);

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit(async (values) => {
        setError(null);
        const result = await applyAdjustmentAction(
          adjustment.id,
          manualPayload(values, adjustment.previousAmount),
        );
        if (result.ok) {
          onDone(
            t.done(money(result.data.newAmount ?? parsed ?? adjustment.previousAmount)),
            result.data,
          );
        } else if (isFieldProblem(result)) {
          for (const fieldError of result.fieldErrors) {
            if (fieldError.field === "manualAmount")
              form.setError("amount", { message: fieldError.message });
            if (fieldError.field === "note") form.setError("note", { message: fieldError.message });
          }
          setError(
            failureText(
              result.kind,
              result.code,
              result.message,
              result.fieldErrors.map((e) => e.field),
            ),
          );
        } else {
          onFailure(result);
        }
      })}
    >
      <p className="text-sm text-muted-foreground">{t.intro}</p>
      <p className="text-sm">
        {`${MESSAGES.detail.previousAmount}: `}
        <span className="font-medium">{money(adjustment.previousAmount)}</span>
      </p>
      <FormField
        id="manual-amount"
        label={t.amount}
        hint={t.amountHint(adjustment.currency)}
        error={errors.amount?.message}
      >
        {(control) => (
          <Input inputMode="decimal" autoComplete="off" {...control} {...form.register("amount")} />
        )}
      </FormField>
      {isDecrease ? <Alert variant="warning">{t.decreaseWarning}</Alert> : null}
      {isSame ? <Alert variant="info">{t.sameWarning}</Alert> : null}
      <FormField
        id="manual-note"
        label={t.note}
        hint={`${t.noteHint} ${t.noteCount((noteText ?? "").length, 140)}`}
        error={errors.note?.message}
      >
        {(control) => <Textarea rows={3} maxLength={140} {...control} {...form.register("note")} />}
      </FormField>
      {isDecrease ? (
        <div className="space-y-1.5">
          <Checkbox label={t.acknowledge} {...form.register("acknowledge")} />
          {errors.acknowledge?.message ? (
            <p className="text-xs text-err" role="alert">
              {errors.acknowledge.message}
            </p>
          ) : null}
        </div>
      ) : null}
      {error ? <Alert variant="error">{error}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={isSubmitting} onClick={onClose}>
          {MESSAGES.actions.cancel}
        </Button>
        <Button type="submit" variant={isDecrease ? "danger" : "default"} disabled={isSubmitting}>
          {isSubmitting ? MESSAGES.actions.working : t.submit}
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Omitir
// ---------------------------------------------------------------------------------------------------------------

function SkipForm({ adjustment, onClose, onFailure, onDone }: FormProps) {
  const t = MESSAGES.skipDialog;
  const [error, setError] = useState<string | null>(null);
  const form = useForm<SkipFormValues>({
    resolver: zodResolver(SkipFormSchema),
    defaultValues: { reason: "agreed_no_adjustment", note: "" },
  });
  const { errors, isSubmitting } = form.formState;

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit(async (values) => {
        setError(null);
        const result = await skipAdjustmentAction(adjustment.id, skipPayload(values));
        if (result.ok) onDone(t.done, result.data);
        else if (isFieldProblem(result))
          setError(failureText(result.kind, result.code, result.message));
        else onFailure(result);
      })}
    >
      <p className="text-sm text-muted-foreground">{t.intro}</p>
      <FormField id="skip-reason" label={t.reason} error={errors.reason?.message}>
        {(control) => (
          <Select {...control} {...form.register("reason")}>
            {SKIP_REASONS.map((reason) => (
              <option key={reason} value={reason}>
                {SKIP_REASON_LABELS[reason]}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <FormField
        id="skip-note"
        label={t.note}
        hint={MESSAGES.manualDialog.noteHint}
        error={errors.note?.message}
      >
        {(control) => <Textarea rows={2} maxLength={140} {...control} {...form.register("note")} />}
      </FormField>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={isSubmitting} onClick={onClose}>
          {MESSAGES.actions.cancel}
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? MESSAGES.actions.working : t.submit}
        </Button>
      </div>
    </form>
  );
}
