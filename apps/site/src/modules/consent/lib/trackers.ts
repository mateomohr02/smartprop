import type { Tracker } from "./consent";

/**
 * Carga de GA4, GTM y Meta Pixel. Se llama SOLO despues de que el visitante acepto (`trackersToLoad`). Crea los
 * `<script src>` desde codigo (no hay HTML de terceros en la pagina, asi que antes de aceptar no existe ni la
 * etiqueta). Los ids ya vienen validados por el schema de `shared`; igual se codifican en la URL.
 */
export interface ScriptElementLike {
  src: string;
  async: boolean;
}
export interface TrackerDocument {
  createElement(tag: "script"): ScriptElementLike;
  head: { appendChild(node: ScriptElementLike): unknown };
}
type Queue = unknown[];
interface FbqFunction {
  (...args: unknown[]): void;
  callMethod?: (...args: unknown[]) => void;
  queue: Queue;
  push: FbqFunction;
  loaded: boolean;
  version: string;
}
export interface TrackerWindow {
  dataLayer?: Queue;
  fbq?: FbqFunction;
}

const loadedByWindow = new WeakMap<object, Set<string>>();

function appendScript(doc: TrackerDocument, src: string): void {
  const script = doc.createElement("script");
  script.async = true;
  script.src = src;
  doc.head.appendChild(script);
}

/** Carga los trackers que falten (idempotente: el modo estricto de React corre los efectos dos veces). */
export function loadTrackers(
  trackers: readonly Tracker[],
  doc: TrackerDocument,
  win: TrackerWindow,
): void {
  const loaded = loadedByWindow.get(win) ?? new Set<string>();
  loadedByWindow.set(win, loaded);

  for (const tracker of trackers) {
    const key = `${tracker.kind}:${tracker.id}`;
    if (loaded.has(key)) continue;
    loaded.add(key);
    const id = encodeURIComponent(tracker.id);

    if (tracker.kind === "gtm") {
      const dataLayer = (win.dataLayer ??= []);
      dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      appendScript(doc, `https://www.googletagmanager.com/gtm.js?id=${id}`);
    } else if (tracker.kind === "ga4") {
      const dataLayer = (win.dataLayer ??= []);
      // gtag.js exige que se encole el objeto `arguments`, no un array.
      const gtag = function (..._args: unknown[]): void {
        // eslint-disable-next-line prefer-rest-params -- protocolo de gtag.js
        dataLayer.push(arguments);
      };
      gtag("js", new Date());
      // Sin senales de personalizacion publicitaria: solo medicion.
      gtag("config", tracker.id, {
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
      });
      appendScript(doc, `https://www.googletagmanager.com/gtag/js?id=${id}`);
    } else {
      if (!win.fbq) {
        const fbq = ((...args: unknown[]) => {
          if (fbq.callMethod) fbq.callMethod(...args);
          else fbq.queue.push(args);
        }) as FbqFunction;
        fbq.push = fbq;
        fbq.loaded = true;
        fbq.version = "2.0";
        fbq.queue = [];
        win.fbq = fbq;
        appendScript(doc, "https://connect.facebook.net/en_US/fbevents.js");
      }
      win.fbq("init", tracker.id);
      win.fbq("track", "PageView");
    }
  }
}
