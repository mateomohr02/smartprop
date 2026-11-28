"use client";

import { ALERT_SEVERITY_LABELS, type AlertDto } from "@smartprop/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatInstantDay } from "@/modules/management/shared/lib/dates";
import { failureText } from "@/modules/management/shared/messages";
import { dismissAlertAction } from "../actions/alerts.actions";
import { describeAlert } from "../lib/describe";
import { MESSAGES, SEVERITY_TONES } from "../messages";

export interface AlertListProps {
  items: readonly AlertDto[];
  timeZone: string;
}

/**
 * Bandeja de alertas (G12): cada alerta dice que pasa, con que numeros y a donde ir a resolverlo; las abiertas se pueden
 * descartar (vuelven solas si la gravedad sube). Ocultar el boton no es un control: la API decide el rol.
 */
export function AlertList({ items, timeZone }: AlertListProps) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  async function dismiss(alert: AlertDto) {
    setBusyId(alert.id);
    setNotice(null);
    const result = await dismissAlertAction(alert.id);
    setBusyId(null);
    if (result.ok) {
      setNotice({ tone: "success", text: MESSAGES.dismiss.done });
    } else {
      setNotice({
        tone: "error",
        text:
          result.code === "INVALID_TRANSITION"
            ? MESSAGES.dismiss.resolved
            : failureText(result.kind, result.code, result.message),
      });
    }
    router.refresh();
  }

  return (
    <div className="space-y-3">
      {notice ? <Alert variant={notice.tone}>{notice.text}</Alert> : null}
      <ul className="space-y-3">
        {items.map((alert) => {
          const view = describeAlert(alert);
          return (
            <li key={alert.id} className="card space-y-2 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={SEVERITY_TONES[alert.severity]}>
                  {ALERT_SEVERITY_LABELS[alert.severity]}
                </Badge>
                <h3 className="text-base font-semibold break-words">{view.title}</h3>
              </div>
              <p className="text-sm break-words">{view.detail}</p>
              <p className="text-xs text-muted-foreground">
                {`${MESSAGES.age.created} ${formatInstantDay(alert.createdAt, timeZone)}`}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {view.links.map((link) => (
                    <Link
                      key={link.href}
                      href={link.href}
                      className="inline-flex min-h-11 items-center text-primary underline underline-offset-2"
                    >
                      {link.label}
                    </Link>
                  ))}
                </p>
                {alert.status === "open" ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busyId !== null}
                    aria-label={MESSAGES.dismiss.label(view.title)}
                    onClick={() => void dismiss(alert)}
                  >
                    {busyId === alert.id ? MESSAGES.dismiss.working : MESSAGES.dismiss.button}
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
