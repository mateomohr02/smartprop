import { isPanelBlocked, type FeatureKey } from "@smartprop/shared";
import { Button } from "@/components/ui/button";
import { BrandMark } from "@/modules/commercial/components/brand-mark";
import type { Area } from "@/config/routes";
import type { SessionProfile } from "@/lib/auth/cookies";
import { logoutAction } from "@/modules/auth/actions/logout.action";
import { NoticeAlerts } from "@/modules/billing/components/notice-alerts";
import { BANNER } from "@/modules/billing/messages";
import { resolveNotices, type NoticeView } from "@/modules/billing/lib/notices";
import { BLOCKED_ALLOWED_HREF, navFor, ROLE_LABELS } from "../nav";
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
  /** Features del tenant que habilitan items del menu (`management`). Sin esto, el menu no muestra los items con feature. */
  features?: readonly FeatureKey[];
  /** Contadores del menu por ruta (alertas abiertas en «Alertas»). Informativos: la API decide el acceso. */
  navBadges?: Readonly<Record<string, number>>;
}

/**
 * Shell comun del panel y del backoffice: encabezado con usuario, rol y cierre de sesion; navegacion;
 * avisos de suscripcion. El estado `blocked` del tenant (D11) deja SOLO la pantalla de pago: el contenido
 * de la ruta ni siquiera se renderiza. La API vuelve a decidirlo con 403 `SUBSCRIPTION_BLOCKED`.
 */
export function AppShell({
  area,
  profile,
  children,
  billingNotices = null,
  features = [],
  navBadges,
}: AppShellProps) {
  const status = area === "panel" ? profile.tenant?.status : undefined;
  const blocked = status !== undefined && isPanelBlocked(status);
  const canPay = profile.role === "owner" || profile.role === "admin";
  const notices = status === undefined ? [] : (billingNotices ?? resolveNotices(null, status));
  const title = area === "panel" ? "Panel" : "Backoffice";
  const items = navFor(area, profile.role, features);
  const navLabel = area === "panel" ? "Menú del panel" : "Menú del backoffice";
  const onlyHref = blocked ? { onlyHref: BLOCKED_ALLOWED_HREF } : {};
  const badgeProps = navBadges ? { badges: navBadges } : {};
  const displayName = profile.name || "Tu cuenta";

  // Marca sobre metal: logo blanco y, en el backoffice, la etiqueta visible "Backoffice".
  const brand = (
    <span className="flex min-w-0 items-center gap-3">
      <BrandMark plate size={34} />
      <span className="min-w-0">
        <span className="font-display block text-lg leading-tight font-bold tracking-tight">
          SmartProp
        </span>
        {area === "admin" ? (
          <span className="mt-1 inline-block rounded-full bg-white/18 px-2.5 py-0.5 text-xs leading-tight font-semibold ring-1 ring-white/35 ring-inset">
            {title}
          </span>
        ) : (
          <span className="block truncate text-xs leading-tight text-sidebar-muted">
            {profile.tenant ? profile.tenant.slug : title}
          </span>
        )}
      </span>
    </span>
  );

  // Barra superior del movil: logo, nombre de la inmobiliaria (o "Backoffice") y avatar.
  const compactBrand = (
    <span className="flex min-w-0 items-center gap-2.5">
      <BrandMark plate size={30} />
      <span className="min-w-0">
        <span className="font-display block truncate text-base leading-tight font-bold">
          {area === "admin" ? "SmartProp" : (profile.tenant?.slug ?? "SmartProp")}
        </span>
        {area === "admin" ? (
          <span className="block text-[0.6875rem] leading-tight font-semibold tracking-wide text-sidebar-muted">
            {title}
          </span>
        ) : null}
      </span>
    </span>
  );

  const initial = displayName.charAt(0).toUpperCase();

  const userChip = (dark: boolean) => (
    <div className="flex min-w-0 items-center gap-3">
      <span
        aria-hidden="true"
        className={`flex size-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
          dark ? "bg-white/15 ring-1 ring-white/30 ring-inset" : "bg-metal text-white"
        }`}
      >
        {initial}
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
        className="w-full bg-white/10 text-sidebar-foreground shadow-none ring-white/30 hover:bg-white/20 hover:text-white"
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
    <div className="min-h-screen lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      <a
        href="#contenido"
        className="sr-only rounded-full bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50"
      >
        Saltar al contenido
      </a>

      {/* Escritorio: barra lateral de metal azul. */}
      <aside className="on-dark shell-metal hidden text-sidebar-foreground lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:gap-8 lg:overflow-y-auto lg:p-5">
        <div className="px-1 pt-1">{brand}</div>
        <div className="flex-1">
          <ShellNav label={navLabel} items={items} {...onlyHref} {...badgeProps} />
        </div>
        <div className="border-t border-white/20 pt-4">{logout}</div>
      </aside>

      <div className="min-w-0">
        {/* Un solo encabezado (un landmark): en movil y tablet, barra de metal fija; en escritorio, usuario y rol. */}
        <header className="sticky top-0 z-30 lg:static">
          <div className="on-dark shell-metal-bar flex h-14 items-center justify-between gap-3 px-4 text-white lg:hidden">
            <p className="min-w-0">{compactBrand}</p>
            <div className="flex shrink-0 items-center gap-1">
              <span
                aria-hidden="true"
                className="flex size-9 items-center justify-center rounded-full bg-white/18 text-sm font-semibold ring-1 ring-white/35 ring-inset"
              >
                {initial}
              </span>
              <MobileMenu
                navLabel={navLabel}
                items={items}
                {...onlyHref}
                {...badgeProps}
                brand={brand}
                account={account}
              />
            </div>
          </div>

          <div className="hidden h-20 items-center justify-between gap-4 px-10 lg:flex">
            {area === "admin" ? (
              <p className="bg-metal rounded-full px-4 py-1.5 text-sm font-semibold text-white">
                {title}
              </p>
            ) : (
              <span />
            )}
            {userChip(false)}
          </div>
        </header>

        <main
          id="contenido"
          className="mx-auto w-full max-w-[75rem] min-w-0 px-4 py-5 pb-28 md:px-8 md:py-6 lg:px-10 lg:pt-0 lg:pb-10"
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
