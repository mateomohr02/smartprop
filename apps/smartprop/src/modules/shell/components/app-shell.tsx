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
import { MobileMenu } from "./mobile-menu";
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
  const items = NAV[area];
  const navLabel = area === "panel" ? "Menú del panel" : "Menú del backoffice";
  const onlyHref = blocked ? { onlyHref: BLOCKED_ALLOWED_HREF } : {};
  const displayName = profile.name || "Tu cuenta";

  const brand = (
    <span className="flex min-w-0 items-center gap-2.5">
      <span
        aria-hidden="true"
        className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary text-sm font-bold text-primary-foreground"
      >
        S
      </span>
      <span className="min-w-0">
        <span className="block text-base leading-tight font-semibold">SmartProp</span>
        {area === "admin" ? (
          <span className="mt-0.5 inline-block rounded-full bg-primary px-2 py-0.5 text-xs leading-tight font-medium text-primary-foreground">
            {title}
          </span>
        ) : (
          <span className="block truncate text-xs leading-tight">
            {profile.tenant ? profile.tenant.slug : title}
          </span>
        )}
      </span>
    </span>
  );

  const userChip = (dark: boolean) => (
    <div className="flex min-w-0 items-center gap-3">
      <span
        aria-hidden="true"
        className={`flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
          dark ? "bg-white/10" : "bg-primary-soft text-primary"
        }`}
      >
        {displayName.charAt(0).toUpperCase()}
      </span>
      <p className="min-w-0 text-sm">
        <span className="block truncate font-medium">{displayName}</span>
        <span className={`block text-xs ${dark ? "text-sidebar-muted" : "text-muted-foreground"}`}>
          {ROLE_LABELS[profile.role]}
        </span>
      </p>
    </div>
  );

  const logout = (
    <form action={logoutAction}>
      <Button
        type="submit"
        variant="outline"
        size="sm"
        className="w-full border-sidebar-border bg-transparent text-sidebar-foreground hover:bg-white/10"
      >
        Cerrar sesión
      </Button>
    </form>
  );

  // Cajon del movil: usuario, rol y cierre de sesion (solo existe con el cajon abierto).
  const account = (
    <div className="space-y-3">
      {userChip(true)}
      {logout}
    </div>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
      <a
        href="#contenido"
        className="sr-only rounded-md bg-primary px-3 py-2 text-primary-foreground focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50"
      >
        Saltar al contenido
      </a>

      {/* Escritorio: barra lateral oscura. */}
      <aside className="on-dark hidden bg-sidebar text-sidebar-foreground lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:gap-6 lg:overflow-y-auto lg:p-4">
        <div className="px-1 pt-1">{brand}</div>
        <div className="flex-1">
          <ShellNav label={navLabel} items={items} {...onlyHref} />
        </div>
        <div className="border-t border-sidebar-border pt-4">{logout}</div>
      </aside>

      <div className="min-w-0">
        {/* Movil y tablet: barra superior con el cajon de menu. */}
        {/* Encabezado: en movil y tablet lleva la marca y el cajon de menu; en escritorio, el usuario y su rol. */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-surface px-4 lg:h-16 lg:justify-end lg:px-10">
          <p className="min-w-0 text-foreground lg:hidden">{brand}</p>
          <div className="hidden min-w-0 lg:block">{userChip(false)}</div>
          <div className="lg:hidden">
            <MobileMenu
              navLabel={navLabel}
              items={items}
              {...onlyHref}
              brand={brand}
              account={account}
            />
          </div>
        </header>

        <main
          id="contenido"
          className="mx-auto w-full max-w-[75rem] min-w-0 px-4 py-5 pb-28 md:px-8 md:py-6 lg:px-10 lg:py-8 lg:pb-10"
        >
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

      <ShellNav variant="bottom" label="Secciones principales" items={items} {...onlyHref} />
    </div>
  );
}
