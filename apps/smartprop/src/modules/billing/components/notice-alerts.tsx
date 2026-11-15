import Link from "next/link";
import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { ROUTES } from "@/config/routes";
import type { NoticeView } from "../lib/notices";
import { BANNER } from "../messages";

export interface NoticeAlertsProps {
  notices: readonly NoticeView[];
  /** Enlace al final del aviso: "Ver mi suscripcion" (dueño y admin) o nada. */
  link?: boolean;
  /** Texto extra para quien no cobra (agente). */
  extra?: ReactNode;
  className?: string;
}

/** Avisos de pago vencido, bloqueo, suspension o baja (textos de `modules/billing/messages`). */
export function NoticeAlerts({ notices, link = false, extra, className }: NoticeAlertsProps) {
  return (
    <>
      {notices.map((notice) => (
        <Alert key={notice.text} variant={notice.severity} className={className}>
          {notice.text}{" "}
          {link ? (
            <Link
              href={ROUTES.panelSubscription}
              className="font-medium underline underline-offset-2"
            >
              {BANNER.seeSubscription}
            </Link>
          ) : null}
          {extra}
        </Alert>
      ))}
    </>
  );
}
