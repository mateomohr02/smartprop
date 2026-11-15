"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  ACTIVITY_BODY_MAX,
  CreateLeadActivitySchema,
  MANUAL_ACTIVITY_TYPES,
  type CreateLeadActivity,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Select, Textarea } from "@/components/ui/select";
import { addLeadActivityAction } from "../actions/lead.actions";
import { applyFieldErrors } from "../lib/form-errors";
import { ACTIVITY_TYPE_OPTIONS, MESSAGES, failureText } from "../messages";

type Feedback = { tone: "success" | "error"; text: string } | null;

/** Nota o llamada del lead (`POST /leads/:id/activities`). El texto puede tener datos personales: solo viaja al panel. */
export function ActivityForm({ leadId }: { leadId: string }) {
  const t = MESSAGES.detail;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<CreateLeadActivity>({
    resolver: zodResolver(CreateLeadActivitySchema),
    defaultValues: { type: "note", body: "" },
  });

  const onSubmit = handleSubmit((values) => {
    startTransition(async () => {
      setFeedback(null);
      const result = await addLeadActivityAction(leadId, values);
      if (result.ok) {
        reset({ type: values.type, body: "" });
        setFeedback({ tone: "success", text: MESSAGES.done.noteSaved });
        router.refresh();
        return;
      }
      if (result.kind === "validation") {
        const general = applyFieldErrors(result.fieldErrors, setError, ["type", "body"]);
        if (general.length > 0 || result.fieldErrors.length === 0) {
          setFeedback({ tone: "error", text: general[0] ?? result.message });
        }
        return;
      }
      setFeedback({ tone: "error", text: failureText(result.kind, result.code, result.message) });
    });
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-3" aria-label={t.noteTitle}>
      <FormField id="activity-type" label={t.noteType} error={errors.type?.message}>
        {(control) => (
          <Select {...control} className="max-w-44" {...register("type")}>
            {MANUAL_ACTIVITY_TYPES.map((type) => (
              <option key={type} value={type}>
                {ACTIVITY_TYPE_OPTIONS[type]}
              </option>
            ))}
          </Select>
        )}
      </FormField>
      <FormField id="activity-body" label={t.noteBody} error={errors.body?.message}>
        {(control) => (
          <Textarea {...control} rows={3} maxLength={ACTIVITY_BODY_MAX} {...register("body")} />
        )}
      </FormField>
      <Button type="submit" size="sm" disabled={isPending}>
        {isPending ? t.saving : t.saveNote}
      </Button>
      {feedback ? <Alert variant={feedback.tone}>{feedback.text}</Alert> : null}
    </form>
  );
}
