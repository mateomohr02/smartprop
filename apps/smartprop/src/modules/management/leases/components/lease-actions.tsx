"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  LocalDaySchema,
  TERMINATION_REASONS,
  type LeaseContractDetailDto,
  type TerminationReason,
  type UserRole,
} from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Checkbox, Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  activateLeaseAction,
  deleteLeaseAction,
  terminateLeaseAction,
} from "../actions/lease.actions";
import { LEASES_PATH, leaseEditPath } from "../lib/paths";
import { MESSAGES, TERMINATION_LABELS, failureText } from "../messages";
import type { CashAccountOption } from "../types/cash-account";
import { CashAccountField, usableCashAccounts } from "./cash-account-field";

const d = MESSAGES.detail;

export interface LeaseActionsProps {
  lease: LeaseContractDetailDto;
  role: UserRole;
  cashAccounts: readonly CashAccountOption[] | null;
  today: string;
}

type Dialog = "activate" | "terminate" | "delete" | null;

/**
 * Acciones de la ficha (G5). El agente arma borradores y nada mas: activar, rescindir, el deposito y borrar son de dueño y admin.
 * Ocultar un boton no es un control: la API responde 403 igual y el mensaje se muestra si llegara a pasar.
 */
export function LeaseActions({ lease, role, cashAccounts, today }: LeaseActionsProps) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const canManage = role !== "agent";
  const isDraft = lease.status === "draft";

  async function remove() {
    setDeleting(true);
    const result = await deleteLeaseAction(lease.id);
    setDeleting(false);
    setDialog(null);
    if (result.ok) {
      router.push(LEASES_PATH);
      router.refresh();
    } else {
      setNotice({ tone: "error", text: failureText(result.kind, result.code, result.message) });
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {isDraft ? (
          <Link
            href={leaseEditPath(lease.id)}
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            {d.editDraft}
          </Link>
        ) : null}
        {canManage && isDraft ? (
          <Button type="button" onClick={() => setDialog("activate")}>
            {d.activate}
          </Button>
        ) : null}
        {canManage && lease.status === "active" ? (
          <Button type="button" variant="danger" onClick={() => setDialog("terminate")}>
            {d.terminate}
          </Button>
        ) : null}
        {canManage && isDraft ? (
          <Button type="button" variant="ghost" onClick={() => setDialog("delete")}>
            {d.deleteDraft}
          </Button>
        ) : null}
      </div>

      {!canManage && (isDraft || lease.status === "active") ? (
        <p className="text-sm text-muted-foreground">{d.agentNote}</p>
      ) : null}
      {notice ? <Alert variant={notice.tone}>{notice.text}</Alert> : null}

      <Modal
        open={dialog === "activate"}
        title={MESSAGES.activate.title}
        onClose={() => setDialog(null)}
      >
        <ActivateForm
          lease={lease}
          cashAccounts={cashAccounts}
          today={today}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setNotice({ tone: "success", text: d.actionDone.activated });
            router.refresh();
          }}
        />
      </Modal>
      <Modal
        open={dialog === "terminate"}
        title={MESSAGES.terminate.title}
        onClose={() => setDialog(null)}
      >
        <TerminateForm
          lease={lease}
          today={today}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            setNotice({ tone: "success", text: d.actionDone.terminated });
            router.refresh();
          }}
        />
      </Modal>
      <ConfirmDialog
        open={dialog === "delete"}
        title={d.deleteTitle}
        confirmLabel={d.deleteConfirm}
        danger
        pending={deleting}
        onConfirm={() => void remove()}
        onCancel={() => setDialog(null)}
      >
        {d.deleteText}
      </ConfirmDialog>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Activar
// ---------------------------------------------------------------------------------------------------------------

const ActivateFormSchema = z
  .object({
    firstPeriod: z.string().regex(/^(\d{4}-(0[1-9]|1[0-2]))?$/, "El mes no es válido"),
    depositReceived: z.boolean(),
    cashAccountId: z.string(),
    receivedOn: z.string(),
  })
  .superRefine((v, ctx) => {
    if (!v.depositReceived) return;
    if (!z.uuid().safeParse(v.cashAccountId).success) {
      ctx.addIssue({
        code: "custom",
        path: ["cashAccountId"],
        message: "Elegí la caja donde se recibió",
      });
    }
    if (!LocalDaySchema.safeParse(v.receivedOn).success) {
      ctx.addIssue({ code: "custom", path: ["receivedOn"], message: "La fecha no es válida" });
    }
  });
type ActivateValues = z.infer<typeof ActivateFormSchema>;

