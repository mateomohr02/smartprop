import type { Metadata } from "next";
import { Container } from "@/modules/commercial/components/container";
import { COMMERCIAL_PATHS } from "@/modules/commercial/content/site";
import { PRIVACY } from "@/modules/commercial/content/privacy";
import { commercialMetadata } from "@/modules/commercial/lib/seo";

export const metadata: Metadata = commercialMetadata({
  path: COMMERCIAL_PATHS.privacy,
  title: PRIVACY.title,
  description:
    "Qué datos guarda SmartProp de las personas que usan el panel y de quienes consultan en los sitios de las inmobiliarias, y cómo ejercer tus derechos.",
});

export default function PrivacyPage() {
  return (
    <>
      <section className="cm-hero">
        <Container className="space-y-5 py-12 sm:py-20">
          <h1 className="font-display text-[2.25rem] font-extrabold leading-[1.08] tracking-[-0.02em] text-brand-950 sm:text-5xl">
            {PRIVACY.title}
          </h1>
          <p className="max-w-2xl text-lg text-muted-foreground">{PRIVACY.lead}</p>
        </Container>
      </section>

      <Container className="py-12 sm:py-20">
        <div className="max-w-3xl space-y-10">
          <p
            role="note"
            className="rounded-lg bg-warn-soft p-4 text-sm font-medium text-warn shadow-card sm:p-5"
          >
            {PRIVACY.draftNote}
          </p>
          {PRIVACY.sections.map((section) => (
            <section
              key={section.id}
              aria-labelledby={`privacy-${section.id}`}
              className="space-y-3"
            >
              <h2
                id={`privacy-${section.id}`}
                className="font-display text-xl font-bold tracking-[-0.015em] sm:text-2xl"
              >
                {section.title}
              </h2>
              {"paragraphs" in section
                ? section.paragraphs.map((text) => (
                    <p key={text} className="text-muted-foreground">
                      {text}
                    </p>
                  ))
                : null}
              {"items" in section ? (
                <ul className="list-disc space-y-2 pl-5 text-muted-foreground marker:text-brand-700">
                  {section.items.map((text) => (
                    <li key={text} className="break-words">
                      {text}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}
        </div>
      </Container>
    </>
  );
}
