import Link from "next/link";
import { BRAND, COMMERCIAL_NAV, DEMO_CTA, LOGIN_LINK } from "../content/site";

/** Cabecera del sitio comercial: solo enlaces, sin JavaScript. En movil se acomoda en dos lineas. */
export function SiteHeader() {
  return (
    <header className="border-b border-border bg-background">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-3">
        <Link href="/" className="text-lg font-semibold">
          {BRAND.name}
        </Link>
        <nav aria-label="Principal" className="order-3 w-full sm:order-2 sm:w-auto">
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {COMMERCIAL_NAV.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className="inline-block py-1 hover:underline">
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="order-2 flex items-center gap-4 text-sm sm:order-3">
          <Link href={LOGIN_LINK.href} className="py-1 hover:underline">
            {LOGIN_LINK.label}
          </Link>
          <Link
            href={DEMO_CTA.href}
            className="inline-flex h-9 items-center rounded-md bg-primary px-3 font-medium text-primary-foreground hover:opacity-90"
          >
            {DEMO_CTA.label}
          </Link>
        </div>
      </div>
    </header>
  );
}
