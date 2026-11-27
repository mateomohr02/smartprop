import { describe, expect, it } from "vitest";
import { collectKeys } from "../../collect-keys.fixtures.js";
import {
  CBU_ALIAS_PATTERN,
  ContactIdParamSchema,
  ManagedPropertyDtoSchema,
  MAX_OWNERS_PER_PROPERTY,
  PERSON_FINANCIAL_FIELDS,
  PersonCreateSchema,
  PersonDtoSchema,
  PersonDuplicateFailSchema,
  PersonFromContactSchema,
  PersonListQuerySchema,
  PersonSummaryDtoSchema,
  PersonUpdateSchema,
  PropertyOwnersDtoSchema,
  PropertyOwnersReplaceSchema,
  cbuCheckDigits,
  checkOwnerShares,
  isValidCbu,
  isValidCbuAlias,
  isValidCuit,
  isValidDni,
  maskCbu,
  maskSensitiveNumber,
  normalizeCbu,
  normalizeCuit,
  normalizeDni,
  normalizePersonDocument,
  ownerSharesMessage,
  sumShareBp,
  touchesPersonFinancialFields,
} from "../../index.js";

const U1 = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const U2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const U3 = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const NOW = "2026-11-27T12:00:00.000Z";

/**
 * Datos de prueba generados, no de personas reales: bancos 997 a 999 (no existen), cuentas de relleno y CUIT con
 * el dígito calculado a mano. Cada literal se verificó con el algoritmo del BCRA y el de la AFIP.
 */
const CBU_OK = "9990001800000123456784"; // 999 0001 [8] 0000012345678 [4]
const CBU_OK_2 = "9980123612345678901233";
const CBU_OK_3 = "9970002100000000000017";
const CUIT_PERSON = "20123456786";
const CUIT_COMPANY = "30701234568";

/** Implementación independiente del algoritmo del BCRA (otra forma de escribirlo) para generar CBU válidos. */
function buildCbu(bank: string, branch: string, account13: string): string {
  const mod10 = (digits: string, weights: number[]): number => {
    const sum = [...digits].reduce(
      (acc, d, i) => acc + Number(d) * weights[i % weights.length]!,
      0,
    );
    return (10 - (sum % 10)) % 10;
  };
  const block1 = bank + branch;
  const d1 = mod10(block1, [7, 1, 3, 9, 7, 1, 3]);
  const d2 = mod10(account13, [3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3]);
  return `${block1}${d1}${account13}${d2}`;
}

describe("DNI", () => {
  it("válido: de 6 a 8 dígitos, con o sin puntos", () => {
    expect(normalizeDni("30123456")).toBe("30123456");
    expect(normalizeDni("30.123.456")).toBe("30123456");
    expect(normalizeDni("5123456")).toBe("5123456");
    expect(normalizeDni("123456")).toBe("123456");
    expect(isValidDni("95 123 456")).toBe(true);
  });

  it("inválido: corto, largo, con cero inicial, con letras o no es texto", () => {
    expect(normalizeDni("12345")).toBeNull();
    expect(normalizeDni("123456789")).toBeNull();
    expect(normalizeDni("01234567")).toBeNull();
    expect(normalizeDni("3012345A")).toBeNull();
    expect(normalizeDni("")).toBeNull();
    expect(isValidDni(30123456)).toBe(false);
  });
});

describe("CUIT y CUIL", () => {
  it("válido: con o sin guiones, de persona o de empresa; devuelve 11 dígitos", () => {
    expect(normalizeCuit(CUIT_PERSON)).toBe(CUIT_PERSON);
    expect(normalizeCuit("20-12345678-6")).toBe(CUIT_PERSON);
    expect(normalizeCuit(CUIT_COMPANY)).toBe(CUIT_COMPANY);
    expect(isValidCuit("27-11111111-7")).toBe(true);
    expect(isValidCuit("30555555551")).toBe(true);
  });

  it("inválido: dígito verificador, prefijo, largo, letras y tipo", () => {
    expect(isValidCuit("20123456787")).toBe(false); // verificador equivocado
    expect(isValidCuit("11123456786")).toBe(false); // prefijo que no existe
    expect(isValidCuit("2012345678")).toBe(false); // 10 dígitos
    expect(isValidCuit("2012345678A")).toBe(false);
    expect(isValidCuit(20123456786)).toBe(false);
    expect(normalizeCuit("")).toBeNull();
  });
});

