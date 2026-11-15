"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { retryOnboardingAction } from "../actions/tenant.actions";
import { MESSAGES, failureText } from "../messages";

/** Deja los pasos fallidos listos para reintentar (la API los vuelve a «pendiente»); el script se corre aparte. */
export function RetryOnboardingButton({ tenantId }: { tenantId: string }) {
  const t = MESSAGES.onboarding;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  function retry() {
    setMessage(null);
    startTransition(async () => {
      const result = await retryOnboardingAction(tenantId);
      if (result.ok) {
        setMessage({ kind: "success", text: t.retryDone });
        router.refresh();
        return;
      }
      setMessage({ kind: "error", text: failureText(result.kind, result.code, result.message) });
    });
  }

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" onClick={retry} disabled={isPending}>
        {isPending ? t.retrying : t.retry}
      </Button>
      <p className="text-xs text-muted-foreground">{t.retryHint}</p>
      {message ? <Alert variant={message.kind}>{message.text}</Alert> : null}
    </div>
  );
}
