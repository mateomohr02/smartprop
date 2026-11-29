"use client";

import type { InstallmentDetailDto, UserRole } from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatMoney } from "@/modules/management/shared/lib/money";
import { adjustmentsOfLeasePath } from "@/modules/management/shared/routes";
import { discardInstallmentAction, issueInstallmentAction } from "../actions/installments.actions";
import { MESSAGES, failureText } from "../messages";
import { VoidInstallment } from "./void-installment";

export interface InstallmentActionsProps {
  installment: InstallmentDetailDto;
  role: UserRole;
}

type Dialog = "issue" | "discard" | null;

/** El aviso queda en pantalla (sobrevive al refresh) hasta que la persona lo cierra. */
function DismissButton({ onClick }: { onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="sm" onClick={onClick}>
      {MESSAGES.notice.dismiss}
    </Button>
  );
}

/**
 * Emitir y descartar un borrador (G5 · Cuotas): solo dueño y admin. Ocultar el boton no es un control: la API responde 403
 * igual y el mensaje se muestra si llegara a pasar. Un 409 `ADJUSTMENT_ORDER` (ajuste sin resolver) lleva a G7.
 */
export function InstallmentActions({ installment, role }: InstallmentActionsProps) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "success" | "error";
    text: string;
    code?: string;
  } | null>(null);
  const isDraft = installment.status === "draft";
  const canManage = role !== "agent";
  const hasMissing = installment.lines.some((line) => line.amount === null);
  // O-37: un total menor a 1 (descuentos mayores que los cargos) no se emite; se explica en vez de dejar que la API lo rechace.
  const notPositive = !hasMissing && installment.totalAmount < 1;
  const blocked = hasMissing || notPositive;

  async function run(kind: "issue" | "discard") {
    setPending(true);
    const result =
      kind === "issue"
        ? await issueInstallmentAction(installment.id)
        : await discardInstallmentAction(installment.id);
    setPending(false);
    setDialog(null);
    if (result.ok) {
      setNotice({
        tone: "success",
        text: kind === "issue" ? MESSAGES.issue.done : MESSAGES.discard.done,
      });
      router.refresh();
      return;
    }
    setNotice({
      tone: "error",
      text: failureText(result.kind, result.code, result.message),
      ...(result.code ? { code: result.code } : {}),
    });
    if (result.code === "INVALID_TRANSITION") router.refresh();
  }

  if (!isDraft) {
    // L22-09: solo una cuota emitida y sin cobros se anula desde aca; con cobros, primero se revierten (la API tambien lo exige).
    const canVoid = canManage && installment.status === "issued" && installment.paidAmount === 0;
    if (!canVoid && !notice) return null;
    return (
      <div className="space-y-3">
        {canVoid ? (
          <VoidInstallment
            installmentId={installment.id}
            onVoided={() => setNotice({ tone: "success", text: MESSAGES.voidIssued.done })}
            onConflict={(text) => setNotice({ tone: "error", text })}
          />
        ) : null}
        {notice ? (
          <Alert variant={notice.tone} className="flex items-start justify-between gap-3">
            <p>{notice.text}</p>
            <DismissButton onClick={() => setNotice(null)} />
          </Alert>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {canManage ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            disabled={blocked}
            aria-describedby={blocked ? "emitir-ayuda" : undefined}
            onClick={() => setDialog("issue")}
          >
            {MESSAGES.issue.button}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setDialog("discard")}>
            {MESSAGES.discard.button}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{MESSAGES.detail.agentNote}</p>
      )}
      {canManage && blocked ? (
        <p id="emitir-ayuda" className="text-sm text-muted-foreground">
          {hasMissing ? MESSAGES.issue.hasMissing : MESSAGES.issue.notPositive}
        </p>
      ) : null}
      {notice ? (
        <Alert variant={notice.tone} className="space-y-1">
          <div className="flex items-start justify-between gap-3">
            <p>{notice.text}</p>
            <DismissButton onClick={() => setNotice(null)} />
          </div>
          {notice.code === "ADJUSTMENT_ORDER" ? (
            <p>
              <Link
                href={adjustmentsOfLeasePath(installment.contractId)}
                className="font-medium underline underline-offset-2"
              >
                {MESSAGES.issue.openAdjustment}
              </Link>
            </p>
          ) : null}
        </Alert>
      ) : null}

      <ConfirmDialog
        open={dialog === "issue"}
        title={MESSAGES.issue.title}
        confirmLabel={MESSAGES.issue.confirm}
        pending={pending}
        onConfirm={() => void run("issue")}
        onCancel={() => setDialog(null)}
      >
        {MESSAGES.issue.text(formatMoney(installment.totalAmount, installment.currency))}
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === "discard"}
        title={MESSAGES.discard.title}
        confirmLabel={MESSAGES.discard.confirm}
        danger
        pending={pending}
        onConfirm={() => void run("discard")}
        onCancel={() => setDialog(null)}
      >
        {MESSAGES.discard.text}
      </ConfirmDialog>
    </div>
  );
}
