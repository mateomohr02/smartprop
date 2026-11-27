import { describe, expect, it } from "vitest";
import { collectKeys } from "../../collect-keys.fixtures.js";
import {
  DEFAULT_DOCUMENT_FILE_NAME,
  DOCUMENT_DELETED_RETENTION_DAYS,
  DOCUMENT_FILE_NAME_MAX,
  DOCUMENT_LINK_TTL_SECONDS,
  DOCUMENT_MIME_TYPES,
  DocumentDtoSchema,
  DocumentListDtoSchema,
  DocumentListQuerySchema,
  DocumentUploadFieldsSchema,
  MAX_DOCUMENT_BYTES,
  SignedLinkDtoSchema,
  checkDocumentFile,
  documentStorageKey,
  isDocumentStorageKeyOf,
  parseDocumentStorageKey,
  sanitizeDocumentFileName,
  sniffDocumentMime,
} from "../../index.js";

const T1 = "3f2b8c1e-5a4d-4c6b-9e7f-1a2b3c4d5e6f";
const T2 = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const D1 = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const NOW = "2026-11-27T12:00:00.000Z";

const PDF = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("límites (modelo-datos §8.3.8)", () => {
  it("10 MB de tope, enlace de 5 minutos y plazos del barrido", () => {
    expect(MAX_DOCUMENT_BYTES).toBe(10_485_760);
    expect(DOCUMENT_LINK_TTL_SECONDS).toBe(300);
    expect(DOCUMENT_DELETED_RETENTION_DAYS).toBe(7);
    expect(DOCUMENT_FILE_NAME_MAX).toBe(120);
    expect([...DOCUMENT_MIME_TYPES]).toEqual(["application/pdf", "image/jpeg", "image/png"]);
  });
});

describe("tipo por los primeros bytes (SEC-26)", () => {
  it("válido: reconoce PDF, JPEG y PNG por su contenido", () => {
    expect(sniffDocumentMime(PDF)).toBe("application/pdf");
    expect(sniffDocumentMime(JPEG)).toBe("image/jpeg");
    expect(sniffDocumentMime(PNG)).toBe("image/png");
  });

  it("inválido: ejecutables, HTML, ZIP, texto, vacío y firmas incompletas", () => {
    const text = (s: string) => new TextEncoder().encode(s);
    expect(sniffDocumentMime(text("<html><script>alert(1)</script>"))).toBeNull();
    expect(sniffDocumentMime(text("MZ\x90\x00"))).toBeNull(); // .exe
    expect(sniffDocumentMime(Uint8Array.from([0x50, 0x4b, 0x03, 0x04]))).toBeNull(); // zip / docx
    expect(sniffDocumentMime(text("%PDF"))).toBeNull(); // firma de PDF cortada (falta el guion)
    expect(sniffDocumentMime(Uint8Array.from([0xff, 0xd8]))).toBeNull();
    expect(sniffDocumentMime(new Uint8Array())).toBeNull();
    expect(sniffDocumentMime(text("GIF89a"))).toBeNull();
  });

  it("la firma debe estar al principio: un PDF dentro de otro archivo no cuenta", () => {
    expect(sniffDocumentMime(Uint8Array.from([0x20, ...PDF]))).toBeNull();
  });

  it("checkDocumentFile: ok con el tipo real; 422 por tipo; 413 por tamaño (el tamaño se juzga primero)", () => {
    expect(checkDocumentFile(PDF)).toEqual({ ok: true, mimeType: "application/pdf" });
    expect(checkDocumentFile(new TextEncoder().encode("hola"))).toEqual({
      ok: false,
      code: "DOCUMENT_TYPE_NOT_ALLOWED",
    });
    expect(checkDocumentFile(new Uint8Array())).toEqual({
      ok: false,
      code: "DOCUMENT_TYPE_NOT_ALLOWED",
    });

    const exactly = new Uint8Array(MAX_DOCUMENT_BYTES);
    exactly.set(PDF);
    expect(checkDocumentFile(exactly)).toEqual({ ok: true, mimeType: "application/pdf" });

    const tooBig = new Uint8Array(MAX_DOCUMENT_BYTES + 1);
    tooBig.set(PDF);
    expect(checkDocumentFile(tooBig)).toEqual({ ok: false, code: "DOCUMENT_TOO_LARGE" });
    expect(checkDocumentFile(new Uint8Array(MAX_DOCUMENT_BYTES + 1))).toEqual({
      ok: false,
      code: "DOCUMENT_TOO_LARGE",
    });
  });
});

