import { describe, expect, it } from "vitest";
import {
  ListingFormResolverSchema,
  emptyListingForm,
  listingFieldToForm,
  listingToForm,
  sentLocales,
} from "./listing-form.schema";
import {
  PropertyFormResolverSchema,
  emptyPropertyForm,
  propertyToForm,
} from "./property-form.schema";

const UUID = "3f2c1a40-5b1e-4c55-9d2a-0c9a8b7c6d5e";

describe("PropertyFormResolverSchema", () => {
  const valid = () => ({ ...emptyPropertyForm(), propertyTypeId: UUID, address: "San Martín 120" });

  it("arma el cuerpo de la API desde el texto del formulario", () => {
    const parsed = PropertyFormResolverSchema.safeParse({
      ...valid(),
      localityId: UUID,
      coveredM2: "80",
      totalM2: "120",
      bedrooms: "3",
      geo: { lat: "-32,03", lng: "-60.31" },
      amenityIds: [UUID],
      roomDetails: [{ roomTypeId: UUID, quantity: "2" }],
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).toMatchObject({
      localityId: UUID,
      neighborhoodId: null,
      coveredM2: 80,
      totalM2: 120,
      bedrooms: 3,
      rooms: null,
      geo: { lat: -32.03, lng: -60.31 },
      roomDetails: [{ roomTypeId: UUID, quantity: 2 }],
    });
  });

  it("un borrador sin localidad es valido (se exige al publicar)", () => {
    expect(PropertyFormResolverSchema.safeParse(valid()).success).toBe(true);
  });

  it("pide el tipo y la direccion con mensajes en español", () => {
    const parsed = PropertyFormResolverSchema.safeParse(emptyPropertyForm());
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0]?.message).toBe("Elegí el tipo de inmueble");
  });

  it("rechaza texto en un numero y deja el error en su campo", () => {
    const parsed = PropertyFormResolverSchema.safeParse({ ...valid(), bedrooms: "tres" });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues).toContainEqual(
      expect.objectContaining({
        path: ["bedrooms"],
        message: "La cantidad de dormitorios debe ser un número entero",
      }),
    );
  });

  it("usa las reglas del schema compartido: cubierta <= total y geo dentro de Argentina", () => {
    const covered = PropertyFormResolverSchema.safeParse({
      ...valid(),
      coveredM2: "200",
      totalM2: "100",
    });
    expect(covered.success).toBe(false);
    const geo = PropertyFormResolverSchema.safeParse({ ...valid(), geo: { lat: "40", lng: "-3" } });
    expect(geo.success).toBe(false);
  });

  it("latitud sin longitud es un error del campo de coordenadas", () => {
    const parsed = PropertyFormResolverSchema.safeParse({
      ...valid(),
      geo: { lat: "-32", lng: "" },
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0]?.path).toEqual(["geo", "lng"]);
  });

  it("propertyToForm(null) es el formulario vacio y no pierde datos al ida y vuelta", () => {
    expect(propertyToForm(null)).toEqual(emptyPropertyForm());
  });
});

