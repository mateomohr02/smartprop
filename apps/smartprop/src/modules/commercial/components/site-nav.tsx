"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface SiteNavProps {
  items: readonly { href: string; label: string }[];
  login: { href: string; label: string };
  cta: { href: string; label: string };
}

const linkClass =
  "inline-flex min-h-11 items-center rounded-md px-3 text-[0.9375rem] text-muted-foreground hover:text-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground";

/**
 * Navegacion del sitio comercial. En movil el menu se abre con un boton (estado local, sin storage); desde 768 px
 * los enlaces van en linea. El boton informa su estado con `aria-expanded`.
 */
export function SiteNav({ items, login, cta }: SiteNavProps) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const current = (href: string) => (pathname === href ? ("page" as const) : undefined);

  return (
    <>
      <nav aria-label="Principal" className="md:flex md:flex-1 md:justify-center">
        <ul
          id="menu-principal"
          className={cn(
            "absolute inset-x-0 top-full flex-col border-b border-border bg-surface px-5 pb-5 pt-2 sm:px-8 md:static md:flex md:flex-row md:gap-1 md:border-0 md:bg-transparent md:p-0",
            open ? "flex" : "hidden",
          )}
        >
          {items.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={current(item.href)}
                className={linkClass}
                onClick={() => setOpen(false)}
              >
                {item.label}
              </Link>
            </li>
          ))}
          <li className="mt-3 border-t border-border pt-3 md:hidden">
            <Link href={login.href} className={linkClass} onClick={() => setOpen(false)}>
              {login.label}
            </Link>
          </li>
          <li className="md:hidden">
            <Link
              href={cta.href}
              className={cn(buttonVariants({ variant: "outline" }), "mt-2 w-full")}
              onClick={() => setOpen(false)}
            >
              {cta.label}
            </Link>
          </li>
        </ul>
      </nav>

      <div className="hidden items-center gap-2 md:flex">
        <Link href={login.href} className={linkClass}>
          {login.label}
        </Link>
        <Link href={cta.href} className={buttonVariants({ variant: "outline", size: "sm" })}>
          {cta.label}
        </Link>
      </div>

      <button
        type="button"
        aria-expanded={open}
        aria-controls="menu-principal"
        onClick={() => setOpen((value) => !value)}
        className="-mr-2 inline-flex size-11 items-center justify-center rounded-md hover:bg-muted md:hidden"
      >
        <span className="sr-only">{open ? "Cerrar menú" : "Abrir menú"}</span>
        <svg
          viewBox="0 0 24 24"
          width="24"
          height="24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
      </button>
    </>
  );
}
