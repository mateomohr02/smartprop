"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { UpdateLeadSchema, type UpdateLead, type UserRef } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { updateLeadAction } from "../actions/lead.actions";
import { MESSAGES, failureText } from "../messages";

export interface LeadAssigneeControlProps {
  leadId: string;
  assigned: UserRef | null;
  /** Opciones: usuarios activos para owner y admin; para un agente, solo el y quien ya esta asignado. */
  options: readonly UserRef[];
}

const AssigneeFieldsSchema = z.object({ assignedUserId: z.string() });
type AssigneeFormValues = z.input<typeof AssigneeFieldsSchema>;

/** El select vacio ("Sin asignar") es `null` para la API; el resto lo valida `UpdateLeadSchema` de shared. */
const AssigneeFormSchema = AssigneeFieldsSchema.transform((value): unknown => ({
  assignedUserId: value.assignedUserId === "" ? null : value.assignedUserId,
})).pipe(UpdateLeadSchema);

type Feedback = { tone: "success" | "error"; text: string } | null;

/** Reasignacion (D6: todos los usuarios de la inmobiliaria pueden reasignar). La API valida que el usuario sea del tenant y este activo. */
export function LeadAssigneeControl({ leadId, assigned, options }: LeadAssigneeControlProps) {
  const t = MESSAGES.detail;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<Feedback>(null);
  const { register, handleSubmit } = useForm<AssigneeFormValues, unknown, UpdateLead>({
    resolver: zodResolver(AssigneeFormSchema),
    defaultValues: { assignedUserId: assigned?.id ?? "" },
  });

  const choices = [...options];
  if (assigned && !choices.some((user) => user.id === assigned.id)) choices.unshift(assigned);

  const onSubmit = handleSubmit((values) => {
    startTransition(async () => {
      setFeedback(null);
      const result = await updateLeadAction(leadId, values);
      if (result.ok) {
        setFeedback({ tone: "success", text: MESSAGES.done.reassigned });
        router.refresh();
        return;
      }
      setFeedback({ tone: "error", text: failureText(result.kind, result.code, result.message) });
    });
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-2">
      <label htmlFor="lead-assignee" className="block text-sm font-medium">
        {t.assignedTo}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          id="lead-assignee"
          className="max-w-64"
          disabled={isPending}
          {...register("assignedUserId")}
        >
          <option value="">{t.assignedUnassigned}</option>
          {choices.map((user) => (
            <option key={user.id} value={user.id}>
              {user.name}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="outline" size="sm" disabled={isPending}>
          {isPending ? t.saving : t.saveAssignee}
        </Button>
      </div>
      {feedback ? <Alert variant={feedback.tone}>{feedback.text}</Alert> : null}
    </form>
  );
}