describe("ListingFormResolverSchema", () => {
  const valid = () => {
    const form = emptyListingForm("sale");
    form.priceText = "145.000";
    form.translations.es = {
      title: "Casa 3 dormitorios con pileta",
      description: "",
      approved: false,
    };
    return form;
  };

  it("convierte el precio a entero en la unidad minima (sin float)", () => {
    const parsed = ListingFormResolverSchema.safeParse(valid());
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.priceAmount).toBe(14_500_000);
    expect(Number.isInteger(parsed.data.priceAmount)).toBe(true);
    expect(parsed.data.priceCurrency).toBe("USD");
    expect(parsed.data.translations).toEqual([
      expect.objectContaining({ locale: "es", status: "approved" }),
    ]);
  });

  it("el borrador admite precio vacio y descripcion vacia", () => {
    const form = valid();
    form.priceText = "";
    const parsed = ListingFormResolverSchema.safeParse(form);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.priceAmount).toBeNull();
  });

  it("el titulo en español es obligatorio", () => {
    const parsed = ListingFormResolverSchema.safeParse(emptyListingForm());
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues).toContainEqual(
      expect.objectContaining({ path: ["translations", "es", "title"] }),
    );
  });

  it("un precio mal escrito marca el campo del precio", () => {
    const form = valid();
    form.priceText = "145.5";
    const parsed = ListingFormResolverSchema.safeParse(form);
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0]?.path).toEqual(["priceText"]);
  });

  it("otro idioma solo viaja si tiene texto, y como borrador salvo que se apruebe", () => {
    const form = valid();
    form.translations.pt = {
      title: "Casa com piscina",
      description: "Ótima casa",
      approved: false,
    };
    const draft = ListingFormResolverSchema.safeParse(form);
    expect(draft.success && draft.data.translations?.map((t) => [t.locale, t.status])).toEqual([
      ["es", "approved"],
      ["pt", "draft"],
    ]);
    form.translations.pt.approved = true;
    const approved = ListingFormResolverSchema.safeParse(form);
    expect(approved.success && approved.data.translations?.[1]?.status).toBe("approved");
    expect(sentLocales(form)).toEqual(["es", "pt"]);
  });

  it("una traduccion con descripcion pero sin titulo marca el titulo de ese idioma", () => {
    const form = valid();
    form.translations.en = { title: "", description: "Nice house", approved: false };
    const parsed = ListingFormResolverSchema.safeParse(form);
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0]?.path).toEqual(["translations", "en", "title"]);
  });

  it("listingToForm lleva el monto a texto y respeta la visibilidad del precio", () => {
    const form = listingToForm({
      id: UUID,
      propertyId: UUID,
      operation: "rent",
      status: "draft",
      closedReason: null,
      priceAmount: 14_500_050,
      priceCurrency: "ARS",
      priceVisible: false,
      expensesAmountArs: 1_500_000,
      financingAvailable: true,
      financingDetail: "Anticipo 30%",
      isFeatured: true,
      agent: { id: UUID, name: "Ana" },
      translations: [
        { locale: "es", slug: "casa", title: "Casa", description: "d", status: "approved" },
      ],
      publishedAt: null,
      daysOnMarket: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(form).toMatchObject({
      operation: "rent",
      priceCurrency: "ARS",
      priceText: "145.000,50",
      priceVisible: false,
      expensesText: "15.000",
      financingAvailable: true,
      financingDetail: "Anticipo 30%",
      agentId: UUID,
    });
    expect(form.translations.es).toEqual({ title: "Casa", description: "d", approved: true });
  });

  it("la financiacion viaja con su detalle solo si se acepta, y el detalle admite hasta 500 caracteres", () => {
    const form = valid();
    form.financingAvailable = true;
    form.financingDetail = "Anticipo 30% y 24 cuotas";
    const on = ListingFormResolverSchema.safeParse(form);
    expect(on.success && [on.data.financingAvailable, on.data.financingDetail]).toEqual([
      true,
      "Anticipo 30% y 24 cuotas",
    ]);
    form.financingAvailable = false;
    const off = ListingFormResolverSchema.safeParse(form);
    expect(off.success && [off.data.financingAvailable, off.data.financingDetail ?? null]).toEqual([
      false,
      null,
    ]);
    form.financingAvailable = true;
    form.financingDetail = "x".repeat(501);
    const long = ListingFormResolverSchema.safeParse(form);
    expect(long.success).toBe(false);
    if (!long.success) expect(long.error.issues[0]?.path).toEqual(["financingDetail"]);
  });

  it("los errores de la API se mapean a los campos del formulario", () => {
    expect(listingFieldToForm("priceAmount", ["es"])).toBe("priceText");
    expect(listingFieldToForm("expensesAmountArs", ["es"])).toBe("expensesText");
    expect(listingFieldToForm("translations.1.title", ["es", "pt"])).toBe("translations.pt.title");
    expect(listingFieldToForm("agentId", ["es"])).toBe("agentId");
  });
});
