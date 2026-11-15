import { describe, expect, it, vi } from "vitest";
import { makePublicSite } from "@/test-utils/site-dto";
import { makeDraft } from "@/test-utils/preview-draft";
import { resolveRequestSite, type RequestSiteDeps } from "./request-site";
import { PreviewSessionStore } from "./session-store";

const published = makePublicSite({ brand: { name: "Publicado Ejemplo" } });

function setup(options: { draftMode: boolean; cookie?: string | undefined }) {
  const store = new PreviewSessionStore();
  const sessionCookie = vi.fn(async () => options.cookie);
  const deps: RequestSiteDeps = {
    isDraftMode: async () => options.draftMode,
    sessionCookie,
    store,
    published: vi.fn(async () => published),
  };
  return { deps, store, sessionCookie };
}

describe("resolveRequestSite: que TenantSite dibuja el request", () => {
  it("visita normal: lo publicado y NO toca cookies (la pagina sigue siendo ISR)", async () => {
    const { deps, store, sessionCookie } = setup({ draftMode: false });
    store.create(makeDraft());
    const result = await resolveRequestSite(deps);
    expect(result).toEqual({ site: published, preview: null });
    expect(sessionCookie).not.toHaveBeenCalled();
  });

  it("una cookie de sesion valida SIN draft mode no muestra el borrador", async () => {
    const { deps, store } = setup({ draftMode: false });
    const id = store.create(makeDraft());
    const result = await resolveRequestSite({ ...deps, sessionCookie: async () => id });
    expect(result.preview).toBeNull();
    expect(result.site).toBe(published);
  });

  it("draft mode con sesion vigente: el borrador de ESA sesion", async () => {
    const { deps, store } = setup({ draftMode: true });
    const draft = makeDraft("Borrador A");
    const id = store.create(draft);
    const result = await resolveRequestSite({ ...deps, sessionCookie: async () => id });
    expect(result).toEqual({ site: draft, preview: "draft" });
    expect(deps.published).not.toHaveBeenCalled();
  });

  it("dos sesiones no se mezclan: cada cookie ve su propio borrador", async () => {
    const { deps, store } = setup({ draftMode: true });
    const a = store.create(makeDraft("Borrador A"));
    const b = store.create(makeDraft("Borrador B"));
    const siteA = await resolveRequestSite({ ...deps, sessionCookie: async () => a });
    const siteB = await resolveRequestSite({ ...deps, sessionCookie: async () => b });
    expect(siteA.site.brand.name).toBe("Borrador A");
    expect(siteB.site.brand.name).toBe("Borrador B");
  });

  it.each([
    ["sin cookie de sesion", undefined],
    ["cookie inventada", "a".repeat(43)],
    ["cookie con otra forma", "../x"],
  ])(
    "draft mode sin sesion (%s): lo publicado marcado 'expired', nunca un borrador",
    async (_name, cookie) => {
      const { deps, store } = setup({ draftMode: true, cookie });
      store.create(makeDraft("Otro borrador"));
      const result = await resolveRequestSite(deps);
      expect(result).toEqual({ site: published, preview: "expired" });
    },
  );

  it("sesion vencida: lo publicado 'expired'", async () => {
    const clock = { now: 0 };
    const store = new PreviewSessionStore(() => clock.now, 1_000);
    const id = store.create(makeDraft());
    const deps: RequestSiteDeps = {
      isDraftMode: async () => true,
      sessionCookie: async () => id,
      store,
      published: async () => published,
    };
    expect((await resolveRequestSite(deps)).preview).toBe("draft");
    clock.now = 1_000;
    expect((await resolveRequestSite(deps)).preview).toBe("expired");
  });
});
