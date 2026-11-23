import { describe, expect, it, vi } from "vitest";
import { flat, renderIntl } from "@/test-utils/render-intl";
import { makeListingDetail, toCard } from "@/test-utils/listing-dto";

// `next/image` valida el host contra la config de Next (en pruebas no hay): se reemplaza por un <img> con los mismos atributos.
vi.mock("next/image", () => ({
  default: ({
    src,
    alt,
    ...rest
  }: {
    src: string;
    alt: string;
    fill?: boolean;
    sizes?: string;
  }) => <img src={src} alt={alt} data-sizes={rest.sizes} />,
}));

import { ContactPanel } from "./contact-panel";
import { GoneNotice } from "./gone-notice";
import { ListingCard } from "./listing-card";
import { PropertyFacts } from "./property-facts";

const IMG = "https://res.cloudinary.com/demo/image/upload/tenant-x/frente";

describe("ListingCard (S1 destacadas y S2)", () => {
  const card = toCard(makeListingDetail());

  it("un solo enlace (el titulo) hacia el detalle en el idioma principal", () => {
    const html = renderIntl(
      <ListingCard item={card} imageSrc={IMG} locale="es" defaultLocale="es" heading="h2" />,
    );
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('href="/venta/casa-3-dormitorios-con-pileta"');
    expect(html).toContain("<h2");
    expect(html).toContain("Casa 3 dormitorios con pileta");
  });

  it("muestra precio con moneda, ubicacion por nombre y caracteristicas", () => {
    const html = flat(
      renderIntl(
        <ListingCard item={card} imageSrc={IMG} locale="es" defaultLocale="es" heading="h3" />,
      ),
    );
    expect(html).toContain("USD 145.000");
    expect(html).toContain("Crespo · Centro");
    expect(html).toContain("180 m² cub.");
    expect(html).toContain("3 dorm.");
    expect(html).toContain("2 baños");
  });

  it("precio oculto: 'Consultar precio' y ni rastro del monto ni de la moneda", () => {
    const hidden = toCard(makeListingDetail({ price: { visible: false } }));
    const html = flat(
      renderIntl(
        <ListingCard item={hidden} imageSrc={IMG} locale="es" defaultLocale="es" heading="h2" />,
      ),
    );
    expect(html).toContain("Consultar precio");
    expect(html).not.toContain("145");
    expect(html).not.toContain("USD");
  });

  it("la tarjeta no tiene direccion ni coordenadas", () => {
    const html = renderIntl(
      <ListingCard item={card} imageSrc={IMG} locale="es" defaultLocale="es" heading="h2" />,
    );
    expect(html).not.toContain("-32.0301");
    expect(html).not.toMatch(new RegExp("(^|[^a-z])(lat|lng|latitude|longitude)([^a-z]|$)", "i"));
  });

  it("el texto alternativo viene por idioma; sin texto alternativo la imagen es decorativa", () => {
    const withAlt = renderIntl(
      <ListingCard item={card} imageSrc={IMG} locale="es" defaultLocale="es" heading="h2" />,
    );
    expect(withAlt).toContain('alt="Frente de la casa"');
    const decorative = toCard(
      makeListingDetail({
        media: [{ type: "image", cloudinaryId: "tenant-x/a", alt: null, position: 0 }],
      }),
    );
    expect(
      renderIntl(
        <ListingCard
          item={decorative}
          imageSrc={IMG}
          locale="es"
          defaultLocale="es"
          heading="h2"
        />,
      ),
    ).toContain('alt=""');
  });

  it("sin foto dibuja un bloque neutro, no una imagen rota", () => {
    const html = renderIntl(
      <ListingCard item={card} imageSrc={null} locale="es" defaultLocale="es" heading="h2" />,
    );
    expect(html).not.toContain("<img");
  });

  it("en un idioma secundario el enlace lleva el prefijo y la operacion traducida", () => {
    const pt = toCard(makeListingDetail({ locale: "pt", slug: "casa-com-piscina" }));
    const html = renderIntl(
      <ListingCard item={pt} imageSrc={null} locale="pt" defaultLocale="es" heading="h2" />,
      "pt",
    );
    expect(html).toContain('href="/pt/venda/casa-com-piscina"');
  });

  it("escapa el titulo del tenant (T5)", () => {
    const evil = toCard(makeListingDetail({ title: "<img src=x onerror=alert(1)>" }));
    const html = renderIntl(
      <ListingCard item={evil} imageSrc={null} locale="es" defaultLocale="es" heading="h2" />,
    );
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img");
  });

  it("marca las destacadas", () => {
    const featured = toCard(makeListingDetail({ isFeatured: true }));
    expect(
      renderIntl(
        <ListingCard item={featured} imageSrc={null} locale="es" defaultLocale="es" heading="h2" />,
      ),
    ).toContain("Destacada");
  });
});

