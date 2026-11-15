"use client";

import { RetryOutboxJobSchema } from "@smartprop/shared";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { retryOutboxJobAction } from "../actions/review.actions";
import { MESSAGES } from "../messages";
import { NoteDialog } from "./note-dialog";

const t = MESSAGES.review.outbox;

/** Reintenta un envio fallido (solo un job `failed`; nota obligatoria y auditada). Sin contenido del envio. */
export function RetryJobButton({ jobId, label }: { jobId: string; label: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-label={`${t.retry}: ${label}`}
        onClick={() => {
          setDone(false);
          setOpen(true);
        }}
      >
        {t.retry}
      </Button>
      {done ? (
        <Alert variant="success" className="mt-2">
          {t.retried}
        </Alert>
      ) : null}
      <NoteDialog
        open={open}
        title={t.retryTitle}
        description={`${t.retryText} (${label})`}
        submitLabel={t.retryConfirm}
        schema={RetryOutboxJobSchema}
        run={(payload) => retryOutboxJobAction(jobId, payload)}
        onClose={() => setOpen(false)}
        onDone={() => {
          setOpen(false);
          setDone(true);
          router.refresh();
        }}
      />
    </>
  );
}
