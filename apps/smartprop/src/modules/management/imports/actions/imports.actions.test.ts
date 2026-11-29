import { afterEach, describe, expect, it, vi } from "vitest";

const callAction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/server/action-call", () => ({ callAction }));

import {
  cancelImportAction,
  confirmImportAction,
  getImportJobAction,
  listImportRowErrorsAction,
  uploadImportAction,
} from "./imports.actions";

const id = "00000000-0000-4000-8000-000000000a14";

afterEach(() => callAction.mockReset());

const xlsx = (size = 0) =>
  new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04]), new Uint8Array(size)], "planilla.xlsx");

function form(file: File, extra: Record<string, string> = {}): FormData {
  const body = new FormData();
  for (const [key, value] of Object.entries(extra)) body.set(key, value);
  body.set("file", file, file.name);
  return body;
}

describe("importacion (Server Actions)", () => {
  it("la subida reenvia solo el campo file a POST /management/imports", async () => {
    callAction.mockResolvedValue({ ok: true, data: {} });
    // Un `tenantId` que llegue en el cuerpo no se reenvia: el tenant sale de la sesion.
    await uploadImportAction(form(xlsx(), { tenantId: "otro", name: "x" }));
    const [endpoint, options] = callAction.mock.calls[0]!;
    expect(endpoint).toBe("/management/imports");
    expect(options.method).toBe("POST");
    expect([...(options.formData as FormData).keys()]).toEqual(["file"]);
  });

  it("no manda un archivo vacio, de mas de 5 MB ni binario ajeno: lo explica sin llamar a la API", async () => {
    const empty = await uploadImportAction(form(new File([], "vacio.csv")));
    expect(empty.ok === false && empty.code).toBe("IMPORT_FILE_INVALID");
    const pdf = await uploadImportAction(
      form(new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00])], "x.pdf")),
    );
    expect(pdf.ok === false && pdf.code).toBe("IMPORT_FILE_INVALID");
    const big = await uploadImportAction(form(xlsx(5 * 1024 * 1024)));
    expect(big.ok === false && big.code).toBe("IMPORT_FILE_TOO_LARGE");
    expect(big.ok === false && big.statusCode).toBe(413);
    expect(callAction).not.toHaveBeenCalled();
  });

  it("sin archivo es una entrada invalida", async () => {
    const result = await uploadImportAction(new FormData());
    expect(result.ok).toBe(false);
    expect(callAction).not.toHaveBeenCalled();
  });

  it("lee el estado, cancela y confirma contra el id de la importacion", async () => {
    callAction.mockResolvedValue({ ok: true, data: {} });
    await getImportJobAction(id);
    await cancelImportAction(id);
    await confirmImportAction(id, true);
    expect(callAction.mock.calls.map((c) => c[0])).toEqual([
      `/management/imports/${id}`,
      `/management/imports/${id}/cancel`,
      `/management/imports/${id}/confirm`,
    ]);
    expect(callAction.mock.calls[2]?.[1]).toMatchObject({
      method: "POST",
      body: { skipInvalidRows: true },
    });
  });

  it("un id que no es un UUID no llega a la API", async () => {
    for (const result of [
      await getImportJobAction("../x"),
      await cancelImportAction("1"),
      await confirmImportAction("no", false),
      await listImportRowErrorsAction({ importId: "no", sheet: undefined, page: 1 }),
    ]) {
      expect(result.ok).toBe(false);
    }
    expect(callAction).not.toHaveBeenCalled();
  });

  it("los errores de una hoja piden status=error, la hoja y la pagina", async () => {
    callAction.mockResolvedValue({ ok: true, data: {} });
    await listImportRowErrorsAction({ importId: id, sheet: "contracts", page: 2 });
    expect(callAction.mock.calls[0]?.[0]).toBe(
      `/management/imports/${id}/rows?status=error&page=2&pageSize=10&sheet=contracts`,
    );
    const bad = await listImportRowErrorsAction({
      importId: id,
      sheet: "otra" as never,
      page: 1,
    });
    expect(bad.ok).toBe(false);
  });
});
