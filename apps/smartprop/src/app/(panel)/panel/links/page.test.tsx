// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { uuid } from "@/test/metrics";

const { loadListingOptions } = vi.hoisted(() => ({ loadListingOptions: vi.fn() }));
vi.mock("@/modules/lead/server/loaders", () => ({ loadListingOptions }));
vi.mock("@/modules/metric/actions/utm.actions", () => ({ createUtmLinkAction: vi.fn() }));

import UtmLinksPage from "./page";

describe("P7 · pagina", () => {
  it("ofrece solo publicaciones activas: una pausada, cerrada o en borrador no tiene pagina publica", async () => {
    loadListingOptions.mockResolvedValue([
      { id: uuid(1), title: "Casa activa", status: "published" },
      { id: uuid(2), title: "Casa pausada", status: "paused" },
      { id: uuid(3), title: "Casa vendida", status: "closed" },
      { id: uuid(4), title: "Casa borrador", status: "draft" },
    ]);
    render(await UtmLinksPage());
    expect(screen.getByRole("heading", { name: "Links con UTM", level: 1 })).toBeTruthy();
    const options = within(screen.getByLabelText("Destino"))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual(["Home del sitio", "Casa activa"]);
  });

  it("el titulo de una publicacion con HTML se muestra como texto", async () => {
    loadListingOptions.mockResolvedValue([
      { id: uuid(1), title: '<img src=x onerror="alert(1)">', status: "published" },
    ]);
    const view = render(await UtmLinksPage());
    expect(view.container.querySelector("img")).toBeNull();
    expect(screen.getByRole("option", { name: '<img src=x onerror="alert(1)">' })).toBeTruthy();
  });
});
