import { describe, expect, it } from "vitest";
import type { Tracker } from "./consent";
import {
  loadTrackers,
  type ScriptElementLike,
  type TrackerDocument,
  type TrackerWindow,
} from "./trackers";

function fakeDom() {
  const appended: ScriptElementLike[] = [];
  const doc: TrackerDocument = {
    createElement: () => ({ src: "", async: false }),
    head: { appendChild: (node) => appended.push(node) },
  };
  const win: TrackerWindow = {};
  return { doc, win, appended, srcs: () => appended.map((s) => s.src) };
}

const GA4: Tracker = { kind: "ga4", id: "G-ABCD1234" };
const GTM: Tracker = { kind: "gtm", id: "GTM-ABC123" };
const PIXEL: Tracker = { kind: "meta_pixel", id: "123456789012" };

describe("loadTrackers", () => {
  it("sin trackers no agrega ningun script ni toca la ventana", () => {
    const { doc, win, appended } = fakeDom();
    loadTrackers([], doc, win);
    expect(appended).toEqual([]);
    expect(win).toEqual({});
  });

  it("GA4: encola js y config sin senales publicitarias y carga gtag.js asincrono", () => {
    const { doc, win, appended, srcs } = fakeDom();
    loadTrackers([GA4], doc, win);
    expect(srcs()).toEqual(["https://www.googletagmanager.com/gtag/js?id=G-ABCD1234"]);
    expect(appended[0]?.async).toBe(true);
    expect(win.dataLayer).toHaveLength(2);
    // gtag.js necesita el objeto `arguments`, no un array.
    const [first, second] = win.dataLayer as ArrayLike<unknown>[];
    expect(Array.isArray(first)).toBe(false);
    expect(Array.from(first!)[0]).toBe("js");
    expect(Array.from(second!)).toEqual([
      "config",
      "G-ABCD1234",
      { allow_google_signals: false, allow_ad_personalization_signals: false },
    ]);
  });

  it("GTM: arranca el contenedor y carga gtm.js", () => {
    const { doc, win, srcs } = fakeDom();
    loadTrackers([GTM], doc, win);
    expect(srcs()).toEqual(["https://www.googletagmanager.com/gtm.js?id=GTM-ABC123"]);
    expect(win.dataLayer?.[0]).toMatchObject({ event: "gtm.js" });
  });

  it("Meta Pixel: inicializa y registra PageView, carga fbevents.js una sola vez", () => {
    const { doc, win, srcs } = fakeDom();
    loadTrackers([PIXEL], doc, win);
    expect(srcs()).toEqual(["https://connect.facebook.net/en_US/fbevents.js"]);
    expect(win.fbq?.queue).toEqual([
      ["init", "123456789012"],
      ["track", "PageView"],
    ]);
  });

  it("es idempotente: el modo estricto de React corre el efecto dos veces", () => {
    const { doc, win, appended } = fakeDom();
    loadTrackers([GA4, GTM, PIXEL], doc, win);
    loadTrackers([GA4, GTM, PIXEL], doc, win);
    expect(appended).toHaveLength(3);
    expect(win.fbq?.queue).toHaveLength(2);
  });

  it("solo carga hosts de terceros conocidos", () => {
    const { doc, win, srcs } = fakeDom();
    loadTrackers([GA4, GTM, PIXEL], doc, win);
    for (const src of srcs()) {
      expect(new URL(src).hostname).toMatch(
        /^(www\.googletagmanager\.com|connect\.facebook\.net)$/,
      );
    }
  });

  it("codifica el id en la URL", () => {
    const { doc, win, srcs } = fakeDom();
    loadTrackers([{ kind: "ga4", id: "G-A&b=1" }], doc, win);
    expect(srcs()[0]).toBe("https://www.googletagmanager.com/gtag/js?id=G-A%26b%3D1");
  });
});
