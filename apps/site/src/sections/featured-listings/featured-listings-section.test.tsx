import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import es from "@/messages/es.json";
import { makeListingDetail, toCard } from "@/test-utils/listing-dto";

const getListingsPage = vi.fn();
vi.mock("@/lib/api/public-listings", () => ({
  getListingsPage: (...args: unknown[]) => getListingsPage(...args),
}));
vi.mock("@/lib/images/media-url", () => ({
  mediaBaseUrl: (id: string) => `https://res.cloudinary.com/demo/image/upload/${id}`,
}));
vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  return {
    getTranslations: ({ locale, namespace }: { locale: "es"; namespace: string }) =>
      Promise.resolve(createTranslator({ locale, messages: es, namespace } as never)),
  };
});

import { FeaturedListingsSection } from "./featured-listings-section";

const props = { title: { es: "Destacadas" }, maxItems: 3 };
const render = async () => {
  const element = await FeaturedListingsSection({ props, locale: "es", defaultLocale: "es" });
  return element === null
    ? ""
    : renderToStaticMarkup(
        <NextIntlClientProvider locale="es" messages={es}>
          {element}
        </NextIntlClientProvider>,
      );
};

beforeEach(() => {
  getListingsPage.mockReset();
});

describe("Destacadas (S1): publicaciones reales de la API", () => {
  it("pide featured=true con el tamano de la configuracion y dibuja una tarjeta por publicacion", async () => {
    const featured = toCard(makeListingDetail({ isFeatured: true }));
    getListingsPage.mockResolvedValue({
      items: [featured],
      page: 1,
      pageSize: 3,
      total: 1,
      totalPages: 1,
    });
    const html = await render();
    expect(getListingsPage).toHaveBeenCalledWith({ sort: "recent", page: 1 }, "es", {
      featured: true,
      pageSize: 3,
    });
    expect(html).toContain("<h2");
    expect(html).toContain("Destacadas");
    expect(html).toContain("<h3"); // las tarjetas bajan un nivel
    expect(html).toContain("Casa 3 dormitorios con pileta");
    expect(html).toContain('href="/propiedades"');
  });

  it("sin destacadas no dibuja la seccion (un titulo sin tarjetas no aporta)", async () => {
    getListingsPage.mockResolvedValue({ items: [], page: 1, pageSize: 3, total: 0, totalPages: 0 });
    expect(await render()).toBe("");
  });

  it("un error de la API se propaga (la home no se cachea con la seccion rota)", async () => {
    getListingsPage.mockRejectedValue(new Error("API: unavailable"));
    await expect(render()).rejects.toThrow("unavailable");
  });
});
