import type { Locale, PublicSiteDto } from "@smartprop/shared/site";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { localizedPath } from "@/i18n/routing";

/**
 * Encabezado base: nombre de la marca y navegacion (datos, no JSX por item). Logo (Cloudinary), menu movil y
 * enlaces a listado y blog los suma M4-04; el menu movil sera el primitivo de shadcn (Sheet).
 */
export async function SiteHeader({ site, locale }: { site: PublicSiteDto; locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "layout" });
  const home = localizedPath("/", locale, site.locales.default);
  const nav = [{ href: home, label: t("home") }];
  return (
    <header className="bg-background text-foreground border-foreground/10 border-b">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
        <Link href={home} className="min-h-11 content-center text-lg font-semibold">
          {site.brand.name}
        </Link>
        <nav aria-label={t("mainNavigation")}>
          <ul className="flex gap-4">
            {nav.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className="inline-flex min-h-11 items-center">
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}
