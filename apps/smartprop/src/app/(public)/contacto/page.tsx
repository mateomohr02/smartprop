import type { Metadata } from "next";
import { getTurnstileSiteKey } from "@/config/env";
import { submitInquiryAction } from "@/modules/commercial/actions/submit-inquiry.action";
import { ContactFallback } from "@/modules/commercial/components/contact-fallback";
import { ContactForm } from "@/modules/commercial/components/contact-form";
import { COMMERCIAL_PATHS } from "@/modules/commercial/content/site";
import { commercialMetadata } from "@/modules/commercial/lib/seo";

export const metadata: Metadata = commercialMetadata({
  path: COMMERCIAL_PATHS.contact,
  title: "Contacto",
  description:
    "Contanos sobre tu inmobiliaria y pedí una demo de SmartProp. También podés escribirnos por WhatsApp o email.",
});

// La clave de sitio de Turnstile se lee en runtime (una por despliegue), asi que esta pagina no se prerenderiza.
export const dynamic = "force-dynamic";

export default function ContactPage() {
  return (
    <div className="grid gap-10 lg:grid-cols-[2fr_1fr]">
      <div className="min-w-0 space-y-6">
        <header className="space-y-3">
          <h1 className="text-3xl font-semibold tracking-tight">Pedí una demo</h1>
          <p className="max-w-2xl text-muted-foreground">
            Contanos sobre tu inmobiliaria y te respondemos a la brevedad.
          </p>
        </header>
        <ContactForm action={submitInquiryAction} turnstileSiteKey={getTurnstileSiteKey()} />
      </div>
      <aside className="min-w-0">
        <ContactFallback />
      </aside>
    </div>
  );
}
