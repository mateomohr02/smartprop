import { afterEach, describe, expect, it, vi } from "vitest";

const callAction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/server/action-call", () => ({ callAction }));

import {
  deleteDocumentAction,
  getDocumentLinkAction,
  uploadDocumentAction,
} from "./documents.actions";

const uuid = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

afterEach(() => callAction.mockReset());

function body(file: File, fields: Record<string, string> = {}): FormData {
  const form = new FormData();
  form.set("kind", "contract");
  form.set("ownerType", "lease_contract");
  form.set("ownerId", uuid(1));
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  form.set("file", file, file.name);
  return form;
}

const pdf = (extra = 0) =>
  new File(
    [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), new Uint8Array(extra)],
    "contrato.pdf",
    {
      type: "application/pdf",
    },
  );

describe("subida de documentos (Server Action)", () => {
  it("reenvia el multipart a /management/documents con los tres campos y el archivo", async () => {
    callAction.mockResolvedValue({ ok: true, data: {} });
    await uploadDocumentAction(body(pdf()));
    const [endpoint, options] = callAction.mock.calls[0]!;
    expect(endpoint).toBe("/management/documents");
    expect(options.method).toBe("POST");
    const sent = options.formData as FormData;
    expect(sent.get("kind")).toBe("contract");
    expect(sent.get("ownerType")).toBe("lease_contract");
    expect(sent.get("ownerId")).toBe(uuid(1));
    expect((sent.get("file") as File).name).toBe("contrato.pdf");
    // Ningun campo extra (p. ej. una clave de objeto) llega a la API.
    expect([...sent.keys()].sort()).toEqual(["file", "kind", "ownerId", "ownerType"]);
  });

  it("no reenvia un campo de mas, como una storageKey", async () => {
    callAction.mockResolvedValue({ ok: true, data: {} });
    await uploadDocumentAction(body(pdf(), { storageKey: "tenants/otro/documents/x" }));
    expect([...(callAction.mock.calls[0]![1].formData as FormData).keys()]).not.toContain(
      "storageKey",
    );
  });

  it("mas de 10 MB: rechaza con DOCUMENT_TOO_LARGE sin llamar a la API", async () => {
    const result = await uploadDocumentAction(body(pdf(10 * 1024 * 1024)));
    expect(result).toMatchObject({ ok: false, statusCode: 413, code: "DOCUMENT_TOO_LARGE" });
    expect(callAction).not.toHaveBeenCalled();
  });

  it("un archivo que no es PDF, JPEG ni PNG se rechaza por sus primeros bytes", async () => {
    const exe = new File([new Uint8Array([0x4d, 0x5a, 0x90, 0x00])], "contrato.pdf", {
      type: "application/pdf",
    });
    expect(await uploadDocumentAction(body(exe))).toMatchObject({
      ok: false,
      code: "DOCUMENT_TYPE_NOT_ALLOWED",
    });
    expect(callAction).not.toHaveBeenCalled();
  });

  it("sin archivo o con un objeto invalido no sale nada", async () => {
    const empty = new FormData();
    empty.set("kind", "contract");
    expect((await uploadDocumentAction(empty)).ok).toBe(false);
    expect((await uploadDocumentAction(body(pdf(), { ownerId: "no-es-uuid" }))).ok).toBe(false);
    expect((await uploadDocumentAction(body(pdf(), { kind: "otra-cosa" }))).ok).toBe(false);
    expect(callAction).not.toHaveBeenCalled();
  });
});

describe("enlace y borrado", () => {
  it("el enlace se pide por id y no se guarda", async () => {
    callAction.mockResolvedValue({
      ok: true,
      data: { url: "https://x.example.com/a", expiresAt: "2026-11-27T12:05:00.000Z" },
    });
    await getDocumentLinkAction(uuid(7));
    expect(callAction.mock.calls[0]![0]).toBe(`/management/documents/${uuid(7)}/link`);
    expect((await getDocumentLinkAction("x")).ok).toBe(false);
  });

  it("borra con DELETE y valida el id", async () => {
    callAction.mockResolvedValue({ ok: true, data: null });
    await deleteDocumentAction(uuid(7));
    expect(callAction.mock.calls[0]![0]).toBe(`/management/documents/${uuid(7)}`);
    expect(callAction.mock.calls[0]![1].method).toBe("DELETE");
    expect((await deleteDocumentAction("x")).ok).toBe(false);
  });
});
