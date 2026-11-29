"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  LEAD_LOST_REASONS,
  TransitionLeadSchema,
  canTransitionLead,
  leadTransitionTargets,
  type LeadLostReason,
  type LeadStatus,
  type LeadTransitionTarget,
  type TransitionLead,
  type UserRole,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { transitionLeadAction } from "../actions/lead.actions";
import {
  LOST_REASON_LABELS,
  MESSAGES,
  STATUS_LABELS,
  TRANSITION_LABELS,
  failureText,
} from "../messages";

export interface LeadStatusControlProps {
  leadId: string;
  status: LeadStatus;
  /** Solo decide que opciones se ofrecen; la API vuelve a validar el rol y la arista en cada llamada. */
  role: UserRole;
}

interface StatusFormValues {
  to: LeadTransitionTarget;
  lostReason?: LeadLostReason | undefined;
}

type Feedback = { tone: "success" | "error"; text: string } | null;

/**
 * Cambio de estado del lead (L04). El aviso del resultado vive ACA, fuera del cuerpo que se remonta con cada estado:
 * `router.refresh()` trae el estado nuevo y, si el aviso fuera del cuerpo, desapareceria con el remontaje (el usuario
 * no llegaria a leer que otro usuario movio el lead).
 */
export function LeadStatusControl(props: LeadStatusControlProps) {
  const [feedback, setFeedback] = useState<Feedback>(null);
  return (
    // La `key` rearma el selector con el primer destino valido del estado nuevo; el aviso queda en este componente.
    <LeadStatusControlBody
      key={props.status}
      {...props}
      feedback={feedback}
      onFeedback={setFeedback}
    />
  );
}

interface BodyProps extends LeadStatusControlProps {
  feedback: Feedback;
  onFeedback(feedback: Feedback): void;
}

/**
 * Cuerpo del control (L04). Las opciones salen de `leadTransitionTargets` y `canTransitionLead` de
 * `packages/shared` (una sola fuente con la API). "Perdido" pide el motivo (obligatorio, D6) en un dialogo.
 * Un 409 `INVALID_TRANSITION` (otro usuario movio el lead) recarga la pantalla con el estado real.
 */
function LeadStatusControlBody({ leadId, status, role, feedback, onFeedback }: BodyProps) {
  const t = MESSAGES.detail;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [lostOpen, setLostOpen] = useState(false);

  const targets = leadTransitionTargets(status).filter((to) => canTransitionLead(status, to, role));
  const selectable = targets.filter((to) => to !== "lost");
  const mayLose = targets.includes("lost");

  const stepForm = useForm<StatusFormValues, unknown, TransitionLead>({
    resolver: zodResolver(TransitionLeadSchema),
    defaultValues: { to: selectable[0] ?? "contacted" },
  });
  const lostForm = useForm<StatusFormValues, unknown, TransitionLead>({
    resolver: zodResolver(TransitionLeadSchema),
    defaultValues: { to: "lost" },
  });
  const lostReason = useWatch({ control: lostForm.control, name: "lostReason" });

  function send(input: TransitionLead, done: () => void) {
    startTransition(async () => {
      onFeedback(null);
      const result = await transitionLeadAction(leadId, input);
      if (result.ok) {
        done();
        onFeedback({
          tone: "success",
          text: MESSAGES.done.transitioned(STATUS_LABELS[result.data.status]),
        });
        router.refresh();
        return;
      }
      done();
      onFeedback({ tone: "error", text: failureText(result.kind, result.code, result.message) });
      if (result.kind === "conflict" || result.kind === "not_found") router.refresh();
    });
  }

  const closeLost = () => {
    setLostOpen(false);
    lostForm.reset({ to: "lost" });
  };

  const onApply = stepForm.handleSubmit((values) => send(values, () => undefined));
  const onLost = lostForm.handleSubmit((values) => send(values, closeLost));

  if (selectable.length === 0 && !mayLose) {
    return (
      <div className="space-y-2">
        {status === "won" ? <p className="text-sm text-muted-foreground">{t.closedWon}</p> : null}
        {feedback ? <Alert variant={feedback.tone}>{feedback.text}</Alert> : null}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        {selectable.length > 0 ? (
          <form onSubmit={onApply} className="flex flex-wrap items-end gap-2" noValidate>
            <div>
              <label htmlFor="lead-status" className="mb-1 block text-xs font-medium">
                {t.changeStatus}
              </label>
              <Select
                id="lead-status"
                className="min-w-44"
                disabled={isPending}
                {...stepForm.register("to")}
              >
                {selectable.map((to) => (
                  <option key={to} value={to}>
                    {status === "lost"
                      ? `${t.reopen}: ${TRANSITION_LABELS[to]}`
                      : TRANSITION_LABELS[to]}
                  </option>
                ))}
              </Select>
            </div>
            <Button type="submit" disabled={isPending}>
              {isPending ? MESSAGES.detail.saving : t.applyStatus}
            </Button>
          </form>
        ) : null}
        {mayLose ? (
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={() => setLostOpen(true)}
          >
            {t.markLost}
          </Button>
        ) : null}
      </div>
      {feedback ? <Alert variant={feedback.tone}>{feedback.text}</Alert> : null}

      <Modal open={lostOpen} title={MESSAGES.lost.title} onClose={closeLost} busy={isPending}>
        <form onSubmit={onLost} noValidate className="space-y-3">
          <fieldset
            className="space-y-1 border-0 p-0"
            aria-describedby={lostForm.formState.errors.lostReason ? "lost-error" : undefined}
          >
            <legend className="mb-1 text-xs text-muted-foreground">{MESSAGES.lost.legend}</legend>
            {LEAD_LOST_REASONS.map((reason) => (
              <label key={reason} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="lostReason"
                  value={reason}
                  checked={lostReason === reason}
                  onChange={() => lostForm.setValue("lostReason", reason, { shouldValidate: true })}
                  className="size-4 accent-[var(--primary)]"
                />
                {LOST_REASON_LABELS[reason]}
              </label>
            ))}
          </fieldset>
          {lostForm.formState.errors.lostReason ? (
            <p id="lost-error" role="alert" className="text-xs text-err">
              {MESSAGES.lost.required}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={closeLost} disabled={isPending}>
              {MESSAGES.lost.cancel}
            </Button>
            <Button type="submit" variant="danger" disabled={isPending}>
              {MESSAGES.lost.confirm}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
