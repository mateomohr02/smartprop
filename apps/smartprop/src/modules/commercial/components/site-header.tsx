import Link from "next/link";
import { BRAND, COMMERCIAL_NAV, DEMO_CTA, LOGIN_LINK } from "../content/site";
import { BrandMark } from "./brand-mark";
import { Container } from "./container";
import { SiteNav } from "./site-nav";

/** Cabecera del sitio comercial: marca, navegacion, ingreso y la demo como pildora de contorno (el metal va en la pagina). */
export function SiteHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-border/70 bg-white/90 backdrop-blur-md">
      <Container className="flex h-16 items-center justify-between gap-4 sm:h-[4.5rem]">
        <Link
          href="/"
          className="-ml-1 inline-flex min-h-11 items-center gap-2.5 rounded-md px-1 font-display text-xl font-extrabold tracking-tight text-brand-900"
        >
          <BrandMark size={34} />
          {BRAND.name}
        </Link>
        <SiteNav items={COMMERCIAL_NAV} login={LOGIN_LINK} cta={DEMO_CTA} />
      </Container>
    </header>
  );
}
