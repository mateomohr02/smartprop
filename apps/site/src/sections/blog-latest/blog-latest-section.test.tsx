import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiNotFoundError } from "@/lib/api/errors";
import es from "@/messages/es.json";
import { makePostCard } from "@/test-utils/post-dto";

const getPostsPage = vi.fn();
vi.mock("@/lib/api/public-posts", () => ({
  getPostsPage: (...args: unknown[]) => getPostsPage(...args),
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

import { BlogLatestSection } from "./blog-latest-section";

const props = { title: { es: "Del blog de Mohr" }, maxItems: 3 };
const render = async () => {
  const element = await BlogLatestSection({ props, locale: "es", defaultLocale: "es" });
  return element === null
    ? ""
    : renderToStaticMarkup(
        <NextIntlClientProvider locale="es" messages={es}>
          {element}
        </NextIntlClientProvider>,
      );
};

beforeEach(() => {
  getPostsPage.mockReset();
});

describe("'Del blog' (S1, feature blog): notas reales de la API", () => {
  it("pide la primera pagina con el tamano de la configuracion y dibuja una tarjeta por nota", async () => {
    getPostsPage.mockResolvedValue({
      items: [makePostCard()],
      page: 1,
      pageSize: 3,
      total: 1,
      totalPages: 1,
    });
    const html = await render();
    expect(getPostsPage).toHaveBeenCalledWith("es", 1, 3);
    expect(html).toContain('data-section="blog_latest"');
    expect(html).toContain("<h2");
    expect(html).toContain("Del blog de Mohr");
    expect(html).toContain('href="/blog/como-calcular-el-valor-de-tu-casa"');
    expect(html).toContain("4 min de lectura");
    expect(html).toContain('href="/blog"');
  });

  it("sin notas en este idioma no dibuja nada (un titulo sin tarjetas no aporta)", async () => {
    getPostsPage.mockResolvedValue({ items: [], page: 1, pageSize: 3, total: 0, totalPages: 0 });
    expect(await render()).toBe("");
  });

  it("si la API responde 404 (feature apagada despues de cachear la config) la home sigue sin la seccion", async () => {
    getPostsPage.mockImplementation(() => Promise.reject(new ApiNotFoundError()));
    expect(await render()).toBe("");
  });

  it("cualquier otro error se propaga (la pagina muestra el error, no una home a medias)", async () => {
    getPostsPage.mockImplementation(() => Promise.reject(new Error("caida")));
    await expect(render()).rejects.toThrow("caida");
  });
});