describe("CBU", () => {
  it("válido: los literales y 200 CBU generados con una implementación independiente", () => {
    expect(isValidCbu(CBU_OK)).toBe(true);
    expect(isValidCbu(CBU_OK_2)).toBe(true);
    expect(isValidCbu(CBU_OK_3)).toBe(true);
    for (let i = 0; i < 200; i++) {
      const account = String(i * 7_919_113_377)
        .padStart(13, "0")
        .slice(-13);
      const cbu = buildCbu(String(900 + (i % 99)), String(1000 + (i % 8999)).slice(-4), account);
      expect(cbu).toHaveLength(22);
      expect(isValidCbu(cbu)).toBe(true);
    }
  });

  it("acepta espacios y guiones al escribirlo y devuelve solo dígitos", () => {
    expect(normalizeCbu("99900018 00000123456784")).toBe(CBU_OK);
    expect(normalizeCbu("9990001-8-0000012345678-4")).toBe(CBU_OK);
  });

  it("inválido: dígito verificador de cada bloque, largo, letras y tipo", () => {
    expect(isValidCbu("9990001900000123456784")).toBe(false); // verificador 1 equivocado
    expect(isValidCbu("9990001800000123456785")).toBe(false); // verificador 2 equivocado
    expect(isValidCbu("9990001800000123456783")).toBe(false);
    expect(isValidCbu("999000180000012345678")).toBe(false); // 21 dígitos
    expect(isValidCbu("99900018000001234567849")).toBe(false); // 23 dígitos
    expect(isValidCbu("999000180000012345678A")).toBe(false);
    expect(isValidCbu("")).toBe(false);
    expect(isValidCbu(Number(CBU_OK))).toBe(false); // un número no es un texto (y pierde dígitos)
  });

  it("un cambio de un solo dígito en cualquier posición de datos lo invalida", () => {
    for (let i = 0; i < CBU_OK.length; i++) {
      const digit = Number(CBU_OK[i]);
      const mutated = CBU_OK.slice(0, i) + String((digit + 1) % 10) + CBU_OK.slice(i + 1);
      expect(isValidCbu(mutated)).toBe(false);
    }
  });

  it("cbuCheckDigits devuelve los dos verificadores y lanza si no son 20 dígitos", () => {
    expect(cbuCheckDigits("99900010000012345678")).toEqual({ branch: 8, account: 4 });
    expect(() => cbuCheckDigits("123")).toThrow(RangeError);
  });

  it("alias: de 6 a 20 caracteres con letras, números, punto y guion", () => {
    expect(isValidCbuAlias("casa.alquiler")).toBe(true);
    expect(isValidCbuAlias("MI-ALIAS.01")).toBe(true);
    expect(isValidCbuAlias("abcde")).toBe(false); // 5
    expect(isValidCbuAlias("a".repeat(21))).toBe(false);
    expect(isValidCbuAlias("con espacio")).toBe(false);
    expect(isValidCbuAlias("símbolo$")).toBe(false);
    expect(CBU_ALIAS_PATTERN.test("abcdef")).toBe(true);
  });
});

