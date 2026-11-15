import { describe, expect, it, vi } from "vitest";
import { makeDraft, SESSION_ID } from "@/test-utils/preview-draft";
import { makePublicSite } from "@/test-utils/site-dto";
import { resolveRequestSite, type RequestSiteDeps } from "./request-site";

const published = makePublicSite({ brand: { name: "Publicado Ejemplo" } });

function setup(options: {
  draftMode: boolean;
  cookie?: string | undefined;
  session?: ReturnType<typeof makeDraft> | null;
}) {
  const sessionCookie = vi.fn(async () => options.cookie);
  const loadSession = vi.fn(async (_id: string) => options.session ?? null);
  const deps: RequestSiteDeps = {
    isDraftMode: async () => options.draftMode,
    sessionCookie,
    loadSession,
    published: vi.fn(async () => published),
  };
  return { deps, sessionCookie, loadSession };
}

describe("resolveRequestSite: que TenantSite dibuja el request", () => {
  it("visita normal: lo publicado y NO toca cookies ni la API de sesiones (la pagina sigue siendo ISR)", async () => {
    const { deps, sessionCookie, loadSession } = setup({
      draftMode: false,
      cookie: SESSION_ID,
      session: makeDraft(),
    });
    const result = await resolveRequestSite(deps);
    expect(result).toEqual({ site: published, preview: null });
    expect(sessionCookie).not.toHaveBeenCalled();
    expect(loadSession).not.toHaveBeenCalled();
  });

  it("draft mode con sessionId y sesion vigente en la API: el borrador de ESA sesion", async () => {
    const draft = makeDraft("Borrador A");
    const { deps, loadSession } = setup({ draftMode: true, cookie: SESSION_ID, session: draft });
    const result = await resolveRequestSite(deps);
    expect(result).toEqual({ site: draft, preview: "draft" });
    expect(loadSession).toHaveBeenCalledExactlyOnceWith(SESSION_ID);
    expect(deps.published).not.toHaveBeenCalled();
  });

  it("dos sesiones no se mezclan: cada sessionId trae su propio borrador", async () => {
    const drafts = new Map([
      ["A".repeat(43), makeDraft("Borrador A")],
      ["B".repeat(43), makeDraft("Borrador B")],
    ]);
    const make = (cookie: string): RequestSiteDeps => ({
      isDraftMode: async () => true,
      sessionCookie: async () => cookie,
      loadSession: async (id) => drafts.get(id) ?? null,
      published: async () => published,
    });
    expect((await resolveRequestSite(make("A".repeat(43)))).site.brand.name).toBe("Borrador A");
    expect((await resolveRequestSite(make("B".repeat(43)))).site.brand.name).toBe("Borrador B");
  });

  it("draft mode con la sesion vencida o inexistente (la API da 404): lo publicado marcado 'expired'", async () => {
    const { deps, loadSession } = setup({ draftMode: true, cookie: SESSION_ID, session: null });
    expect(await resolveRequestSite(deps)).toEqual({ site: published, preview: "expired" });
    expect(loadSession).toHaveBeenCalledOnce();
  });

  it.each([
    ["sin cookie de sesion", undefined],
    ["cookie con otra forma", "../x"],
    ["cookie demasiado corta", "a".repeat(10)],
    ["cookie con caracteres ajenos", `${"a".repeat(43)}/..`],
  ])(
    "draft mode sin un sessionId valido (%s): 'expired' sin llamar a la API",
    async (_name, cookie) => {
      const { deps, loadSession } = setup({ draftMode: true, cookie, session: makeDraft() });
      expect(await resolveRequestSite(deps)).toEqual({ site: published, preview: "expired" });
      expect(loadSession).not.toHaveBeenCalled();
    },
  );
});