describe("ContactPanel (S3): contacto de la inmobiliaria, sin agente", () => {
  const url = "https://inmo.example/venta/casa";

  it("WhatsApp y telefono del TenantSite; el mensaje lleva el titulo y la URL", () => {
    const html = renderIntl(
      <ContactPanel
        contact={{ whatsapp: "+5493434123456", phone: "+5493434000000", social: {} }}
        listingTitle="Casa con pileta"
        pageUrl={url}
      />,
    );
    expect(html).toContain('href="tel:+5493434000000"');
    expect(html).toContain("https://wa.me/5493434123456?text=");
    expect(
      decodeURIComponent(html.match(/wa\.me\/\d+\?text=([^"]+)"/)![1]!.replace(/&amp;/g, "&")),
    ).toContain("Casa con pileta");
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("deja el contenedor del formulario de consulta (M5) y no muestra datos de un agente", () => {
    const html = renderIntl(
      <ContactPanel
        contact={{ whatsapp: "+5493434123456", social: {} }}
        listingTitle="Casa"
        pageUrl={url}
      />,
    );
    expect(html).toContain('data-slot="inquiry-form"');
    expect(html).toContain('id="consulta"');
    expect(html).not.toMatch(/agent|agente/i);
  });

  it("sin WhatsApp ni telefono muestra solo el texto de contacto (no botones rotos)", () => {
    const html = renderIntl(
      <ContactPanel contact={{ social: {} }} listingTitle="Casa" pageUrl={url} />,
    );
    expect(html).not.toContain("<a ");
    expect(html).toContain("Contactanos");
  });
});

describe("GoneNotice (S4)", () => {
  it("muestra SOLO el aviso: sin propiedades similares ni enlaces", () => {
    const html = renderIntl(<GoneNotice />);
    expect(html).toContain("Esta propiedad ya no está disponible");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("<li");
  });
});

describe("PropertyFacts", () => {
  it("lista solo lo cargado, con sus unidades", () => {
    const html = renderIntl(
      <PropertyFacts listing={makeListingDetail({ totalM2: null, rooms: null })} />,
    );
    expect(html).toContain("180 m²");
    expect(html).toContain("Dormitorios");
    expect(html).toContain("Bueno");
    expect(html).toContain("10 años");
    expect(html).not.toContain("Superficie total");
    expect(html).not.toContain("Ambientes");
  });

  it("a estrenar cuando la antiguedad es 0", () => {
    expect(renderIntl(<PropertyFacts listing={makeListingDetail({ ageYears: 0 })} />)).toContain(
      "A estrenar",
    );
  });
});

describe("ListingCard: operacion, expensas y financiacion (D32, D36)", () => {
  it("muestra la operacion sobre la foto y las expensas aunque el precio este oculto", () => {
    const hidden = toCard(
      makeListingDetail({
        operation: "rent",
        price: { visible: false },
        expensesAmountArs: 8_500_000,
      }),
    );
    const html = flat(
      renderIntl(
        <ListingCard item={hidden} imageSrc={IMG} locale="es" defaultLocale="es" heading="h3" />,
      ),
    );
    expect(html).toContain("Alquiler");
    expect(html).toContain("Consultar precio");
    expect(html).toContain("Expensas: ARS 85.000");
    expect(html).toContain("bg-tertiary");
  });

  it("el distintivo de financiacion aparece solo si la publicacion la ofrece", () => {
    const render = (financingAvailable: boolean) =>
      flat(
        renderIntl(
          <ListingCard
            item={toCard(makeListingDetail({ financingAvailable }))}
            imageSrc={IMG}
            locale="es"
            defaultLocale="es"
            heading="h3"
          />,
        ),
      );
    expect(render(true)).toContain("Financiación disponible");
    expect(render(false)).not.toContain("Financiación disponible");
  });

  it("sin expensas no se dibuja la linea", () => {
    const html = flat(
      renderIntl(
        <ListingCard
          item={toCard(makeListingDetail({ expensesAmountArs: null }))}
          imageSrc={IMG}
          locale="es"
          defaultLocale="es"
          heading="h3"
        />,
      ),
    );
    expect(html).not.toContain("Expensas");
  });

  it("los textos nuevos salen del idioma pedido", () => {
    const html = flat(
      renderIntl(
        <ListingCard
          item={toCard(
            makeListingDetail({ financingAvailable: true, expensesAmountArs: 1_000_000 }),
          )}
          imageSrc={IMG}
          locale="pt"
          defaultLocale="es"
          heading="h3"
        />,
        "pt",
      ),
    );
    expect(html).toContain("Financiamento disponível");
    expect(html).toContain("Condomínio:");
  });
});