describe("normalizePersonDocument y enmascarado", () => {
  it("cada tipo normaliza a la forma que se guarda", () => {
    expect(normalizePersonDocument("dni", "30.123.456")).toEqual({ ok: true, value: "30123456" });
    expect(normalizePersonDocument("cuit", "30-70123456-8")).toEqual({
      ok: true,
      value: CUIT_COMPANY,
    });
    expect(normalizePersonDocument("cuil", "20-12345678-6")).toEqual({
      ok: true,
      value: CUIT_PERSON,
    });
    expect(normalizePersonDocument("passport", "aaa 123456")).toEqual({
      ok: true,
      value: "AAA123456",
    });
    expect(normalizePersonDocument("other", "x-12/3")).toEqual({ ok: true, value: "X-12/3" });
  });

  it("rechaza con un mensaje en español", () => {
    expect(normalizePersonDocument("dni", "123")).toEqual({
      ok: false,
      message: "El DNI debe tener entre 6 y 8 dígitos",
    });
    expect(normalizePersonDocument("cuit", "20123456787")).toEqual({
      ok: false,
      message: "El CUIT no es válido",
    });
    expect(normalizePersonDocument("cuil", "20123456787")).toEqual({
      ok: false,
      message: "El CUIL no es válido",
    });
    expect(normalizePersonDocument("passport", "ab").ok).toBe(false);
    expect(normalizePersonDocument("other", "con$simbolo").ok).toBe(false);
  });

  it("el CBU se enmascara con los últimos 4 dígitos", () => {
    expect(maskCbu(CBU_OK)).toBe("••••6784");
    expect(maskSensitiveNumber("30123456")).toBe("••••3456");
    expect(maskSensitiveNumber("1234")).toBe("••••");
    expect(maskSensitiveNumber("")).toBe("••••");
    expect(maskCbu(CBU_OK)).not.toContain(CBU_OK.slice(0, 18));
  });
});

describe("propietarios (suma 10000 bp)", () => {
  const owners = (...shares: number[]) =>
    shares.map((shareBp, i) => ({ personId: `p${i}`, shareBp }));

  it("válido: uno al 100 % y varios que suman 10000", () => {
    expect(checkOwnerShares(owners(10000))).toBeNull();
    expect(checkOwnerShares(owners(6000, 4000))).toBeNull();
    expect(checkOwnerShares(owners(3333, 3333, 3334))).toBeNull();
    expect(sumShareBp(owners(6000, 4000))).toBe(10000);
  });

  it("inválido: vacío, suma distinta, repetido y demasiados", () => {
    expect(checkOwnerShares([])).toBe("empty");
    expect(checkOwnerShares(owners(5000, 4999))).toBe("sum_mismatch");
    expect(checkOwnerShares(owners(6000, 4001))).toBe("sum_mismatch");
    expect(
      checkOwnerShares([
        { personId: "a", shareBp: 5000 },
        { personId: "a", shareBp: 5000 },
      ]),
    ).toBe("duplicate_person");
    const many = Array.from({ length: MAX_OWNERS_PER_PROPERTY + 1 }, (_, i) => ({
      personId: `p${i}`,
      shareBp: 1,
    }));
    expect(checkOwnerShares(many)).toBe("too_many");
    expect(ownerSharesMessage("sum_mismatch")).toBe(
      "Los porcentajes de los propietarios deben sumar exactamente 100 %",
    );
  });

  it("PropertyOwnersReplaceSchema: válido, y el problema viaja con el código OWNER_SHARES_INVALID", () => {
    expect(
      PropertyOwnersReplaceSchema.safeParse({
        owners: [
          { personId: U1, shareBp: 7000 },
          { personId: U2, shareBp: 3000 },
        ],
      }).success,
    ).toBe(true);

    const bad = PropertyOwnersReplaceSchema.safeParse({
      owners: [
        { personId: U1, shareBp: 7000 },
        { personId: U2, shareBp: 2000 },
      ],
    });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      const issue = bad.error.issues[0]!;
      expect(issue.message).toBe(
        "Los porcentajes de los propietarios deben sumar exactamente 100 %",
      );
      expect(issue.path).toEqual(["owners"]);
      expect((issue as unknown as { params: { code: string } }).params.code).toBe(
        "OWNER_SHARES_INVALID",
      );
    }
  });

  it("PropertyOwnersReplaceSchema: un porcentaje de 0, de más de 100 % o decimal no entra", () => {
    for (const shareBp of [0, 10001, 33.3, -1]) {
      expect(
        PropertyOwnersReplaceSchema.safeParse({ owners: [{ personId: U1, shareBp }] }).success,
      ).toBe(false);
    }
    expect(PropertyOwnersReplaceSchema.safeParse({ owners: [] }).success).toBe(false);
    expect(
      PropertyOwnersReplaceSchema.safeParse({ owners: [{ personId: "no-uuid", shareBp: 10000 }] })
        .success,
    ).toBe(false);
  });
});

