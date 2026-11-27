import { PersonDtoSchema, PersonSummaryDtoSchema, cbuCheckDigits } from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import type { PersonRow } from "../../db/repositories/management/people.repository.js";
import { canSeeSensitive, toPersonDto, toPersonSummaryDto } from "./people.mapper.js";
import { PersonDuplicateError, invalidPersonTransition } from "./people.errors.js";

const data20 = "01700990000001234567";
const { branch, account } = cbuCheckDigits(data20);
const CBU = `${data20.slice(0, 7)}${branch}${data20.slice(7)}${account}`;

const row: PersonRow = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "natural",
  name: "Marta Gómez",
  roles: ["lessee"],
  documentType: "dni",
  documentNumber: "30111222",
  emailNorm: "marta@example.com",
  phoneE164: "+5493434123456",
  address: "Calle Falsa 123",
  cbu: CBU,
  cbuAlias: "marta.alias.uno",
  contactId: null,
  archivedAt: null,
  anonymizedAt: null,
  createdAt: new Date("2026-11-01T10:00:00Z"),
  updatedAt: new Date("2026-11-02T10:00:00Z"),
};

describe("people.mapper · SEC-38", () => {
  it("solo owner y admin ven lo sensible", () => {
    expect(canSeeSensitive("owner")).toBe(true);
    expect(canSeeSensitive("admin")).toBe(true);
    expect(canSeeSensitive("agent")).toBe(false);
  });

  it("detalle para owner y admin: CBU, alias y documento completos (cumple el contrato)", () => {
    for (const role of ["owner", "admin"] as const) {
      const dto = PersonDtoSchema.parse(toPersonDto(row, role));
      expect(dto).toMatchObject({
        documentNumber: "30111222",
        cbu: CBU,
        cbuAlias: "marta.alias.uno",
      });
    }
  });

  it("detalle para el agente: sin las claves cbu ni cbuAlias y con el documento enmascarado", () => {
    const dto = toPersonDto(row, "agent");
    PersonDtoSchema.parse(dto);
    expect("cbu" in dto).toBe(false);
    expect("cbuAlias" in dto).toBe(false);
    expect(dto.documentNumber).toBe("••••1222");
    expect(JSON.stringify(dto)).not.toContain(CBU);
  });

  it("un CBU no cargado es `null` para owner (distinto de ausente para el agente)", () => {
    const dto = toPersonDto({ ...row, cbu: null, cbuAlias: null }, "owner");
    expect(dto.cbu).toBeNull();
    expect(toPersonSummaryDto({ ...row, cbu: null }, "owner").cbuMasked).toBeNull();
  });

  it("lista: CBU y documento enmascarados; el agente no recibe cbuMasked; nunca sale tenantId ni emailNorm", () => {
    const owner = PersonSummaryDtoSchema.parse(toPersonSummaryDto(row, "owner"));
    expect(owner.cbuMasked).toBe(`••••${CBU.slice(-4)}`);
    expect(owner.documentNumberMasked).toBe("••••1222");
    const agent = toPersonSummaryDto(row, "agent");
    expect("cbuMasked" in agent).toBe(false);
    expect(JSON.stringify([owner, agent])).not.toContain(CBU);
    for (const dto of [toPersonDto(row, "owner"), owner]) {
      expect(dto).not.toHaveProperty("tenantId");
      expect(dto).not.toHaveProperty("emailNorm");
      expect(dto).not.toHaveProperty("nameNorm");
    }
  });

  it("sin documento: documentNumber y documentNumberMasked son null", () => {
    const noDoc = { ...row, documentType: null, documentNumber: null };
    expect(toPersonDto(noDoc, "agent").documentNumber).toBeNull();
    expect(toPersonSummaryDto(noDoc, "owner").documentNumberMasked).toBeNull();
  });
});

describe("people.errors", () => {
  it("PERSON_DUPLICATE lleva el id existente y un mensaje sin datos personales", () => {
    const error = new PersonDuplicateError("22222222-2222-4222-8222-222222222222");
    expect(error).toMatchObject({ statusCode: 409, code: "PERSON_DUPLICATE" });
    expect(error.existingId).toBe("22222222-2222-4222-8222-222222222222");
  });

  it("toda transicion invalida es 409 INVALID_TRANSITION", () => {
    for (const reason of [
      "already_archived",
      "not_archived",
      "live_relations",
      "anonymized",
      "contact_anonymized",
    ] as const) {
      expect(invalidPersonTransition(reason)).toMatchObject({
        statusCode: 409,
        code: "INVALID_TRANSITION",
      });
    }
  });
});
