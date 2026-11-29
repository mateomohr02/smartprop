// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import {
  cleanJob,
  errorRow,
  importId,
  jobWithErrors,
  openingArs,
  preview,
  rowsPage,
} from "@/test/management-imports";

const actions = vi.hoisted(() => ({
  uploadImportAction: vi.fn(),
  getImportJobAction: vi.fn(),
  listImportRowErrorsAction: vi.fn(),
  confirmImportAction: vi.fn(),
  cancelImportAction: vi.fn(),
}));
vi.mock("../actions/imports.actions", () => actions);

import { ImportWizard } from "./import-wizard";

const TZ = "America/Argentina/Cordoba";

const xlsx = (name = "planilla.xlsx") =>
  new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])], name, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

const failure = (over: Record<string, unknown>) => ({
  ok: false,
  kind: "validation",
  statusCode: 422,
  message: "texto de la API",
  fieldErrors: [],
  ...over,
});

beforeEach(() => {
  window.scrollTo = vi.fn();
  actions.listImportRowErrorsAction.mockResolvedValue({
    ok: true,
    data: rowsPage(
      [
        errorRow(3),
        errorRow(7, {}, [
          { field: "email", code: "INVALID_EMAIL", message: "El email no es válido" },
          { field: "phone", code: "INVALID_PHONE", message: "El teléfono no es válido" },
        ]),
      ],
      { total: 2 },
    ),
  });
});
afterEach(() => vi.clearAllMocks());

function setup(initialJob = null as ReturnType<typeof cleanJob> | null) {
  const user = userEvent.setup({ applyAccept: false });
  const view = render(<ImportWizard initialJob={initialJob} timeZone={TZ} />);
  return { user, ...view };
}

async function uploadWith(user: ReturnType<typeof userEvent.setup>, file = xlsx()) {
  await user.upload(screen.getByLabelText("Elegir archivo"), file);
  await user.click(await screen.findByRole("button", { name: "Revisar planilla" }));
}