describe("PersonCreateSchema", () => {
  const minimal = { kind: "natural", name: "  Ana Prueba  ", roles: ["lessee"] };

  it("válido mínimo: recorta el nombre y no exige documento ni contacto", () => {
    const parsed = PersonCreateSchema.parse(minimal);
    expect(parsed.name).toBe("Ana Prueba");
    expect(parsed.roles).toEqual(["lessee"]);
    expect(parsed.documentNumber).toBeUndefined();
  });

  it("válido completo: normaliza documento, email, teléfono y CBU", () => {
    const parsed = PersonCreateSchema.parse({
      kind: "legal",
      name: "Prueba SA",
      roles: ["owner", "supplier"],
      documentType: "cuit",
      documentNumber: "30-70123456-8",
      email: "  Contacto@Prueba.TEST ",
      phone: "+54 9 343 412-3456",
      address: "Calle Falsa 123",
      cbu: "99900018 00000123456784",
      cbuAlias: "prueba.sa.alq",
    });
    expect(parsed.documentNumber).toBe(CUIT_COMPANY);
    expect(parsed.email).toBe("contacto@prueba.test");
    expect(parsed.phone).toBe("+5493434123456");
    expect(parsed.cbu).toBe(CBU_OK);
    expect(parsed.cbuAlias).toBe("prueba.sa.alq");
  });

  it("los textos opcionales vacíos de un formulario cuentan como no indicados", () => {
    const parsed = PersonCreateSchema.parse({
      ...minimal,
      documentType: "",
      documentNumber: "",
      email: "",
      phone: "  ",
      address: "",
      cbu: "",
      cbuAlias: "",
    });
    expect(parsed.email).toBeUndefined();
    expect(parsed.documentType).toBeUndefined();
    expect(parsed.cbu).toBeUndefined();
  });

  it("inválido: nombre vacío, largo o con caracteres de control", () => {
    expect(PersonCreateSchema.safeParse({ ...minimal, name: "   " }).success).toBe(false);
    expect(PersonCreateSchema.safeParse({ ...minimal, name: "a".repeat(161) }).success).toBe(false);
    expect(PersonCreateSchema.safeParse({ ...minimal, name: "Ana\u0000" }).success).toBe(false);
    expect(PersonCreateSchema.safeParse({ ...minimal, name: "a".repeat(160) }).success).toBe(true);
  });

  it("inválido: roles vacíos, repetidos o desconocidos", () => {
    expect(PersonCreateSchema.safeParse({ ...minimal, roles: [] }).success).toBe(false);
    expect(PersonCreateSchema.safeParse({ ...minimal, roles: ["owner", "owner"] }).success).toBe(
      false,
    );
    expect(PersonCreateSchema.safeParse({ ...minimal, roles: ["admin"] }).success).toBe(false);
    expect(PersonCreateSchema.safeParse({ kind: "natural", name: "Ana" }).success).toBe(false);
  });

  it("inválido: el tipo y el número de documento van juntos", () => {
    const onlyType = PersonCreateSchema.safeParse({ ...minimal, documentType: "dni" });
    expect(onlyType.success).toBe(false);
    if (!onlyType.success) {
      expect(onlyType.error.issues[0]?.path).toEqual(["documentNumber"]);
      expect(onlyType.error.issues[0]?.message).toBe(
        "Indicá el tipo y el número de documento juntos",
      );
    }
    const onlyNumber = PersonCreateSchema.safeParse({ ...minimal, documentNumber: "30123456" });
    expect(onlyNumber.success).toBe(false);
    if (!onlyNumber.success) expect(onlyNumber.error.issues[0]?.path).toEqual(["documentType"]);
  });

  it("inválido: documento que no corresponde a su tipo", () => {
    const badCuit = PersonCreateSchema.safeParse({
      ...minimal,
      documentType: "cuit",
      documentNumber: "20123456787",
    });
    expect(badCuit.success).toBe(false);
    if (!badCuit.success) {
      expect(badCuit.error.issues[0]?.path).toEqual(["documentNumber"]);
      expect(badCuit.error.issues[0]?.message).toBe("El CUIT no es válido");
    }
    expect(
      PersonCreateSchema.safeParse({ ...minimal, documentType: "dni", documentNumber: "12" })
        .success,
    ).toBe(false);
  });

  it("inválido: CBU, alias, email y teléfono", () => {
    const badCbu = PersonCreateSchema.safeParse({ ...minimal, cbu: "9990001800000123456785" });
    expect(badCbu.success).toBe(false);
    if (!badCbu.success) {
      expect(badCbu.error.issues[0]?.message).toBe(
        "El CBU no es válido: debe tener 22 dígitos con sus dígitos verificadores",
      );
    }
    expect(PersonCreateSchema.safeParse({ ...minimal, cbuAlias: "corto" }).success).toBe(false);
    expect(PersonCreateSchema.safeParse({ ...minimal, email: "no-es-email" }).success).toBe(false);
    expect(PersonCreateSchema.safeParse({ ...minimal, phone: "abc" }).success).toBe(false);
  });
});

