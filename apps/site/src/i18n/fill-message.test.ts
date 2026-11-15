import { describe, expect, it } from "vitest";
import { loadMessages } from "./messages";
import { fillMessage } from "./fill-message";

describe("fillMessage", () => {
  it("sustituye marcadores simples, repetidos o ausentes", () => {
    expect(fillMessage("Foto {index} de {total}", { index: 2, total: 5 })).toBe("Foto 2 de 5");
    expect(fillMessage("{n} y {n}", { n: "a" })).toBe("a y a");
    expect(fillMessage("Hola {falta}", {})).toBe("Hola {falta}");
    expect(fillMessage("sin marcadores", { a: 1 })).toBe("sin marcadores");
  });

  it("equivale a lo que dibujaba next-intl para los textos que van al navegador", async () => {
    const es = await loadMessages("es");
    expect(fillMessage(es.gallery.open, { index: 1, total: 3 })).toBe("Ampliar la foto 1 de 3");
    expect(fillMessage(es.gallery.counter, { index: 2, total: 3 })).toBe("Foto 2 de 3");
  });

  it("los textos que van a componentes de cliente solo usan marcadores simples (sin plural ni select)", async () => {
    for (const locale of ["es", "pt", "en"] as const) {
      const messages = await loadMessages(locale);
      const clientTexts = [
        ...Object.values(messages.consent),
        ...Object.values(messages.inquiry),
        ...Object.values(messages.gallery),
        ...Object.values(messages.map),
        ...Object.values(messages.error),
        messages.search.filters,
        messages.search.location,
        messages.search.anyLocation,
        messages.search.locationHint,
        messages.layout.openMenu,
        messages.layout.closeMenu,
        messages.layout.menuTitle,
        messages.layout.mainNavigation,
        messages.layout.languageNav,
      ];
      for (const text of clientTexts) {
        expect(text, `${locale}: ${text}`).not.toMatch(/\{\w+\s*,|'\{|<\w/);
      }
    }
  });
});
