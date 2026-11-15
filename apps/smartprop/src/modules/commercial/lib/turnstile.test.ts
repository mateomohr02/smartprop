// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  TURNSTILE_SCRIPT_URL,
  createTurnstileController,
  loadTurnstile,
  type TurnstileApi,
} from "./turnstile";

function fakeApi() {
  let callback: (token: string) => void = () => undefined;
  const api = {
    render: vi.fn((_c: HTMLElement, options: { callback: (t: string) => void }) => {
      callback = options.callback;
      return "w1";
    }),
    execute: vi.fn(() => callback("tok-1")),
    reset: vi.fn(),
    remove: vi.fn(),
  } satisfies TurnstileApi;
  return api;
}

describe("createTurnstileController", () => {
  it("no hace nada hasta prepare y arma el widget una sola vez", async () => {
    const api = fakeApi();
    const load = vi.fn(async () => api);
    const controller = createTurnstileController(document.createElement("div"), "key", load);
    expect(load).not.toHaveBeenCalled();
    await controller.prepare();
    await controller.prepare();
    expect(load).toHaveBeenCalledTimes(1);
    expect(api.render).toHaveBeenCalledTimes(1);
  });

  it("devuelve un token por ejecucion y reinicia el widget para pedir otro", async () => {
    const api = fakeApi();
    const controller = createTurnstileController(
      document.createElement("div"),
      "key",
      async () => api,
    );
    expect(await controller.getToken()).toBe("tok-1");
    expect(api.reset).not.toHaveBeenCalled();
    expect(await controller.getToken()).toBe("tok-1");
    expect(api.reset).toHaveBeenCalledWith("w1");
  });

  it("si el script no carga, rechaza y permite reintentar", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("turnstile")).mockResolvedValue(fakeApi());
    const controller = createTurnstileController(document.createElement("div"), "key", load);
    await expect(controller.getToken()).rejects.toThrow("turnstile");
    expect(await controller.getToken()).toBe("tok-1");
  });

  it("dispose quita el widget", async () => {
    const api = fakeApi();
    const controller = createTurnstileController(
      document.createElement("div"),
      "key",
      async () => api,
    );
    await controller.prepare();
    controller.dispose();
    expect(api.remove).toHaveBeenCalledWith("w1");
  });
});

describe("loadTurnstile", () => {
  it("inyecta el script de Cloudflare solo cuando se llama", () => {
    expect(document.querySelector(`script[src="${TURNSTILE_SCRIPT_URL}"]`)).toBeNull();
    void loadTurnstile(document).catch(() => undefined);
    expect(document.querySelector(`script[src="${TURNSTILE_SCRIPT_URL}"]`)).not.toBeNull();
  });
});