describe("PersonUpdateSchema", () => {
  it("válido: edición parcial de un solo campo", () => {
    expect(PersonUpdateSchema.parse({ name: " Nuevo Nombre " })).toEqual({
      name: "Nuevo Nombre",
    });
  });

  it("válido: null y texto vacío borran los campos opcionales; el par de documento se borra junto", () => {
    const parsed = PersonUpdateSchema.parse({
      documentType: null,
      documentNumber: null,
      email: "",
      phone: null,
      address: null,
      cbu: null,
      cbuAlias: "",
    });
    expect(parsed).toEqual({
      documentType: null,
      documentNumber: null,
      email: null,
      phone: null,
      address: null,
      cbu: null,
      cbuAlias: null,
    });
  });

  it("válido: cambia el documento y lo normaliza", () => {
    const parsed = PersonUpdateSchema.parse({ documentType: "dni", documentNumber: "30.123.456" });
    expect(parsed.documentNumber).toBe("30123456");
  });

  it("inválido: sin ningún campo", () => {
    const empty = PersonUpdateSchema.safeParse({});
    expect(empty.success).toBe(false);
    if (!empty.success) {
      expect(empty.error.issues[0]?.message).toBe("Indicá al menos un dato para modificar");
    }
  });

  it("inválido: documento a medias, número inválido para su tipo, roles vacíos", () => {
    expect(PersonUpdateSchema.safeParse({ documentType: "dni" }).success).toBe(false);
    expect(PersonUpdateSchema.safeParse({ documentNumber: "30123456" }).success).toBe(false);
    expect(
      PersonUpdateSchema.safeParse({ documentType: "dni", documentNumber: null }).success,
    ).toBe(false);
    expect(
      PersonUpdateSchema.safeParse({ documentType: "cuil", documentNumber: "20123456787" }).success,
    ).toBe(false);
    expect(PersonUpdateSchema.safeParse({ roles: [] }).success).toBe(false);
    expect(PersonUpdateSchema.safeParse({ name: "" }).success).toBe(false);
  });

  it("no admite cambiar contactId ni las marcas de archivo (se descartan)", () => {
    const parsed = PersonUpdateSchema.parse({ name: "Ana", contactId: U1, archivedAt: NOW });
    expect(parsed).toEqual({ name: "Ana" });
  });
});

describe("campos financieros (SEC-38)", () => {
  it("lista los campos que un agent no carga", () => {
    expect([...PERSON_FINANCIAL_FIELDS]).toEqual(["cbu", "cbuAlias"]);
  });

  it("detecta si un cuerpo los trae, incluso con null (que borraría el dato)", () => {
    expect(touchesPersonFinancialFields({ name: "Ana" })).toBe(false);
    expect(touchesPersonFinancialFields({ cbu: CBU_OK })).toBe(true);
    expect(touchesPersonFinancialFields({ cbuAlias: "mi.alias.1" })).toBe(true);
    expect(touchesPersonFinancialFields({ cbu: null })).toBe(true);
    expect(touchesPersonFinancialFields({ cbu: undefined })).toBe(false);
  });
});