describe("nombre de archivo saneado (SEC-26)", () => {
  it("válido: un nombre normal no cambia", () => {
    expect(sanitizeDocumentFileName("Contrato firmado 2026.pdf")).toBe("Contrato firmado 2026.pdf");
    expect(sanitizeDocumentFileName("DNI frente.JPG")).toBe("DNI frente.JPG");
  });

  it("nunca deja barras, `..` ni caracteres de control, aunque se los mande", () => {
    const hostile = [
      "../../etc/passwd",
      "..\\..\\windows\\system32",
      "a/b\\c.pdf",
      "nombre\u0000.pdf",
      "salto\r\nde linea.pdf",
      "....//....//x",
      "factura\u202Egpj.exe",
      "oculto\u200B.pdf",
      "\u007F\u0085.png",
    ];
    for (const raw of hostile) {
      const name = sanitizeDocumentFileName(raw);
      expect(name).not.toMatch(/[/\\]/);
      expect(name).not.toContain("..");
      // eslint-disable-next-line no-control-regex
      expect(name).not.toMatch(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E]/);
      expect(name.length).toBeGreaterThan(0);
      expect(name.length).toBeLessThanOrEqual(DOCUMENT_FILE_NAME_MAX);
    }
    expect(sanitizeDocumentFileName("../../etc/passwd")).toBe("_._etc_passwd");
    expect(sanitizeDocumentFileName("a/b\\c.pdf")).toBe("a_b_c.pdf");
  });

  it("sin punto inicial ni final y nunca vacío", () => {
    expect(sanitizeDocumentFileName(".htaccess")).toBe("htaccess");
    expect(sanitizeDocumentFileName("archivo.")).toBe("archivo");
    expect(sanitizeDocumentFileName("   ")).toBe(DEFAULT_DOCUMENT_FILE_NAME);
    expect(sanitizeDocumentFileName("...")).toBe(DEFAULT_DOCUMENT_FILE_NAME);
    expect(sanitizeDocumentFileName("")).toBe(DEFAULT_DOCUMENT_FILE_NAME);
  });

  it("recorta a 120 caracteres conservando la extensión", () => {
    const long = `${"a".repeat(200)}.pdf`;
    const name = sanitizeDocumentFileName(long);
    expect(name).toHaveLength(DOCUMENT_FILE_NAME_MAX);
    expect(name.endsWith(".pdf")).toBe(true);
    expect(sanitizeDocumentFileName("b".repeat(300))).toHaveLength(DOCUMENT_FILE_NAME_MAX);
    expect(sanitizeDocumentFileName("a".repeat(DOCUMENT_FILE_NAME_MAX))).toHaveLength(
      DOCUMENT_FILE_NAME_MAX,
    );
  });

  it("lanza si no es un texto", () => {
    expect(() => sanitizeDocumentFileName(42 as unknown as string)).toThrow(TypeError);
  });
});

describe("clave del objeto en R2 (SEC-25, SEC-39)", () => {
  it("válido: tenants/<tenantId>/documents/<id>", () => {
    expect(documentStorageKey(T1, D1)).toBe(`tenants/${T1}/documents/${D1}`);
    expect(parseDocumentStorageKey(`tenants/${T1}/documents/${D1}`)).toEqual({
      tenantId: T1,
      documentId: D1,
    });
    expect(isDocumentStorageKeyOf(documentStorageKey(T1, D1), T1, D1)).toBe(true);
  });

  it("pasa a minúsculas, como lo escribe Postgres", () => {
    expect(documentStorageKey(T1.toUpperCase(), D1.toUpperCase())).toBe(
      `tenants/${T1}/documents/${D1}`,
    );
  });

  it("inválido: lanza si un id no es un UUID (no se arma una clave con texto libre)", () => {
    expect(() => documentStorageKey("../otro", D1)).toThrow();
    expect(() => documentStorageKey(T1, "x/../y")).toThrow();
    expect(() => documentStorageKey(T1, "")).toThrow();
  });

  it("una clave de otro tenant o con otra forma no pasa", () => {
    expect(isDocumentStorageKeyOf(documentStorageKey(T2, D1), T1, D1)).toBe(false);
    expect(isDocumentStorageKeyOf(documentStorageKey(T1, D1), T1, T2)).toBe(false);
    for (const key of [
      `tenants/${T1}/documents/${D1}/extra`,
      `tenants/${T1}/documents/../${D1}`,
      `/tenants/${T1}/documents/${D1}`,
      `tenants/${T1}/receipts/${D1}`,
      `tenants/${T1}/documents/`,
      `tenants/${T1}/documents/${D1}.pdf`,
      `tenants/${T1.toUpperCase()}/documents/${D1}`,
      "",
    ]) {
      expect(parseDocumentStorageKey(key)).toBeNull();
      expect(isDocumentStorageKeyOf(key, T1, D1)).toBe(false);
    }
  });
});

