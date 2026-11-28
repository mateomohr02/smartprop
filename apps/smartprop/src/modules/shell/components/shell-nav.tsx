"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId } from "react";
import { cn } from "@/lib/utils";
import type { NavItem } from "../nav";
import { NavIcon } from "./nav-icons";

export interface ShellNavProps {
  label: string;
  items: readonly NavItem[];
  /** Solo estas rutas quedan activas (panel bloqueado por falta de pago). */
  onlyHref?: string;
  /** Contador por ruta (p. ej. alertas abiertas en «Alertas»). Es informativo: ausente o 0 no muestra nada. */
  badges?: Readonly<Record<string, number>>;
  /** `sidebar`: lista vertical oscura (escritorio y cajon). `bottom`: barra inferior del movil. */
  variant?: "sidebar" | "bottom";
}

/** Contador de un item del menu: «12» a la vista y «12 abiertas» para lectores de pantalla; tope visual 99+. */
function NavBadge({ count }: { count: number | undefined }) {
  if (!count || count < 1) return null;
  return (
    <span className="ml-auto inline-flex min-w-6 items-center justify-center rounded-full bg-white/20 px-1.5 py-0.5 text-xs leading-none font-semibold">
      <span aria-hidden="true">{count > 99 ? "99+" : count}</span>
      <span className="sr-only">{count === 1 ? " abierta" : ` abiertas`}</span>
    </span>
  );
}

function useActive(onlyHref: string | undefined) {
  const pathname = usePathname();
  return (item: NavItem) => {
    const enabled = item.href !== undefined && (onlyHref === undefined || item.href === onlyHref);
    const active =
      enabled &&
      (pathname === item.href ||
        (item.activePrefixes ?? []).some(
          (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
        ));
    return { enabled, active };
  };
}

/** Navegacion del shell: lista de datos. Lo que aun no existe o esta bloqueado se muestra deshabilitado. */
export function ShellNav({ label, items, onlyHref, badges, variant = "sidebar" }: ShellNavProps) {
  const resolve = useActive(onlyHref);
  const groupId = useId();

  if (variant === "bottom") {
    // Con el panel bloqueado solo se ofrece lo que esta disponible; si no, las 4 secciones principales.
    const visible =
      onlyHref !== undefined
        ? items.filter((i) => i.href === onlyHref)
        : items.filter((i) => i.primary);
    return (
      <nav
        aria-label={label}
        className="fixed inset-x-0 bottom-0 z-30 bg-surface pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-10px_rgb(12_32_80/0.2)] lg:hidden"
      >
        <ul className="mx-auto flex max-w-xl">
          {visible.map((item) => {
            const { enabled, active } = resolve(item);
            const content = (
              <>
                <span
                  className={cn(
                    "flex h-8 w-14 items-center justify-center rounded-full transition-colors duration-150",
                    active && "bg-metal text-white",
                  )}
                >
                  <NavIcon name={item.icon} />
                </span>
                <span className={cn("text-xs", active ? "font-semibold text-primary" : "")}>
                  {item.label}
                </span>
              </>
            );
            const base = "flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 py-1.5";
            return (
              <li key={`${item.label}-${item.screen}`} className="min-w-0 flex-1">
                {enabled ? (
                  <Link
                    href={item.href as string}
                    aria-current={active ? "page" : undefined}
                    // El nombre contiene el texto visible (WCAG 2.5.3) y se distingue del enlace de la barra lateral.
                    aria-label={`Ir a ${item.label}`}
                    className={cn(base, "text-muted-foreground hover:text-foreground")}
                  >
                    {content}
                  </Link>
                ) : (
                  <span
                    aria-disabled="true"
                    className={cn(base, "text-muted-foreground opacity-60")}
                  >
                    {content}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
    );
  }

  // Los items consecutivos con el mismo `group` van bajo un encabezado (p. ej. «Gestión»).
  const segments: { group: string | undefined; items: NavItem[] }[] = [];
  for (const item of items) {
    const last = segments[segments.length - 1];
    if (last && last.group === item.group) last.items.push(item);
    else segments.push({ group: item.group, items: [item] });
  }

  const renderItem = (item: NavItem) => {
    const { enabled, active } = resolve(item);
    const base = "flex min-h-11 items-center gap-3 rounded-full px-4 py-2 text-sm";
    return (
      <li key={`${item.label}-${item.screen}`}>
        {enabled ? (
          <Link
            href={item.href as string}
            aria-current={active ? "page" : undefined}
            className={cn(
              base,
              "transition-colors duration-150",
              active
                ? "bg-sidebar-active font-semibold text-sidebar-active-foreground shadow-[0_4px_12px_-4px_rgb(4_16_46/0.5)]"
                : "text-sidebar-foreground hover:bg-white/12",
            )}
          >
            <NavIcon name={item.icon} />
            {item.label}
            <NavBadge count={item.href ? badges?.[item.href] : undefined} />
          </Link>
        ) : (
          <span aria-disabled="true" className={cn(base, "text-sidebar-muted")}>
            <NavIcon name={item.icon} />
            <span>
              {item.label}
              <span className="block text-xs">
                {item.href === undefined ? "Próximamente" : "No disponible"}
              </span>
            </span>
          </span>
        )}
      </li>
    );
  };

  return (
    <nav aria-label={label}>
      <ul className="flex flex-col gap-1">
        {segments.map((segment) =>
          segment.group === undefined ? (
            segment.items.map(renderItem)
          ) : (
            <li key={`group-${segment.group}`} className="mt-3">
              <p
                id={`${groupId}-${segment.group}`}
                className="px-4 pb-1 text-xs font-semibold tracking-wide text-sidebar-muted uppercase"
              >
                {segment.group}
              </p>
              <ul aria-labelledby={`${groupId}-${segment.group}`} className="flex flex-col gap-1">
                {segment.items.map(renderItem)}
              </ul>
            </li>
          ),
        )}
      </ul>
    </nav>
  );
}