describe("PersonFromContactSchema y parámetros", () => {
  it("válido: la clase es persona física por defecto", () => {
    const parsed = PersonFromContactSchema.parse({ roles: ["lessee"] });
    expect(parsed.kind).toBe("natural");
    expect(
      PersonFromContactSchema.safeParse({
        roles: ["owner"],
        documentType: "dni",
        documentNumber: "30.123.456",
      }).success,
    ).toBe(true);
  });

  it("no toma nombre, email ni teléfono del cuerpo (los copia la API del contacto)", () => {
    const parsed = PersonFromContactSchema.parse({
      roles: ["lessee"],
      name: "Otro",
      email: "x@y.test",
      phone: "+5493434123456",
    });
    expect(parsed).not.toHaveProperty("name");
    expect(parsed).not.toHaveProperty("email");
    expect(parsed).not.toHaveProperty("phone");
  });

  it("inválido: sin roles; el contacto debe ser un UUID", () => {
    expect(PersonFromContactSchema.safeParse({}).success).toBe(false);
    expect(ContactIdParamSchema.safeParse({ contactId: U1 }).success).toBe(true);
    expect(ContactIdParamSchema.safeParse({ contactId: "abc" }).success).toBe(false);
  });
});

describe("PersonListQuerySchema", () => {
  it("válido: aplica los valores por defecto y convierte el filtro de archivadas", () => {
    const parsed = PersonListQuerySchema.parse({ q: "  perez ", role: "owner", archived: "true" });
    expect(parsed.q).toBe("perez");
    expect(parsed.archived).toBe(true);
    expect(parsed.page).toBe(1);
    expect(parsed.pageSize).toBe(20);
  });

  it("inválido: rol desconocido, filtro que no es booleano y página 0", () => {
    expect(PersonListQuerySchema.safeParse({ role: "boss" }).success).toBe(false);
    expect(PersonListQuerySchema.safeParse({ archived: "yes" }).success).toBe(false);
    expect(PersonListQuerySchema.safeParse({ page: "0" }).success).toBe(false);
  });
});