describe("campos de la subida y de la consulta", () => {
  it("válido: clase, objeto y su id; el objeto polimórfico", () => {
    expect(
      DocumentUploadFieldsSchema.safeParse({
        kind: "contract",
        ownerType: "lease_contract",
        ownerId: D1,
      }).success,
    ).toBe(true);
    expect(DocumentListQuerySchema.safeParse({ ownerType: "person", ownerId: D1 }).success).toBe(
      true,
    );
  });

  it("inválido: clase u objeto desconocidos, id que no es UUID y campos que faltan", () => {
    expect(
      DocumentUploadFieldsSchema.safeParse({ kind: "photo", ownerType: "person", ownerId: D1 })
        .success,
    ).toBe(false);
    expect(
      DocumentUploadFieldsSchema.safeParse({ kind: "other", ownerType: "tenant", ownerId: D1 })
        .success,
    ).toBe(false);
    expect(
      DocumentUploadFieldsSchema.safeParse({ kind: "other", ownerType: "person", ownerId: "x" })
        .success,
    ).toBe(false);
    expect(DocumentListQuerySchema.safeParse({ ownerType: "person" }).success).toBe(false);
  });

  it("ninguna ruta acepta una clave de objeto del cliente (se descarta)", () => {
    const parsed = DocumentUploadFieldsSchema.parse({
      kind: "other",
      ownerType: "person",
      ownerId: D1,
      storageKey: `tenants/${T2}/documents/${D1}`,
      tenantId: T2,
    });
    expect(parsed).not.toHaveProperty("storageKey");
    expect(parsed).not.toHaveProperty("tenantId");
  });
});

describe("DTOs de documentos", () => {
  const dto = {
    id: D1,
    kind: "contract",
    ownerType: "lease_contract",
    ownerId: T1,
    fileName: "Contrato.pdf",
    mimeType: "application/pdf",
    sizeBytes: 204_800,
    status: "available",
    uploadedBy: T2,
    createdAt: NOW,
  };

  it("válido: un documento disponible y uno generado por el sistema (sin usuario)", () => {
    expect(DocumentDtoSchema.safeParse(dto).success).toBe(true);
    expect(DocumentDtoSchema.safeParse({ ...dto, uploadedBy: null, kind: "receipt" }).success).toBe(
      true,
    );
    expect(DocumentListDtoSchema.safeParse([dto, dto]).success).toBe(true);
    expect(DocumentListDtoSchema.safeParse([]).success).toBe(true);
  });

  it("inválido: tipo de archivo no admitido, tamaño sobre el tope, estado desconocido", () => {
    expect(DocumentDtoSchema.safeParse({ ...dto, mimeType: "text/html" }).success).toBe(false);
    expect(DocumentDtoSchema.safeParse({ ...dto, sizeBytes: MAX_DOCUMENT_BYTES + 1 }).success).toBe(
      false,
    );
    expect(DocumentDtoSchema.safeParse({ ...dto, sizeBytes: -1 }).success).toBe(false);
    expect(DocumentDtoSchema.safeParse({ ...dto, status: "archived" }).success).toBe(false);
    expect(DocumentDtoSchema.safeParse({ ...dto, fileName: "" }).success).toBe(false);
  });

  it("SEC-39: ninguna respuesta lleva la clave del objeto, el bucket ni el tenant", () => {
    const keys = [...collectKeys(DocumentDtoSchema), ...collectKeys(SignedLinkDtoSchema)];
    for (const forbidden of ["storageKey", "key", "bucket", "tenantId", "sha256"]) {
      expect(keys).not.toContain(forbidden);
    }
    const parsed = DocumentDtoSchema.parse({
      ...dto,
      storageKey: `tenants/${T1}/documents/${D1}`,
      tenantId: T1,
    });
    expect(parsed).not.toHaveProperty("storageKey");
    expect(parsed).not.toHaveProperty("tenantId");
  });

  it("enlace firmado: URL y vencimiento; sin ninguno de los dos no es válido", () => {
    expect(
      SignedLinkDtoSchema.safeParse({ url: "https://fake-r2.test/obj?sig=abc", expiresAt: NOW })
        .success,
    ).toBe(true);
    expect(SignedLinkDtoSchema.safeParse({ url: "no es url", expiresAt: NOW }).success).toBe(false);
    // Solo https: ni http ni otros esquemas.
    for (const url of ["http://fake-r2.test/x", "ftp://fake-r2.test/x", "javascript:alert(1)"]) {
      expect(SignedLinkDtoSchema.safeParse({ url, expiresAt: NOW }).success, url).toBe(false);
    }
    expect(SignedLinkDtoSchema.safeParse({ url: "https://fake-r2.test/x" }).success).toBe(false);
    expect(
      SignedLinkDtoSchema.safeParse({ url: "https://fake-r2.test/x", expiresAt: "mañana" }).success,
    ).toBe(false);
  });
});
