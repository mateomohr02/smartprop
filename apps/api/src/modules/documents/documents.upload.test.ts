import { describe, expect, it } from "vitest";
import { decodeUploadedName } from "./documents.upload.js";

describe("decodeUploadedName", () => {
  it("recupera un nombre UTF-8 que multer leyo como latin1", () => {
    const sent = "Contrato López.pdf";
    const asLatin1 = Buffer.from(sent, "utf8").toString("latin1");
    expect(asLatin1).not.toBe(sent);
    expect(decodeUploadedName(asLatin1)).toBe(sent);
  });

  it("deja igual un nombre ASCII", () => {
    expect(decodeUploadedName("contrato.pdf")).toBe("contrato.pdf");
  });

  it("deja igual un nombre latin1 que no es UTF-8 valido", () => {
    // `\xF3` suelto no es una secuencia UTF-8 valida: se conserva tal cual.
    expect(decodeUploadedName("lópez.pdf")).toBe("lópez.pdf");
  });
});
