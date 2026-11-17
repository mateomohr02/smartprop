import { SiteFooter } from "@/modules/commercial/components/site-footer";
import { SiteHeader } from "@/modules/commercial/components/site-header";
import { assertReadyToPublish } from "@/modules/commercial/content/readiness";

/**
 * Marco del sitio comercial (indexable en produccion). Separado del shell del panel y del backoffice: no comparte
 * layout con ellos. Sin cookies, sin storage y sin scripts de terceros (Turnstile solo carga en /contacto).
 * El `main` ocupa todo el ancho: cada pagina arma sus secciones con `Container`.
 */
export default function CommercialLayout({ children }: { children: React.ReactNode }) {
  // En produccion no se publica con precios de prueba ni con textos `[A COMPLETAR]`.
  assertReadyToPublish(process.env.VERCEL_ENV);
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#contenido"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-30 focus:rounded-md focus:bg-surface focus:px-4 focus:py-3 focus:text-sm focus:font-medium"
      >
        Saltar al contenido
      </a>
      <SiteHeader />
      <main id="contenido" className="w-full flex-1">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
