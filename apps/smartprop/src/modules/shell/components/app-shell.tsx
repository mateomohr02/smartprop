import { isPanelBlocked } from "@smartprop/shared";
import { Button } from "@/components/ui/button";
import type { Area } from "@/config/routes";
import type { SessionProfile } from "@/lib/auth/cookies";
import { logoutAction } from "@/modules/auth/actions/logout.action";
import { NoticeAlerts } from "@/modules/billing/components/notice-alerts";
import { BANNER } from "@/modules/billing/messages";
import { resolveNotices, type NoticeView } from "@/modules/billing/lib/notices";
import { BLOCKED_ALLOWED_HREF, NAV, ROLE_LABELS } from "../nav";
import { BlockedGate } from "./blocked-gate";
import { BlockedSubscription } from "./blocked-subscription";
import { ShellNav } from "./shell-nav";

export interface AppShellProps {
  area: Area;
  profile: SessionProfile;
  children: React.ReactNode;
  /**
   * Avisos de pago de la API (`buildBillingNotices`, con la fecha limite), cargados por el layout del panel cuando el
   * estado no es `active`. `null`/ausente: se usa el aviso por estado, sin fecha.
   */
  billingNotices?: readonly NoticeView[] | null;
}

/**
 * Shell comun del panel y del backoffice: encabezado con usuario, rol y cierre de sesion; navegacion;
 * avisos de suscripcion. El estado `blocked` del tenant (D11) deja SOLO la pantalla de pago: el contenido
 * de la ruta ni siquiera se renderiza. La API vuelve a decidirlo con 403 `SUBSCRIPTION_BLOCKED`.
 */
export function AppShell({ area, profile, children, billingNotices = null }: AppShellProps) {
  const status = area === "panel" ? profile.tenant?.status : undefined;
  const blocked = status !== undefined && isPanelBlocked(status);
  const canPay = profile.role === "owner" || profile.role === "admin";
  const notices = status === undefined ? [] : (billingNotices ?? resolveNotices(null, status));
  const title = area === "panel" ? "Panel" : "Backoffice";

  return (
    <div className="min-h-screen md:grid md:grid-cols-[16rem_1fr] md:grid-rows-[auto_1fr]">
      <a
        href="#contenido"
        className="sr-only rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-10"
      >
        Saltar al contenido
      </a>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3 md:col-span-2">
        <div className="min-w-0">
          <p className="text-base font-semibold">SmartProp · {title}</p>
          {profile.tenant ? (
            <p className="truncate text-xs text-muted-foreground">{profile.tenant.slug}</p>
          ) : null}
        </div>
        <div className="flex min-w-0 items-center gap-3">
          <p className="min-w-0 text-right text-sm">
            <span className="block truncate font-medium">{profile.name || "Tu cuenta"}</span>
            <span className="block text-xs text-muted-foreground">{ROLE_LABELS[profile.role]}</span>
          </p>
          <form action={logoutAction}>
            <Button type="submit" variant="outline" size="sm">
              Cerrar sesión
            </Button>
          </form>
        </div>
      </header>

      <aside className="border-b border-border p-2 md:border-r md:border-b-0 md:p-3">
        <ShellNav
          label={area === "panel" ? "Menú del panel" : "Menú del backoffice"}
          items={NAV[area]}
          {...(blocked ? { onlyHref: BLOCKED_ALLOWED_HREF } : {})}
        />
      </aside>

      <main id="contenido" className="min-w-0 px-4 py-6 md:px-8">
        {status === "past_due" ? (
          <NoticeAlerts
            notices={notices}
            link={canPay}
            className="mb-4"
            extra={canPay ? undefined : BANNER.askOwner}
          />
        ) : null}
        <BlockedGate
          blocked={blocked}
          allowedPath={BLOCKED_ALLOWED_HREF}
          fallback={
            status === undefined ? null : (
              <BlockedSubscription status={status} notices={notices} canPay={canPay} />
            )
          }
        >
          {children}
        </BlockedGate>
      </main>
    </div>
  );
}
