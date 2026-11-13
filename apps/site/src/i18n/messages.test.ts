import { LOCALES } from "@smartprop/shared/site";
import { describe, expect, it } from "vitest";
import { loadMessages } from "./messages";

function keysOf(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value).flatMap(([k, v]) => keysOf(v, prefix ? `${prefix}.${k}` : k));
}

describe("archivos de mensajes", () => {
  it("todos los idiomas tienen exactamente las mismas claves, sin textos vacios", async () => {
    const reference = keysOf(await loadMessages("es")).sort();
    for (const locale of LOCALES) {
      const messages = await loadMessages(locale);
      expect(keysOf(messages).sort(), locale).toEqual(reference);
      const texts = JSON.stringify(messages).match(/:\s*""/g);
      expect(texts, locale).toBeNull();
    }
  });
});