describe("G14 · pasos 1 y 2: plantilla y subida", () => {
  it("ofrece la plantilla en Excel y CSV con el aviso de las filas de ejemplo; accesible", async () => {
    const { container } = setup();
    expect(screen.getByText("La plantilla trae filas de ejemplo")).toBeTruthy();
    expect(screen.getByText(/Borralas antes de subir el archivo/)).toBeTruthy();
    const xl = screen.getByRole("link", { name: "Descargar en Excel" });
    const csv = screen.getByRole("link", { name: "Descargar en CSV" });
    expect(xl.getAttribute("href")).toBe(
      "/smartprop/panel/gestion/importar/plantilla?formato=xlsx",
    );
    expect(csv.getAttribute("href")).toBe(
      "/smartprop/panel/gestion/importar/plantilla?formato=csv",
    );
    // Una hoja por tema, con su cantidad de columnas.
    expect(screen.getByText("Personas")).toBeTruthy();
    expect(screen.getByText("Cajas y bancos")).toBeTruthy();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("el boton de revisar sigue apagado sin archivo, y un archivo de mas de 5 MB se rechaza sin subirlo", async () => {
    const { user } = setup();
    expect(
      (screen.getByRole("button", { name: "Revisar planilla" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    const big = xlsx("grande.xlsx");
    Object.defineProperty(big, "size", { value: 6 * 1024 * 1024 });
    await user.upload(screen.getByLabelText("Elegir archivo"), big);
    expect((await screen.findByRole("alert")).textContent).toMatch(/pesa más de 5 MB/);
    expect(actions.uploadImportAction).not.toHaveBeenCalled();
  });

  it("un archivo que no es ni xlsx ni texto (un PDF) se rechaza antes de subirlo", async () => {
    const { user } = setup();
    const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0x01])], "x.pdf");
    await user.upload(screen.getByLabelText("Elegir archivo"), pdf);
    expect((await screen.findByRole("alert")).textContent).toMatch(/no es un \.xlsx ni un \.csv/);
    expect(actions.uploadImportAction).not.toHaveBeenCalled();
  });

  it.each([
    ["IMPORT_DUPLICATE_FILE", 409, "conflict", /ya se importó o se está importando/],
    ["IMPORT_FILE_INVALID", 422, "validation", /no tiene el formato de la plantilla/],
    ["IMPORT_FILE_TOO_LARGE", 413, "validation", /supera los 5 MB o las 5\.000 filas/],
  ])(
    "la API rechaza con %s: mensaje claro y se queda en la subida",
    async (code, statusCode, kind, text) => {
      actions.uploadImportAction.mockResolvedValue(failure({ code, statusCode, kind }));
      const { user } = setup();
      await uploadWith(user);
      expect((await screen.findByRole("alert")).textContent).toMatch(text);
      expect(screen.getByRole("link", { name: "Descargar en Excel" })).toBeTruthy();
    },
  );

  it("el limite de subidas por hora (429) se explica", async () => {
    actions.uploadImportAction.mockResolvedValue(
      failure({ statusCode: 429, kind: "rate_limited", message: "x" }),
    );
    const { user } = setup();
    await uploadWith(user);
    expect((await screen.findByRole("alert")).textContent).toMatch(/el límite es de 10/);
  });

  it("solo manda el campo file a la accion", async () => {
    actions.uploadImportAction.mockResolvedValue({ ok: true, data: preview(cleanJob()) });
    const { user } = setup();
    await uploadWith(user);
    const body = actions.uploadImportAction.mock.calls[0]?.[0] as FormData;
    expect([...body.keys()]).toEqual(["file"]);
  });
});

describe("G14 · paso 3: vista previa", () => {
  it("sin errores: resumen por hoja, saldos por moneda con aviso, y se confirma con dialogo", async () => {
    actions.uploadImportAction.mockResolvedValue({
      ok: true,
      data: preview(cleanJob(), [openingArs()]),
    });
    const { user, container } = setup();
    await uploadWith(user);

    expect(
      await screen.findByRole("heading", { name: "3 · Revisá antes de confirmar" }),
    ).toBeTruthy();
    expect(screen.getByText("Leímos 8 filas y todas están bien.")).toBeTruthy();
    expect(
      screen.getByText(
        "Todavía no se cargó nada en el libro. Podés confirmar hasta el 06/12/2026; después se descarta.",
      ),
    ).toBeTruthy();
    const summary = screen.getByRole("table", { name: "Qué hay en cada hoja" });
    expect(within(summary).getAllByRole("row")).toHaveLength(3);
    // Saldos de apertura: importes con formato local y el aviso de cobertura.
    expect(screen.getByText("Pesos (ARS)")).toBeTruthy();
    expect(screen.getByText("$ 150.000,00")).toBeTruthy();
    expect(screen.getByText(/Las cajas de terceros no cubren/)).toBeTruthy();
    expect(screen.queryByText("Filas con error")).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);

    // Confirmar siempre pasa por el dialogo: no se escribe en el libro con un solo clic.
    actions.confirmImportAction.mockResolvedValue({
      ok: true,
      data: cleanJob({ status: "completed", summary: cleanJob().summary }),
    });
    await user.click(screen.getByRole("button", { name: "Confirmar e importar" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Se van a cargar 8 filas de una vez/)).toBeTruthy();
    expect(within(dialog).getByText(/Esto escribe en el libro/)).toBeTruthy();
    expect(actions.confirmImportAction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Sí, importar" }));
    expect(actions.confirmImportAction).toHaveBeenCalledWith(importId, false);
    expect(await screen.findByRole("heading", { name: "Importación terminada" })).toBeTruthy();
  });

  it("con errores: tabla por fila con la columna de la plantilla y la decision explicita de omitirlas", async () => {
    actions.uploadImportAction.mockResolvedValue({ ok: true, data: preview(jobWithErrors()) });
    const { user, container } = setup();
    await uploadWith(user);

    expect(
      await screen.findByText("Leímos 22 filas: 19 están bien y 3 tienen error."),
    ).toBeTruthy();
    expect(actions.listImportRowErrorsAction).toHaveBeenCalledWith({
      importId,
      sheet: "people",
      page: 1,
    });
    const table = await screen.findByRole("table", { name: "Errores de la hoja: Personas" });
    // Una fila por error, con el encabezado de la columna de la planilla (no la clave interna).
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).getByText("numero_documento")).toBeTruthy();
    expect(within(table).getByText("telefono")).toBeTruthy();
    expect(within(table).getByText("El email no es válido")).toBeTruthy();
    expect(screen.getByText(/Las 3 filas con error no se importan/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirmar e importar" })).toBeNull();
    expect(await seriousViolations(container)).toEqual([]);

    actions.confirmImportAction.mockResolvedValue({
      ok: true,
      data: jobWithErrors({ status: "confirmed", skipInvalidRows: true }),
    });
    await user.click(screen.getByRole("button", { name: "Importar y omitir las filas con error" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/se van a omitir 3 con error/)).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Sí, importar" }));
    expect(actions.confirmImportAction).toHaveBeenCalledWith(importId, true);
    expect(
      await screen.findByRole("heading", { name: "Estamos cargando tu planilla" }),
    ).toBeTruthy();
  });

  it("cambia de hoja con errores y pide solo esa hoja", async () => {
    actions.uploadImportAction.mockResolvedValue({ ok: true, data: preview(jobWithErrors()) });
    const { user } = setup();
    await uploadWith(user);
    await screen.findByRole("table", { name: "Errores de la hoja: Personas" });

    actions.listImportRowErrorsAction.mockResolvedValue({
      ok: true,
      data: rowsPage([
        errorRow(2, { sheet: "contracts" }, [
          {
            field: "ownerShares",
            code: "OWNER_SHARES_INVALID",
            message: "Los porcentajes de los propietarios tienen que sumar exactamente 100",
          },
        ]),
      ]),
    });
    await user.click(screen.getByRole("button", { name: "Contratos (1)" }));
    expect(
      await screen.findByRole("table", { name: "Errores de la hoja: Contratos" }),
    ).toBeTruthy();
    expect(actions.listImportRowErrorsAction).toHaveBeenLastCalledWith({
      importId,
      sheet: "contracts",
      page: 1,
    });
    expect(screen.getByRole("button", { name: "Contratos (1)" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("pagina los errores de una hoja", async () => {
    actions.uploadImportAction.mockResolvedValue({ ok: true, data: preview(jobWithErrors()) });
    actions.listImportRowErrorsAction.mockResolvedValue({
      ok: true,
      data: rowsPage([errorRow(1)], { total: 45, totalPages: 3 }),
    });
    const { user } = setup();
    await uploadWith(user);
    await screen.findByRole("table", { name: /Errores de la hoja/ });
    expect(screen.getByText("Página 1 de 3")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Siguiente" }));
    await waitFor(() =>
      expect(actions.listImportRowErrorsAction).toHaveBeenLastCalledWith({
        importId,
        sheet: "people",
        page: 2,
      }),
    );
    expect(await screen.findByText("Página 2 de 3")).toBeTruthy();
  });

  it("si no se pudieron cargar los errores, se avisa y se reintenta", async () => {
    actions.uploadImportAction.mockResolvedValue({ ok: true, data: preview(jobWithErrors()) });
    actions.listImportRowErrorsAction.mockResolvedValueOnce(
      failure({ statusCode: 503, kind: "unavailable" }),
    );
    const { user } = setup();
    await uploadWith(user);
    expect((await screen.findByRole("alert")).textContent).toMatch(/No pudimos cargar los errores/);
    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("table", { name: /Errores de la hoja/ })).toBeTruthy();
  });

  it("con todas las filas con error no hay nada para confirmar: solo cancelar", async () => {
    const job = jobWithErrors({});
    const allBad = {
      ...job,
      summary: {
        sheets: {
          ...job.summary.sheets,
          people: { total: 2, valid: 0, error: 2, skipped: 0, applied: 0 },
          properties: { total: 0, valid: 0, error: 0, skipped: 0, applied: 0 },
          contracts: { total: 0, valid: 0, error: 0, skipped: 0, applied: 0 },
        },
      },
    };
    actions.uploadImportAction.mockResolvedValue({ ok: true, data: preview(allBad) });
    const { user } = setup();
    await uploadWith(user);
    expect(await screen.findByText("No hay ninguna fila para importar")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Confirmar|Importar y omitir/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancelar importación" })).toBeTruthy();
  });

  it("un 409 IMPORT_HAS_ERRORS al confirmar se explica y no sigue", async () => {
    actions.uploadImportAction.mockResolvedValue({ ok: true, data: preview(cleanJob()) });
    actions.confirmImportAction.mockResolvedValue(
      failure({ statusCode: 409, kind: "conflict", code: "IMPORT_HAS_ERRORS" }),
    );
    const { user } = setup();
    await uploadWith(user);
    await user.click(await screen.findByRole("button", { name: "Confirmar e importar" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sí, importar" }),
    );
    expect((await screen.findByRole("alert")).textContent).toMatch(/tiene filas con error/);
    expect(screen.getByRole("heading", { name: "3 · Revisá antes de confirmar" })).toBeTruthy();
  });

  it("IMPORT_EXPIRED al confirmar vuelve a leer el estado y muestra la importacion vencida", async () => {
    actions.uploadImportAction.mockResolvedValue({ ok: true, data: preview(cleanJob()) });
    actions.confirmImportAction.mockResolvedValue(
      failure({ statusCode: 409, kind: "conflict", code: "IMPORT_EXPIRED" }),
    );
    actions.getImportJobAction.mockResolvedValue({
      ok: true,
      data: cleanJob({ status: "expired" }),
    });
    const { user } = setup();
    await uploadWith(user);
    await user.click(await screen.findByRole("button", { name: "Confirmar e importar" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sí, importar" }),
    );
    expect(await screen.findByRole("heading", { name: "La importación venció" })).toBeTruthy();
  });

  it("cancelar la importacion lleva al resultado «cancelada» y se puede subir otra planilla", async () => {
    actions.uploadImportAction.mockResolvedValue({ ok: true, data: preview(cleanJob()) });
    actions.cancelImportAction.mockResolvedValue({
      ok: true,
      data: cleanJob({ status: "cancelled" }),
    });
    const { user } = setup();
    await uploadWith(user);
    await user.click(await screen.findByRole("button", { name: "Cancelar importación" }));
    expect(await screen.findByRole("heading", { name: "Cancelaste la importación" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Subir otra planilla" }));
    expect(screen.getByRole("link", { name: "Descargar en Excel" })).toBeTruthy();
  });

  it("al recargar con una importacion validada vuelve a la vista previa, sin saldos", () => {
    setup(jobWithErrors());
    expect(screen.getByRole("heading", { name: "3 · Revisá antes de confirmar" })).toBeTruthy();
    expect(screen.getByText(/Los saldos iniciales se muestran al subir la planilla/)).toBeTruthy();
  });
});

describe("G14 · paso 4: resultado", () => {
  it("aplicada: cargadas y omitidas por hoja, con enlaces a lo que se cargo", () => {
    const job = jobWithErrors({ status: "completed", skipInvalidRows: true });
    const done = {
      ...job,
      summary: {
        sheets: {
          ...job.summary.sheets,
          people: { total: 12, valid: 0, error: 0, skipped: 2, applied: 10 },
          properties: { total: 6, valid: 0, error: 0, skipped: 0, applied: 6 },
          contracts: { total: 4, valid: 0, error: 0, skipped: 1, applied: 3 },
        },
      },
    };
    setup(done);
    expect(screen.getByRole("heading", { name: "Importación terminada" })).toBeTruthy();
    expect(screen.getByText("Se cargaron 19 filas en el libro.")).toBeTruthy();
    expect(screen.getByText("Se omitieron 3 filas con error.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Personas" }).getAttribute("href")).toBe(
      "/panel/gestion/personas",
    );
    expect(screen.getByRole("link", { name: "Contratos" }).getAttribute("href")).toBe(
      "/panel/gestion/contratos",
    );
  });

  it("fallida: dice el motivo con el texto fijo de su codigo y nada se cargo", async () => {
    const { container } = setup(cleanJob({ status: "failed", failureCode: "STATE_CHANGED" }));
    expect(
      screen.getByRole("heading", { name: "No se pudo completar la importación" }),
    ).toBeTruthy();
    expect(
      screen.getByText(/Los datos del sistema cambiaron después de la vista previa/),
    ).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Subir la planilla de nuevo" })).toBeTruthy();
    expect(await seriousViolations(container)).toEqual([]);
  });

  it("vencida: se explica y se ofrece subir de nuevo", () => {
    setup(cleanJob({ status: "expired" }));
    expect(screen.getByRole("heading", { name: "La importación venció" })).toBeTruthy();
    expect(screen.getByText(/Pasaron más de 7 días/)).toBeTruthy();
  });
});

describe("G14 · sondeo mientras se aplica", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: false }));
  afterEach(() => vi.useRealTimers());

  it("pregunta cada tanto y pasa a «terminada» cuando el worker termina", async () => {
    actions.getImportJobAction
      .mockResolvedValueOnce({ ok: true, data: cleanJob({ status: "running" }) })
      .mockResolvedValueOnce({ ok: true, data: cleanJob({ status: "completed" }) });
    setup(cleanJob({ status: "confirmed" }));
    expect(screen.getByRole("status").textContent).toMatch(/Estamos cargando tu planilla/);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
    });
    expect(actions.getImportJobAction).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Estamos cargando tu planilla" })).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_200);
    });
    expect(screen.getByRole("heading", { name: "Importación terminada" })).toBeTruthy();
    // Terminada: no sigue preguntando.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(actions.getImportJobAction).toHaveBeenCalledTimes(2);
  });

  it("tras tres fallos seguidos deja de preguntar y ofrece mirar a mano", async () => {
    actions.getImportJobAction.mockResolvedValue(failure({ statusCode: 503, kind: "unavailable" }));
    setup(cleanJob({ status: "running" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(actions.getImportJobAction).toHaveBeenCalledTimes(3);
    expect(screen.getByText("No pudimos consultar el estado. Probá de nuevo.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Actualizar estado" })).toBeTruthy();
  });
});
