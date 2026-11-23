import { describe, expect, it, vi } from "vitest";
import { makeListingDetail, toCard } from "@/test-utils/listing-dto";
import { renderIntl } from "@/test-utils/render-intl";

// `next/image` valida el host contra la config de Next (en pruebas no hay): se reemplaza por un <img>.
vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));

import { balancedColumns, ListingGrid } from "./listing-grid";

const items = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    toCard(
      makeListingDetail({
        id: `5b7f1c2e-9a3d-4e8f-8c61-2d4a6b8c0e${String(10 + i)}`,
        slug: `casa-${String(i)}`,
        title: `Casa ${String(i)}`,
      }),
    ),
  );
const render = (count: number, balanced: boolean) =>
  renderIntl(
    <ListingGrid
      items={items(count)}
      locale="es"
      defaultLocale="es"
      heading="h3"
      balanced={balanced}
    />,
  );

describe("balancedColumns: ninguna ultima fila con una sola tarjeta", () => {
  it.each([
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 4],
    [5, 3],
    [6, 3],
    [7, 4],
    [8, 3],
    [9, 3],
    [10, 4],
    [12, 3],
  ])("%i tarjetas -> %i columnas", (count, columns) => {
    expect(balancedColumns(count)).toBe(columns);
  });

  it("de 2 a 12 tarjetas la ultima fila nunca queda con una sola", () => {
    for (let count = 2; count <= 12; count += 1) {
      expect(count % balancedColumns(count), `${String(count)} tarjetas`).not.toBe(1);
    }
  });
});

describe("ListingGrid balanced (Destacadas)", () => {
  it("4 tarjetas: 4 columnas en escritorio", () => {
    const html = render(4, true);
    expect(html).toContain("lg:grid-cols-4");
    expect(html).not.toContain("lg:grid-cols-3");
  });

  it("7 tarjetas: 4 columnas; 5 y 6: 3 columnas", () => {
    expect(render(7, true)).toContain("lg:grid-cols-4");
    expect(render(5, true)).toContain("lg:grid-cols-3");
    expect(render(6, true)).toContain("lg:grid-cols-3");
  });

  it("una sola tarjeta: una columna", () => {
    const html = render(1, true);
    expect(html).toContain("lg:grid-cols-1");
    expect(html).not.toContain("sm:grid-cols-2");
  });

  it("en tablet, con cantidad impar, la ultima tarjeta ocupa el ancho completo (y solo ella)", () => {
    const html = render(5, true);
    expect(html.match(/sm:max-lg:col-span-2/g)).toHaveLength(1);
    expect(render(4, true)).not.toContain("sm:max-lg:col-span-2");
  });

  it("sin `balanced` la grilla es la de siempre (listado paginado)", () => {
    const html = render(4, false);
    expect(html).toContain("sm:grid-cols-2 lg:grid-cols-3");
    expect(html).not.toContain("lg:grid-cols-4");
  });
});
