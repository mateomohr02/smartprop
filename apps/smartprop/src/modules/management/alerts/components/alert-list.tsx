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
      <ul className="space-y-2 md:card md:space-y-0 md:divide-y md:divide-border md:overflow-hidden">
        {items.map((alert) => {
          const view = describeAlert(alert);
          return (
            <li
              key={alert.id}
              className="card grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2.5 md:grid-cols-[5.75rem_minmax(0,1fr)_auto] md:items-start md:gap-y-0 md:rounded-none md:bg-transparent md:shadow-none"
            >
              <div className="col-start-1 row-start-1 md:pt-0.5">
                <Badge tone={SEVERITY_TONES[alert.severity]}>
                  {ALERT_SEVERITY_LABELS[alert.severity]}
                </Badge>
              </div>
              <div className="col-span-3 row-start-2 text-sm break-words md:col-span-1 md:col-start-2 md:row-start-1">
                <h3 className="inline font-semibold">{view.title}</h3>
                <span className="text-muted-foreground">{" · "}</span>
                <span>{view.detail}</span>
              </div>
              <div className="col-span-3 row-start-3 flex flex-wrap items-center gap-x-4 text-sm md:col-span-1 md:col-start-2 md:row-start-2">
                {view.links.map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    className="inline-flex min-h-11 items-center text-primary underline underline-offset-2 md:min-h-7"
                  >
                    {link.label}
                  </Link>
                ))}
              </div>
              <span className="col-start-2 row-start-1 justify-self-end text-xs text-muted-foreground tabular-nums md:col-start-2 md:row-start-2 md:self-center">
                {`${MESSAGES.age.created} ${formatInstantDay(alert.createdAt, timeZone)}`}
              </span>
              {alert.status === "open" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="col-start-3 row-start-1 md:row-span-2"
                  disabled={busyId !== null}
                  aria-label={MESSAGES.dismiss.label(view.title)}
                  onClick={() => void dismiss(alert)}
                >
                  {busyId === alert.id ? MESSAGES.dismiss.working : MESSAGES.dismiss.button}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
