import Link from "next/link";
import { BRAND, COMMERCIAL_NAV, DEMO_CTA, LOGIN_LINK } from "../content/site";
import { BrandMark } from "./brand-mark";
import { Container } from "./container";
import { SiteNav } from "./site-nav";

/** Cabecera del sitio comercial: marca, navegacion, ingreso y una demo discreta (el boton primario va en la pagina). */
export function SiteHeader() {
  return (
    <header className="relative z-20 border-b border-border bg-surface">
      <Container className="flex h-16 items-center justify-between gap-4">
        <Link
          href="/"
          className="-ml-1 inline-flex min-h-11 items-center gap-2.5 rounded-md px-1 text-lg font-semibold tracking-tight text-primary"
        >
          <BrandMark />
          {BRAND.name}
        </Link>
        <SiteNav items={COMMERCIAL_NAV} login={LOGIN_LINK} cta={DEMO_CTA} />
      </Container>
    </header>
  );
}
