import { describe, expect, it } from "vitest";
import { uuid } from "@/test/management";
import { validateOwnerRows, totalBpOf, differenceText, type OwnerRow } from "./owners";
import { apiPeopleQuery, hasPeopleFilters, parsePeopleSearch, peopleHref } from "./list-query";
import { apiPropertiesQuery, parsePropertiesSearch, propertiesHref } from "./properties-query";
import { canSeeBank, maskedDocumentLabel, personState } from "./person";

const row = (n: number, percent: string, linked = true): OwnerRow => ({
  key: `row-${n}`,
  person: linked ? { id: uuid(n), label: `Persona ${n}` } : null,
  percent,
});

describe("validateOwnerRows · misma regla que la API (checkOwnerShares)", () => {
  it("50 + 50 es válido y se arma en basis points enteros", () => {
    const result = validateOwnerRows([row(1, "50"), row(2, "50")]);
    expect(result.summaryError).toBeNull();
    expect(result.shares).toEqual([
      { personId: uuid(1), shareBp: 5000 },
      { personId: uuid(2), shareBp: 5000 },
    ]);
  });

  it("33,33 + 33,33 + 33,34 suma exacto 100 % sin float", () => {
    const result = validateOwnerRows([row(1, "33,33"), row(2, "33,33"), row(3, "33,34")]);
    expect(result.totalBp).toBe(10_000);
    expect(result.shares).not.toBeNull();
  });

  it("si no suma 100 % no hay cuerpo y se explica", () => {
    const result = validateOwnerRows([row(1, "50"), row(2, "40")]);
    expect(result.shares).toBeNull();
    expect(result.summaryError).toBe(
      "Los porcentajes de los propietarios deben sumar exactamente 100 %",
    );
    expect(result.totalBp).toBe(9_000);
  });

  it("sin titulares, persona repetida y exceso de titulares", () => {
    expect(validateOwnerRows([]).summaryError).toBe("Indicá al menos un propietario");
    expect(validateOwnerRows([row(1, "50"), row(1, "50")]).summaryError).toBe(
      "Un propietario no puede repetirse",
    );
    const many = Array.from({ length: 21 }, (_, i) => row(i + 1, "1"));
    expect(validateOwnerRows(many).summaryError).toMatch(/más de 20 propietarios/);
  });

  it("marca por fila la persona sin elegir y el porcentaje inválido", () => {
    const result = validateOwnerRows([row(1, "abc"), row(2, "50", false)]);
    expect(result.shares).toBeNull();
    expect(result.rowErrors["row-1"]?.percent).toBe("Escribí un porcentaje entre 0,01 y 100.");
    expect(result.rowErrors["row-2"]?.person).toBe("Elegí una persona.");
  });

  it("la suma en vivo ignora lo que todavía no es válido", () => {
    expect(totalBpOf([row(1, "50"), row(2, "x"), row(3, "")])).toBe(5_000);
    expect(differenceText(7_500)).toMatch(/^25.%$/);
    expect(differenceText(10_100)).toMatch(/^1.%$/);
  });
});

describe("filtros de personas en la URL (entrada no confiable)", () => {
  it("ignora valores inválidos", () => {
    const { filters, page } = parsePeopleSearch({
      rol: "<script>",
      pagina: "-3",
      q: "x".repeat(200),
    });
    expect(filters).toEqual({ q: "", role: "", archived: false });
    expect(page).toBe(1);
  });

  it("arma la consulta de la API con los nombres del contrato", () => {
    const { query, filters, page } = parsePeopleSearch({
      q: " Ana ",
      rol: "owner",
      archivadas: "1",
      pagina: "2",
    });
    expect(apiPeopleQuery(query)).toBe("?q=Ana&role=owner&archived=true&page=2");
    expect(peopleHref(filters, page)).toBe(
      "/panel/gestion/personas?q=Ana&rol=owner&archivadas=1&pagina=2",
    );
    expect(hasPeopleFilters(filters)).toBe(true);
  });

  it("sin filtros no agrega nada", () => {
    const { query, filters } = parsePeopleSearch({});
    expect(apiPeopleQuery(query)).toBe("");
    expect(peopleHref(filters)).toBe("/panel/gestion/personas");
    expect(hasPeopleFilters(filters)).toBe(false);
  });
});

describe("búsqueda de inmuebles en la URL", () => {
  it("parsea, arma la consulta y el enlace", () => {
    const search = parsePropertiesSearch({ q: "belgrano", pagina: "3" });
    expect(search).toEqual({ q: "belgrano", page: 3 });
    expect(apiPropertiesQuery(search)).toBe("?q=belgrano&page=3");
    expect(propertiesHref(search, 2)).toBe("/panel/gestion/inmuebles?q=belgrano&pagina=2");
    expect(parsePropertiesSearch({ pagina: "0", q: ["", "x"] })).toEqual({ q: "", page: 1 });
  });
});

describe("persona", () => {
  it("estado: anonimizada manda sobre archivada", () => {
    expect(personState({ archivedAt: null, anonymizedAt: null })).toBe("active");
    expect(personState({ archivedAt: "2026-01-01T00:00:00.000Z", anonymizedAt: null })).toBe(
      "archived",
    );
    expect(
      personState({
        archivedAt: "2026-01-01T00:00:00.000Z",
        anonymizedAt: "2026-01-02T00:00:00.000Z",
      }),
    ).toBe("anonymized");
  });

  it("el CBU solo se ve si la API lo mandó (ausente para el agente, null si no está cargado)", () => {
    expect(canSeeBank({})).toBe(false);
    expect(canSeeBank({ cbu: null })).toBe(true);
    expect(canSeeBank({ cbu: "0170099220000067797370" })).toBe(true);
  });

  it("documento enmascarado con su tipo", () => {
    expect(maskedDocumentLabel("cuit", "••••5678")).toBe("CUIT ••••5678");
  });
});
