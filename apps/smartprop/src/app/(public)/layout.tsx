import { SiteFooter } from "@/modules/commercial/components/site-footer";
import { SiteHeader } from "@/modules/commercial/components/site-header";
import { assertReadyToPublish } from "@/modules/commercial/content/readiness";

/**
 * Marco del sitio comercial (indexable en produccion). Separado del shell del panel y del backoffice: no comparte
 * layout con ellos. Sin cookies, sin storage y sin scripts de terceros (Turnstile solo carga en /contacto).
 */
export default function CommercialLayout({ children }: { children: React.ReactNode }) {
  // En produccion no se publica con precios de prueba ni con textos `[A COMPLETAR]`.
  assertReadyToPublish(process.env.VERCEL_ENV);
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#contenido"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        Saltar al contenido
      </a>
      <SiteHeader />
      <main id="contenido" className="mx-auto w-full max-w-5xl flex-1 px-4 py-10">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