interface FormProps {
  lease: LeaseContractDetailDto;
  today: string;
  onClose: () => void;
  onDone: () => void;
}

function ActivateForm({
  lease,
  cashAccounts,
  today,
  onClose,
  onDone,
}: FormProps & { cashAccounts: readonly CashAccountOption[] | null }) {
  const t = MESSAGES.activate;
  const [error, setError] = useState<string | null>(null);
  const form = useForm<ActivateValues>({
    resolver: zodResolver(ActivateFormSchema),
    defaultValues: {
      firstPeriod: "",
      depositReceived: false,
      cashAccountId: "",
      receivedOn: today,
    },
  });
  const { errors, isSubmitting } = form.formState;
  const hasDeposit = lease.depositAmount > 0 && lease.depositStatus === "pending";
  const depositReceived = useWatch({ control: form.control, name: "depositReceived" });

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit(async (values) => {
        setError(null);
        const body = {
          ...(values.firstPeriod ? { firstInstallmentPeriod: `${values.firstPeriod}-01` } : {}),
          ...(hasDeposit && values.depositReceived
            ? { deposit: { cashAccountId: values.cashAccountId, receivedOn: values.receivedOn } }
            : {}),
        };
        const result = await activateLeaseAction(lease.id, body);
        if (result.ok) onDone();
        else setError(failureText(result.kind, result.code, result.message));
      })}
    >
      <p className="text-sm text-muted-foreground">{t.intro}</p>
      <FormField
        id="activate-first-period"
        label={t.firstPeriod}
        hint={t.firstPeriodHint}
        error={errors.firstPeriod?.message}
      >
        {(control) => <Input type="month" {...control} {...form.register("firstPeriod")} />}
      </FormField>
      {hasDeposit ? (
        <div className="space-y-3">
          <Checkbox label={t.depositReceived} {...form.register("depositReceived")} />
          {depositReceived ? (
            <>
              <CashAccountField
                id="activate-account"
                accounts={cashAccounts}
                currency={lease.currency}
                label={t.depositAccount}
                registration={form.register("cashAccountId")}
                error={errors.cashAccountId?.message}
              />
              <FormField
                id="activate-date"
                label={t.depositDate}
                error={errors.receivedOn?.message}
              >
                {(control) => <Input type="date" {...control} {...form.register("receivedOn")} />}
              </FormField>
            </>
          ) : null}
        </div>
      ) : null}
      {error ? <Alert variant="error">{error}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={isSubmitting} onClick={onClose}>
          {t.cancel}
        </Button>
        <Button
          type="submit"
          disabled={
            isSubmitting ||
            (hasDeposit &&
              depositReceived &&
              usableCashAccounts(cashAccounts, lease.currency).length === 0)
          }
        >
          {isSubmitting ? t.working : t.submit}
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Rescindir
// ---------------------------------------------------------------------------------------------------------------

const TerminateFormSchema = z.object({
  terminatedOn: LocalDaySchema,
  reason: z.enum(TERMINATION_REASONS, "Elegí el motivo"),
});
type TerminateValues = z.infer<typeof TerminateFormSchema>;

function TerminateForm({ lease, today, onClose, onDone }: FormProps) {
  const t = MESSAGES.terminate;
  const [error, setError] = useState<string | null>(null);
  const form = useForm<TerminateValues>({
    resolver: zodResolver(TerminateFormSchema),
    defaultValues: { terminatedOn: today, reason: "mutual_agreement" as TerminationReason },
  });
  const { errors, isSubmitting } = form.formState;
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={form.handleSubmit(async (values) => {
        setError(null);
        const result = await terminateLeaseAction(lease.id, values);
        if (result.ok) onDone();
        else setError(failureText(result.kind, result.code, result.message));
      })}
    >
      <Alert variant="warning">{t.intro}</Alert>
      <FormField id="terminate-date" label={t.date} error={errors.terminatedOn?.message}>
        {(control) => <Input type="date" {...control} {...form.register("terminatedOn")} />}
      </FormField>
      <FormField id="terminate-reason" label={t.reason} error={errors.reason?.message}>
        {(control) => (
          <Select {...control} {...form.register("reason")}>
            {TERMINATION_REASONS.map((reason) => (
              <option key={reason} value={reason}>
                {TERMINATION_LABELS[reason]}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={isSubmitting} onClick={onClose}>
          {t.cancel}
        </Button>
        <Button type="submit" variant="danger" disabled={isSubmitting}>
          {isSubmitting ? t.working : t.submit}
        </Button>
      </div>
    </form>
  );
}
