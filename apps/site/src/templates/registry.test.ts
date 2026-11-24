import { SITE_TEMPLATES } from "@smartprop/shared/enums";
import { SECTION_TYPES } from "@smartprop/shared/site";
import { describe, expect, it } from "vitest";
import { makePublicSite } from "@/test-utils/site-dto";
import { classicTemplate } from "./classic";
import { getTemplate, loadTemplate } from "./registry";

describe("registro de variantes de plantilla (D44)", () => {
  it("sin `template` rige classic (configs anteriores a D44)", async () => {
    expect(await getTemplate({})).toBe(classicTemplate);
    expect(await getTemplate({ template: undefined })).toBe(classicTemplate);
  });

  it("un PublicSiteDto de una API anterior (sin `template`) resuelve a classic", async () => {
    const site = makePublicSite();
    expect(site.template).toBeUndefined();
    expect((await getTemplate(site)).id).toBe("classic");
  });

  it.each(SITE_TEMPLATES)("la variante %s se resuelve por el dato `site.template`", async (id) => {
    const template = await getTemplate(makePublicSite({ template: id }));
    expect(template.id).toBe(id);
    expect(await loadTemplate(id)).toBe(template);
  });

  it.each(SITE_TEMPLATES)(
    "la variante %s cumple el contrato completo: mismas piezas y una vista por tipo de seccion",
    async (id) => {
      const template = await loadTemplate(id);
      expect(Object.keys(template).sort()).toEqual(Object.keys(classicTemplate).sort());
      expect(Object.keys(template.sections).sort()).toEqual([...SECTION_TYPES].sort());
      for (const [key, value] of Object.entries(template)) {
        if (key === "id" || key === "fontClassName") continue;
        if (key === "sections") continue;
        expect(typeof value, `${id}.${key}`).toBe("function");
      }
      for (const type of SECTION_TYPES) {
        expect(typeof template.sections[type], `${id}.sections.${type}`).toBe("function");
      }
      expect(typeof template.fontClassName).toBe("string");
    },
  );
});
