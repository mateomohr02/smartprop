import { describe, expect, it } from "vitest";
import { messagesFor, toPublishIssues } from "./publish-errors";

describe("toPublishIssues", () => {
  const errors = [
    { field: "listing.priceAmount", code: "PRICE_REQUIRED", message: "El precio es obligatorio" },
    { field: "media", code: "IMAGE_REQUIRED", message: "Cargá una foto" },
    { field: "media.cover.altByLocale.es", code: "COVER_ALT_REQUIRED", message: "Falta el texto" },
    { field: "property.localityId", code: "LOCALITY_REQUIRED", message: "Elegí la localidad" },
    { field: "listing.translations.es.title", code: "TITLE_REQUIRED", message: "Título" },
    { field: "tenant.brokerLicense", code: "LICENSE_REQUIRED", message: "Matrícula" },
  ];

  it("ubica cada dato faltante en su paso y campo del formulario", () => {
    const issues = toPublishIssues(errors);
    expect(issues?.map((i) => [i.field, i.step, i.formField])).toEqual([
      ["listing.priceAmount", 2, "priceText"],
      ["media", 3, "media"],
      ["media.cover.altByLocale.es", 3, "media"],
      ["property.localityId", 1, "localityId"],
      ["listing.translations.es.title", 2, "translations.es.title"],
      ["tenant.brokerLicense", null, "tenant.brokerLicense"],
    ]);
  });

  it("devuelve null si el cuerpo no es del contrato (codigo desconocido o vacio)", () => {
    expect(toPublishIssues([])).toBeNull();
    expect(toPublishIssues([{ field: "x", code: "OTRO", message: "m" }])).toBeNull();
  });

  it("junta los mensajes de un campo y de lo que cuelga de el", () => {
    const issues = toPublishIssues(errors) ?? [];
    expect(messagesFor(issues, 3, "media")).toBe("Cargá una foto Falta el texto");
    expect(messagesFor(issues, 2, "priceText")).toBe("El precio es obligatorio");
    expect(messagesFor(issues, 1, "address")).toBeUndefined();
  });
});
