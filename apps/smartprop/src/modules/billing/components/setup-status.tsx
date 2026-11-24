import type { SetupInfoDto } from "@smartprop/shared";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { COMMERCIAL_PATHS } from "@/modules/commercial/content/site";
import { cn } from "@/lib/utils";
import { isAwaitingCredit, isLinkExpired, usableCheckoutUrl } from "../lib/charges";
import { formatInstant, formatInstantTime, formatPrice } from "../lib/format";
import { MESSAGES } from "../messages";

export interface SetupStatusProps {
  setup: SetupInfoDto;
  timeZone: string;
  /** Reloj de la pantalla (instante UTC): decide si el link sigue vigente. Se inyecta para poder probar el vencimiento. */
  nowIso: string;
}

/**
 * Estado de la configuracion inicial (D43.3, P8): pendiente con su link y vencimiento, "en acreditacion" (el link vencio
 * pero Mercado Pago todavia tiene el pago en proceso, p. ej. Rapipago), pagada o bonificada. El link abre en la misma
 * pestana y solo se muestra si el cobro esta pendiente, vigente y la direccion valida como de Mercado Pago.
 */
export function SetupStatus({ setup, timeZone, nowIso }: SetupStatusProps) {
  const t = MESSAGES.setup;
  const nowMs = new Date(nowIso).getTime();
  const charge = setup.charge;
  const url = charge ? usableCheckoutUrl(charge, nowMs) : null;
  const awaiting = charge ? isAwaitingCredit(charge) : false;
  const expired = charge ? isLinkExpired(charge, nowMs) : false;

  return (
    <section aria-labelledby="configuracion-inicial" className="space-y-3 card p-4 md:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="configuracion-inicial" className="text-lg font-semibold">
          {t.heading}
        </h2>
        {setup.status === "paid" ? <Badge tone="ok">{t.paidBadge}</Badge> : null}
        {setup.status === "waived" ? <Badge tone="ok">{t.waivedBadge}</Badge> : null}
        {setup.status === "pending" && awaiting ? (
          <Badge tone="warn">{t.awaitingBadge}</Badge>
        ) : null}
        {setup.status === "pending" && !awaiting && expired ? (
          <Badge tone="err">{t.expiredBadge}</Badge>
        ) : null}
        {setup.status === "pending" && !awaiting && !expired ? (
          <Badge tone="muted">{t.pendingBadge}</Badge>
        ) : null}
      </div>

      {setup.status === "paid" ? (
        <p className="text-sm">
          {charge?.paidAt ? t.paidText(formatInstant(charge.paidAt, timeZone)) : t.paidTextNoDate}
        </p>
      ) : null}
      {setup.status === "waived" ? <p className="text-sm">{t.waivedText}</p> : null}

      {setup.status === "pending" && charge ? (
        <div className="space-y-3">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">{t.amount}</dt>
              <dd className="font-medium">
                {formatPrice({ amount: charge.amount, currency: charge.currency })}
              </dd>
            </div>
            {charge.expiresAt ? (
              <div>
                <dt className="text-muted-foreground">{t.expires}</dt>
                <dd className="font-medium">{formatInstantTime(charge.expiresAt, timeZone)}</dd>
              </div>
            ) : null}
          </dl>
          {awaiting ? <p className="text-sm">{t.awaitingText}</p> : null}
          {url ? (
            <a href={url} className={cn(buttonVariants())}>
              {t.payButton}
            </a>
          ) : null}
        </div>
      ) : null}

      {setup.status === "required" || (setup.status === "pending" && !awaiting && url === null) ? (
        <p className="text-sm">
          {expired ? t.linkExpired : t.required}{" "}
          <Link
            href={COMMERCIAL_PATHS.contact}
            className="font-medium text-primary underline underline-offset-2"
          >
            {MESSAGES.contact}
          </Link>
        </p>
      ) : null}
    </section>
  );
}
