"use client";

import {
  ONBOARDING_CHECKLIST_GROUPS,
  UpdateChecklistItemSchema,
  type ChecklistItemDto,
  type OnboardingChecklistDto,
  type UpdateChecklistItem,
} from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { updateChecklistItemAction } from "../actions/tenant.actions";
import { formatDateTime } from "../lib/datetime";
import {
  CHECKLIST_GROUP_LABELS,
  CHECKLIST_STATUS_LABELS,
  MESSAGES,
  failureText,
} from "../messages";
import { NoteDialog } from "./note-dialog";

const NotApplicableSchema = z
  .object({ note: z.string() })
  .transform((values): z.input<typeof UpdateChecklistItemSchema> => ({
    status: "not_applicable",
    note: values.note,
  }))
  .pipe(UpdateChecklistItemSchema);

export interface OnboardingChecklistProps {
  tenantId: string;
  checklist: OnboardingChecklistDto;
  timeZone: string;
}

/**
 * Checklist guiada de DNS, email y Search Console (RT-18, L09): en el MVP-A no hay automatizacion, el superadmin marca
 * cada item a mano. «No aplica» exige una nota; «Deshacer» vuelve el item a pendiente. Cada cambio queda auditado.
 */
export function OnboardingChecklist({ tenantId, checklist, timeZone }: OnboardingChecklistProps) {
  const t = MESSAGES.onboarding;
  const router = useRouter();
  const current = checklist;
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [naItem, setNaItem] = useState<ChecklistItemDto | null>(null);

  function apply(item: ChecklistItemDto, body: UpdateChecklistItem) {
    setMessage(null);
    startTransition(async () => {
      const result = await updateChecklistItemAction(tenantId, item.item, body);
      if (result.ok) {
        setMessage({ kind: "success", text: t.saved });
        router.refresh();
        return;
      }
      setMessage({ kind: "error", text: failureText(result.kind, result.code, result.message) });
    });
  }

  return (
    <section
      aria-labelledby="checklist-title"
      className="space-y-4 rounded-md border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="checklist-title" className="text-base font-semibold">
          {t.checklistTitle}
        </h2>
        <Badge tone={current.complete ? "ok" : "neutral"}>
          {t.progress(current.done, current.total)}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">{t.checklistIntro}</p>
      <div aria-live="polite">
        {message ? <Alert variant={message.kind}>{message.text}</Alert> : null}
      </div>

      {ONBOARDING_CHECKLIST_GROUPS.map((group) => {
        const items = current.items.filter((item) => item.group === group);
        if (items.length === 0) return null;
        const headingId = `checklist-${group}`;
        return (
          <div key={group} className="space-y-2">
            <h3 id={headingId} className="text-sm font-semibold">
              {CHECKLIST_GROUP_LABELS[group]}
            </h3>
            <ul
              aria-labelledby={headingId}
              className="divide-y divide-border rounded-md border border-border bg-surface"
            >
              {items.map((item) => (
                <li
                  key={item.item}
                  className="flex flex-wrap items-start justify-between gap-3 px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">{item.label}</p>
                    <p className="text-xs text-muted-foreground">
                      <Badge
                        tone={
                          item.status === "done"
                            ? "ok"
                            : item.status === "not_applicable"
                              ? "muted"
                              : "warn"
                        }
                      >
                        {CHECKLIST_STATUS_LABELS[item.status]}
                      </Badge>
                      {item.completedAt ? (
                        <> {t.doneAt(formatDateTime(item.completedAt, timeZone))}</>
                      ) : null}
                    </p>
                    {item.note ? <p className="mt-1 text-xs">{item.note}</p> : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {item.status === "pending" ? (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          disabled={isPending}
                          aria-label={`${t.markDone}: ${item.label}`}
                          onClick={() => apply(item, { status: "done", note: null })}
                        >
                          {t.markDone}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={isPending}
                          aria-label={`${t.markNotApplicable}: ${item.label}`}
                          onClick={() => setNaItem(item)}
                        >
                          {t.markNotApplicable}
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isPending}
                        aria-label={`${t.undo}: ${item.label}`}
                        onClick={() => apply(item, { status: "pending", note: null })}
                      >
                        {t.undo}
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}

      <NoteDialog
        open={naItem !== null}
        title={t.notApplicableTitle}
        description={naItem?.label}
        noteLabel={t.noteLabel}
        hint={t.notApplicableHint}
        submitLabel={t.confirmNotApplicable}
        schema={NotApplicableSchema}
        run={async (payload) => {
          if (naItem === null) throw new Error("Sin item");
          const result = await updateChecklistItemAction(tenantId, naItem.item, payload);
          return result;
        }}
        onDone={() => {
          setNaItem(null);
          setMessage({ kind: "success", text: t.saved });
          router.refresh();
        }}
        onClose={() => setNaItem(null)}
      />
    </section>
  );
}
