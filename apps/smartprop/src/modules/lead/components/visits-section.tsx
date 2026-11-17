"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import type { UserRef, VisitDto } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { createVisitAction, updateVisitAction } from "../actions/lead.actions";
import { formatDateTime, localToIso } from "../lib/datetime";
import { applyFieldErrors } from "../lib/form-errors";
import { MESSAGES, VISIT_STATUS_LABELS, failureText } from "../messages";
import { VisitFormSchema, type VisitFormValues } from "../schemas/visit-form.schema";

export interface VisitsSectionProps {
  leadId: string;
  visits: readonly VisitDto[];
  /** Compañeros para elegir quien acompana (si va vacio, la API decide: por defecto el asignado). */
  agents: readonly UserRef[];
  timeZone: string;
}

type Feedback = { tone: "success" | "error"; text: string } | null;
const TONES = { scheduled: "neutral", completed: "ok", canceled: "muted" } as const;

/**
 * Visitas del lead (P5): alta, completar y cancelar. La visita NO cambia sola el estado del lead (decision de
 * contrato de M5): el aviso lo recuerda y el estado se mueve con el selector de estado.
 */
export function VisitsSection({ leadId, visits, agents, timeZone }: VisitsSectionProps) {
  const t = MESSAGES.detail;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [cancelId, setCancelId] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<VisitFormValues>({
    resolver: zodResolver(VisitFormSchema),
    defaultValues: { when: "", agentId: "" },
  });

  function closeForm() {
    setFormOpen(false);
    reset({ when: "", agentId: "" });
  }

  const onSchedule = handleSubmit((values) => {
    const scheduledAt = localToIso(values.when, timeZone);
    if (scheduledAt === null) {
      setError("when", { type: "validate", message: "La fecha de la visita no es válida" });
      return;
    }
    startTransition(async () => {
      setFeedback(null);
      const result = await createVisitAction({
        leadId,
        scheduledAt,
        ...(values.agentId ? { agentId: values.agentId } : {}),
      });
      if (result.ok) {
        closeForm();
        setFeedback({ tone: "success", text: MESSAGES.done.visitScheduled });
        router.refresh();
        return;
      }
      if (result.kind === "validation") {
        const general = applyFieldErrors(
          result.fieldErrors,
          setError,
          ["when", "agentId"],
          (field) => (field === "scheduledAt" ? "when" : field),
        );
        if (general.length > 0 || result.fieldErrors.length === 0) {
          setFeedback({ tone: "error", text: general[0] ?? result.message });
        }
        return;
      }
      closeForm();
      setFeedback({ tone: "error", text: failureText(result.kind, result.code, result.message) });
    });
  });

  function change(visitId: string, status: "completed" | "canceled") {
    startTransition(async () => {
      setFeedback(null);
      const result = await updateVisitAction(visitId, { status });
      setCancelId(null);
      if (result.ok) {
        setFeedback({
          tone: "success",
          text: status === "completed" ? MESSAGES.done.visitCompleted : MESSAGES.done.visitCanceled,
        });
        router.refresh();
        return;
      }
      setFeedback({ tone: "error", text: failureText(result.kind, result.code, result.message) });
      // 409: la visita ya cambio de estado; mostramos el real.
      if (result.kind === "conflict") router.refresh();
    });
  }

  return (
    <section aria-labelledby="lead-visits" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="lead-visits" className="font-semibold">
          {t.visitsTitle}
        </h2>
        <Button type="button" size="sm" variant="outline" onClick={() => setFormOpen(true)}>
          {t.scheduleVisit}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t.visitHint}</p>
      {feedback ? <Alert variant={feedback.tone}>{feedback.text}</Alert> : null}

      {visits.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.noVisits}</p>
      ) : (
        <ul className="space-y-2">
          {visits.map((visit) => (
            <li key={visit.id} className="rounded-md border border-border bg-surface p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <time dateTime={visit.scheduledAt} className="font-medium">
                  {formatDateTime(visit.scheduledAt, timeZone)}
                </time>
                <Badge tone={TONES[visit.status]}>{VISIT_STATUS_LABELS[visit.status]}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {[visit.listing?.title, visit.agent ? `Acompaña: ${visit.agent.name}` : null]
                  .filter((part): part is string => Boolean(part))
                  .join(" · ")}
              </p>
              {visit.status === "scheduled" ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isPending}
                    onClick={() => change(visit.id, "completed")}
                  >
                    {t.visitComplete}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={isPending}
                    onClick={() => setCancelId(visit.id)}
                  >
                    {t.visitCancel}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <Modal open={formOpen} title={t.scheduleVisit} onClose={closeForm} busy={isPending}>
        <form onSubmit={onSchedule} noValidate className="space-y-3" aria-busy={isPending}>
          <FormField
            id="visit-when"
            label={t.visitWhen}
            hint={t.visitWhenHint(timeZone)}
            error={errors.when?.message}
          >
            {(control) => <Input {...control} type="datetime-local" {...register("when")} />}
          </FormField>
          {agents.length > 0 ? (
            <FormField id="visit-agent" label={t.visitAgent} error={errors.agentId?.message}>
              {(control) => (
                <Select {...control} {...register("agentId")}>
                  <option value="">{t.visitAgentDefault}</option>
                  {agents.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {agent.name}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={closeForm} disabled={isPending}>
              {t.cancel}
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? t.saving : t.visitSave}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={cancelId !== null}
        title="¿Cancelar esta visita?"
        confirmLabel="Sí, cancelar visita"
        cancelLabel="Volver"
        danger
        pending={isPending}
        onCancel={() => setCancelId(null)}
        onConfirm={() => cancelId && change(cancelId, "canceled")}
      >
        La visita queda cancelada y no se puede reprogramar. El estado del lead no cambia.
      </ConfirmDialog>
    </section>
  );
}
