import { afterEach, describe, expect, it, vi } from "vitest";
import { TURNSTILE_ORIGIN, TURNSTILE_SCRIPT_URL, createTurnstileController } from "./turnstile";

type Options = {
  sitekey: string;
  execution: string;
  appearance: string;
  callback: (token: string) => void;
  "error-callback": () => void;
  "timeout-callback": () => void;
};

function fakeApi() {
  const state = { options: null as Options | null, executed: 0, resets: 0, removed: 0 };
  const api = {
    render: vi.fn((_el: unknown, options: Options) => {
      state.options = options;
      return "widget-1";
    }),
    execute: vi.fn(() => {
      state.executed += 1;
    }),
    reset: vi.fn(() => {
      state.resets += 1;
    }),
    remove: vi.fn(() => {
      state.removed += 1;
    }),
  };
  return { api, state };
}

const container = {} as HTMLElement;

afterEach(() => vi.useRealTimers());

describe("Turnstile: se carga solo cuando se necesita", () => {
  it("la URL del script es la de Cloudflare con render explicito", () => {
    expect(TURNSTILE_SCRIPT_URL).toBe(`${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit`);
    expect(TURNSTILE_ORIGIN).toBe("https://challenges.cloudflare.com");
  });

  it("crear el controlador no descarga nada: solo prepare() o getToken() cargan el script", async () => {
    const { api } = fakeApi();
    const load = vi.fn(() => Promise.resolve(api));
    const controller = createTurnstileController(container, "1x00000000000000000000BB", load);
    expect(load).not.toHaveBeenCalled();
    await controller.prepare();
    await controller.prepare();
    expect(load).toHaveBeenCalledTimes(1);
    expect(api.render).toHaveBeenCalledTimes(1);
  });

  it("renderiza en modo 'execute' (el desafio corre al enviar) con la clave de sitio y sin ejecutar", async () => {
    const { api, state } = fakeApi();
    const controller = createTurnstileController(container, "1x00000000000000000000BB", () =>
      Promise.resolve(api),
    );
    await controller.prepare();
    expect(state.options).toMatchObject({
      sitekey: "1x00000000000000000000BB",
      execution: "execute",
      appearance: "interaction-only",
    });
    expect(api.execute).not.toHaveBeenCalled();
  });
});

describe("Turnstile: token", () => {
  it("getToken ejecuta el desafio y devuelve el token del callback; carga sola si no se preparo", async () => {
    const { api, state } = fakeApi();
    const load = vi.fn(() => Promise.resolve(api));
    const controller = createTurnstileController(container, "k".repeat(20), load);
    const pending = controller.getToken();
    await vi.waitFor(() => expect(state.executed).toBe(1));
    state.options!.callback("XXXX.DUMMY.TOKEN.XXXX");
    await expect(pending).resolves.toBe("XXXX.DUMMY.TOKEN.XXXX");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("el segundo envio reinicia el widget (un token es de un solo uso)", async () => {
    const { api, state } = fakeApi();
    const controller = createTurnstileController(container, "k".repeat(20), () =>
      Promise.resolve(api),
    );
    const first = controller.getToken();
    await vi.waitFor(() => expect(state.executed).toBe(1));
    state.options!.callback("t1");
    await first;
    expect(state.resets).toBe(0);
    const second = controller.getToken();
    await vi.waitFor(() => expect(state.executed).toBe(2));
    state.options!.callback("t2");
    await expect(second).resolves.toBe("t2");
    expect(state.resets).toBe(1);
  });

  it("error del desafio → rechaza", async () => {
    const { api, state } = fakeApi();
    const controller = createTurnstileController(container, "k".repeat(20), () =>
      Promise.resolve(api),
    );
    const pending = controller.getToken();
    await vi.waitFor(() => expect(state.executed).toBe(1));
    state.options!["error-callback"]();
    await expect(pending).rejects.toThrow("turnstile");
  });

  it("si el desafio no responde, rechaza a los 20 s (no deja el formulario colgado)", async () => {
    vi.useFakeTimers();
    const { api, state } = fakeApi();
    const controller = createTurnstileController(container, "k".repeat(20), () =>
      Promise.resolve(api),
    );
    const pending = controller.getToken();
    const assertion = expect(pending).rejects.toThrow("turnstile");
    await vi.advanceTimersByTimeAsync(0);
    expect(state.executed).toBe(1);
    await vi.advanceTimersByTimeAsync(20_001);
    await assertion;
  });

  it("si el script no carga, getToken rechaza y un nuevo intento vuelve a cargarlo", async () => {
    const { api } = fakeApi();
    const load = vi
      .fn<() => Promise<typeof api>>()
      .mockRejectedValueOnce(new Error("turnstile"))
      .mockResolvedValueOnce(api);
    const controller = createTurnstileController(container, "k".repeat(20), load);
    await expect(controller.getToken().catch((e: Error) => e.message)).resolves.toBe("turnstile");
    await expect(controller.prepare()).resolves.toBeUndefined();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("dispose quita el widget", async () => {
    const { api, state } = fakeApi();
    const controller = createTurnstileController(container, "k".repeat(20), () =>
      Promise.resolve(api),
    );
    await controller.prepare();
    controller.dispose();
    expect(state.removed).toBe(1);
  });
});