describe("DTOs de personas", () => {
  const summary = {
    id: U1,
    kind: "natural",
    name: "Ana Prueba",
    roles: ["lessee"],
    documentType: "dni",
    documentNumberMasked: "••••3456",
    cbuMasked: "••••6784",
    archivedAt: null,
    anonymizedAt: null,
  };
  const detail = {
    id: U1,
    kind: "natural",
    name: "Ana Prueba",
    roles: ["lessee", "owner"],
    documentType: "dni",
    documentNumber: "30123456",
    email: "ana@prueba.test",
    phone: "+5493434123456",
    address: "Calle Falsa 123",
    cbu: CBU_OK,
    cbuAlias: "ana.alquileres",
    contactId: null,
    archivedAt: null,
    anonymizedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
  };

  it("la lista lleva el CBU enmascarado y el documento enmascarado, nunca completos", () => {
    const parsed = PersonSummaryDtoSchema.parse(summary);
    expect(JSON.stringify(parsed)).not.toContain(CBU_OK);
    expect(JSON.stringify(parsed)).not.toContain("30123456");
    const keys = collectKeys(PersonSummaryDtoSchema);
    expect(keys).not.toContain("cbu");
    expect(keys).not.toContain("cbuAlias");
    expect(keys).not.toContain("documentNumber");
    expect(keys).not.toContain("tenantId");
  });

  it("para un agent el CBU no viaja: el campo está ausente y el DTO sigue siendo válido", () => {
    const { cbuMasked: _omit, ...forAgent } = summary;
    void _omit;
    const parsed = PersonSummaryDtoSchema.parse(forAgent);
    expect(parsed).not.toHaveProperty("cbuMasked");
    const { cbu: _c, cbuAlias: _a, ...detailForAgent } = detail;
    void _c;
    void _a;
    const detailParsed = PersonDtoSchema.parse(detailForAgent);
    expect(detailParsed).not.toHaveProperty("cbu");
    expect(detailParsed).not.toHaveProperty("cbuAlias");
  });

  it("el detalle devuelve el CBU completo a quien corresponde; null significa «no cargado»", () => {
    expect(PersonDtoSchema.parse(detail).cbu).toBe(CBU_OK);
    expect(PersonDtoSchema.parse({ ...detail, cbu: null, cbuAlias: null }).cbu).toBeNull();
  });

  it("una persona anonimizada es válida y no lleva datos", () => {
    const anonymized = PersonDtoSchema.parse({
      ...detail,
      name: "Persona anonimizada",
      documentType: null,
      documentNumber: null,
      email: null,
      phone: null,
      address: null,
      cbu: null,
      cbuAlias: null,
      anonymizedAt: NOW,
    });
    expect(anonymized.anonymizedAt).toBe(NOW);
  });

  it("inválido: teléfono que no es E.164, clase desconocida, fecha sin formato", () => {
    expect(PersonDtoSchema.safeParse({ ...detail, phone: "343 4123456" }).success).toBe(false);
    expect(PersonDtoSchema.safeParse({ ...detail, kind: "company" }).success).toBe(false);
    expect(PersonDtoSchema.safeParse({ ...detail, createdAt: "ayer" }).success).toBe(false);
  });

  it("ningún DTO de personas expone tenantId, nameNorm ni emailNorm", () => {
    for (const schema of [
      PersonSummaryDtoSchema,
      PersonDtoSchema,
      PropertyOwnersDtoSchema,
      ManagedPropertyDtoSchema,
    ]) {
      const keys = collectKeys(schema);
      expect(keys).not.toContain("tenantId");
      expect(keys).not.toContain("nameNorm");
      expect(keys).not.toContain("emailNorm");
    }
  });

  it("titulares de un inmueble y fila de inmuebles administrados", () => {
    const owners = [
      { person: { id: U1, name: "Ana Prueba" }, shareBp: 6000 },
      { person: { id: U2, name: "Beto Prueba" }, shareBp: 4000 },
    ];
    expect(
      PropertyOwnersDtoSchema.safeParse({ propertyId: U3, owners, totalBp: 10000 }).success,
    ).toBe(true);
    expect(
      PropertyOwnersDtoSchema.safeParse({ propertyId: U3, owners: [], totalBp: 0 }).success,
    ).toBe(true);
    expect(
      PropertyOwnersDtoSchema.safeParse({ propertyId: U3, owners, totalBp: 10001 }).success,
    ).toBe(false);

    const managed = {
      propertyId: U3,
      propertyType: { id: U1, name: "Departamento", slug: "departamento" },
      address: "Calle Falsa 123",
      locality: { id: U2, name: "Paraná" },
      owners,
      totalBp: 10000,
      activeContract: {
        id: U1,
        number: 3,
        lessee: { id: U2, name: "Caro Prueba" },
        endDate: "2028-05-31",
      },
    };
    expect(ManagedPropertyDtoSchema.safeParse(managed).success).toBe(true);
    expect(ManagedPropertyDtoSchema.safeParse({ ...managed, activeContract: null }).success).toBe(
      true,
    );
    expect(
      ManagedPropertyDtoSchema.safeParse({
        ...managed,
        activeContract: { ...managed.activeContract, number: 0 },
      }).success,
    ).toBe(false);
  });

  it("PERSON_DUPLICATE lleva el id de la persona existente", () => {
    const fail = {
      status: "fail",
      message: "Ya existe una persona con ese documento",
      code: "PERSON_DUPLICATE",
      existingId: U1,
    };
    expect(PersonDuplicateFailSchema.safeParse(fail).success).toBe(true);
    expect(PersonDuplicateFailSchema.safeParse({ ...fail, existingId: undefined }).success).toBe(
      false,
    );
    expect(PersonDuplicateFailSchema.safeParse({ ...fail, code: "NOT_FOUND" }).success).toBe(false);
  });
});
