import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { Area } from "@/config/routes";
import { ROUTES } from "@/config/routes";
import type { SessionProfile } from "@/lib/auth/cookies";
import { logoutAction } from "@/modules/auth/actions/logout.action";
import { BLOCKED_ALLOWED_HREF, BLOCKING_STATUSES, NAV, ROLE_LABELS } from "../nav";
import { BlockedSubscription } from "./blocked-subscription";
import { ShellNav } from "./shell-nav";

export interface AppShellProps {
  area: Area;
  profile: SessionProfile;
  children: React.ReactNode;
}

/**
 * Shell comun del panel y del backoffice: encabezado con usuario, rol y cierre de sesion; navegacion;
 * avisos de suscripcion. El estado `blocked` del tenant (D11) deja SOLO la pantalla de pago: el contenido
 * de la ruta ni siquiera se renderiza. La API vuelve a decidirlo con 403 `SUBSCRIPTION_BLOCKED`.
 */
export function AppShell({ area, profile, children }: AppShellProps) {
  const status = area === "panel" ? profile.tenant?.status : undefined;
  const blocked = status !== undefined && BLOCKING_STATUSES.includes(status);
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
          <Alert variant="warning" className="mb-4">
            No pudimos cobrar tu suscripción. Regularizá el pago para evitar el bloqueo del panel.{" "}
            <Link
              href={ROUTES.panelSubscription}
              className="font-medium underline underline-offset-2"
            >
              Ver mi suscripción
            </Link>
          </Alert>
        ) : null}
        {blocked ? <BlockedSubscription /> : children}
      </main>
    </div>
  );
}
