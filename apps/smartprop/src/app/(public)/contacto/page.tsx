import type { Metadata } from "next";
import { getTurnstileSiteKey } from "@/config/env";
import { submitInquiryAction } from "@/modules/commercial/actions/submit-inquiry.action";
import { Container } from "@/modules/commercial/components/container";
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
    <Container className="grid gap-12 py-14 sm:py-20 lg:grid-cols-[3fr_2fr] lg:gap-20">
      <div className="min-w-0 space-y-8">
        <header className="space-y-4">
          <h1 className="text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
            Pedí una demo
          </h1>
          <p className="max-w-xl text-lg text-muted-foreground">
            Contanos sobre tu inmobiliaria y te respondemos a la brevedad.
          </p>
        </header>
        <div className="rounded-lg border border-border bg-surface p-5 sm:p-8">
          <ContactForm action={submitInquiryAction} turnstileSiteKey={getTurnstileSiteKey()} />
        </div>
      </div>
      <aside className="min-w-0 lg:pt-4">
        <ContactFallback />
      </aside>
    </Container>
  );
}
