/**
 * Cloudflare Turnstile en el navegador. El script de Cloudflare NO se carga con la pagina: recien cuando la persona
 * toca el formulario (o al enviarlo, si lo envia sin haberlo tocado). Es el unico tercero del sitio comercial y
 * solo existe en `/contacto` (la CSP de esa ruta lo permite; el resto de la app no). Turnstile es un control de
 * seguridad, no analitica: no hay banner de cookies. Modo `execute`: el desafio corre al enviar.
 */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
export const TURNSTILE_SCRIPT_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit`;
const TOKEN_TIMEOUT_MS = 20_000;

interface TurnstileRenderOptions {
  sitekey: string;
  execution: "execute";
  appearance: "interaction-only";
  callback: (token: string) => void;
  "error-callback": () => void;
  "expired-callback": () => void;
  "timeout-callback": () => void;
}

export interface TurnstileApi {
  render(container: HTMLElement, options: TurnstileRenderOptions): string;
  execute(widgetId: string): void;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

type TurnstileWindow = Window & { turnstile?: TurnstileApi };

let loading: Promise<TurnstileApi> | null = null;

/** Inyecta el script una sola vez. Rechaza si no carga: el formulario no se puede enviar sin el token. */
export function loadTurnstile(doc: Document = document): Promise<TurnstileApi> {
  const win = doc.defaultView as TurnstileWindow | null;
  if (win?.turnstile) return Promise.resolve(win.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = doc.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const api = (doc.defaultView as TurnstileWindow | null)?.turnstile;
      if (api) resolve(api);
      else {
        loading = null;
        reject(new Error("turnstile"));
      }
    };
    script.onerror = () => {
      loading = null;
      reject(new Error("turnstile"));
    };
    doc.head.appendChild(script);
  });
  return loading;
}

export interface TurnstileController {
  /** Descarga el script y arma el widget (idempotente). Llamar al primer toque del formulario. */
  prepare(): Promise<void>;
  /** Corre el desafio y devuelve un token de un solo uso. Rechaza si falla o vence. */
  getToken(): Promise<string>;
  dispose(): void;
}

export function createTurnstileController(
  container: HTMLElement,
  siteKey: string,
  load: () => Promise<TurnstileApi> = loadTurnstile,
): TurnstileController {
  let api: TurnstileApi | null = null;
  let widgetId: string | null = null;
  let preparing: Promise<void> | null = null;
  let used = false;
  let pending: { resolve: (token: string) => void; reject: (error: Error) => void } | null = null;

  const settle = (fn: (p: NonNullable<typeof pending>) => void) => {
    const current = pending;
    pending = null;
    if (current) fn(current);
  };

  function prepare(): Promise<void> {
    preparing ??= load().then(
      (loaded) => {
        api = loaded;
        widgetId = loaded.render(container, {
          sitekey: siteKey,
          execution: "execute",
          appearance: "interaction-only",
          callback: (token) => settle((p) => p.resolve(token)),
          "error-callback": () => settle((p) => p.reject(new Error("turnstile"))),
          "expired-callback": () => undefined,
          "timeout-callback": () => settle((p) => p.reject(new Error("turnstile"))),
        });
      },
      (error: unknown) => {
        preparing = null;
        throw error;
      },
    );
    return preparing;
  }

  return {
    prepare,
    async getToken() {
      await prepare();
      const turnstile = api;
      const id = widgetId;
      if (!turnstile || id === null) throw new Error("turnstile");
      // Un token es de un solo uso: para pedir otro hay que reiniciar el widget.
      if (used) turnstile.reset(id);
      used = true;
      return new Promise<string>((resolve, reject) => {
        const timer = setTimeout(
          () => settle((p) => p.reject(new Error("turnstile"))),
          TOKEN_TIMEOUT_MS,
        );
        pending = {
          resolve: (token) => {
            clearTimeout(timer);
            resolve(token);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        };
        turnstile.execute(id);
      });
    },
    dispose() {
      if (api && widgetId !== null) {
        try {
          api.remove(widgetId);
        } catch {
          // el widget ya no existe
        }
      }
      pending = null;
    },
  };
}
