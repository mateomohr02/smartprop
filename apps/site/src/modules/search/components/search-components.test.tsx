import { describe, expect, it } from "vitest";
import { renderIntl } from "@/test-utils/render-intl";
import { ListingsEmpty } from "./listings-empty";
import { Pagination } from "./pagination";
import { SearchForm } from "./search-form";
import { SortSelect } from "./sort-select";

const base = { sort: "recent", page: 1 } as const;
const types = [
  { name: "Casa", slug: "casa" },
  { name: "Terreno", slug: "terreno" },
];
const options = [{ value: "crespo", label: "Crespo (12)" }];

const form = (
  filters: Parameters<typeof SearchForm>[0]["filters"],
  variant: "hero" | "filters" = "filters",
  view?: "map",
) =>
  renderIntl(
    <SearchForm
      variant={variant}
      filters={filters}
      locale="es"
      defaultLocale="es"
      locationOptions={options}
      types={types}
      {...(view ? { view } : {})}
    />,
  );

describe("SearchForm: un <form method=get> hacia el listado (filtros en la URL)", () => {
  it("apunta al listado del idioma y usa los nombres de parametro de shared", () => {
    const html = form(base);
    expect(html).toContain('method="get"');
    expect(html).toContain('action="/propiedades"');
    for (const name of [
      "operacion",
      "tipo",
      "moneda",
      "min",
      "max",
      "dorm",
      "amb",
      "orden",
      "localidad",
      "barrio",
    ]) {
      expect(html).toContain(`name="${name}"`);
    }
    expect(html).toContain('role="search"');
  });

  it("todo control tiene su etiqueta", () => {
    const html = form(base);
    for (const id of ["f-operacion", "f-tipo", "f-moneda", "f-min", "f-max", "f-dorm", "f-amb"]) {
      expect(html).toContain(`for="${id}"`);
      expect(html).toContain(`id="${id}"`);
    }
  });

  it("los precios son unidades enteras (lo que escribe el visitante), no centavos", () => {
    const html = form({ ...base, currency: "USD", priceMin: 145000, priceMax: 200000 });
    expect(html).toContain('value="145000"');
    expect(html).toContain('value="200000"');
    expect(html).not.toContain("14500000");
  });

  it("muestra el filtro que corresponde al tipo: casa -> dormitorios; terreno -> ninguno; departamento -> los dos", () => {
    const casa = form({ ...base, propertyType: "casa" });
    expect(casa).toContain('name="dorm"');
    expect(casa).not.toContain('name="amb"');
    const terreno = form({ ...base, propertyType: "terreno" });
    expect(terreno).not.toContain('name="dorm"');
    expect(terreno).not.toContain('name="amb"');
    const depto = form({ ...base, propertyType: "departamento" });
    expect(depto).toContain('name="dorm"');
    expect(depto).toContain('name="amb"');
  });

  it("conserva el estado de la URL en los controles", () => {
    const html = form({
      ...base,
      operation: "rent",
      propertyType: "casa",
      bedrooms: 3,
      currency: "ARS",
    });
    expect(html).toMatch(/<option value="alquiler" selected/);
    expect(html).toMatch(/<option value="casa" selected/);
    expect(html).toMatch(/<option value="3" selected/);
    expect(html).toMatch(/<option value="ars" selected/);
  });

  it("el orden elegido se conserva al aplicar filtros (el selector vive en la barra del listado)", () => {
    expect(form({ ...base, sort: "price_desc" })).toContain('name="orden" value="precio-desc"');
    expect(form(base)).not.toContain('id="f-orden"');
  });

  it("el panel de filtros tiene el pie con Aplicar y Limpiar fuera del area que se desplaza", () => {
    const html = form(base);
    expect(html).toMatch(/<div class="min-h-0 flex-1 overflow-y-auto[^"]*">/);
    expect(html).toMatch(/shrink-0[^"]*pb-\[max\(0\.75rem,env\(safe-area-inset-bottom\)\)\]/);
    expect(html).toContain("Aplicar");
    expect(html).toContain("Limpiar filtros");
  });

  it("el buscador de la portada ofrece abrir el panel completo (solo pantallas chicas)", () => {
    const html = form(base, "hero");
    expect(html).toContain("Más filtros");
    expect(html).toContain('id="h-tipo"');
    expect(form(base)).not.toContain("Más filtros");
  });

  it("la vista de mapa se conserva al aplicar filtros", () => {
    expect(form(base, "filters", "map")).toContain('name="vista" value="mapa"');
    expect(form(base)).not.toContain('name="vista"');
  });

  it("el buscador del hero (S1) es la busqueda rapida: operacion, tipo y ubicacion", () => {
    const html = form(base, "hero");
    for (const name of ["operacion", "tipo", "localidad"]) expect(html).toContain(`name="${name}"`);
    for (const name of ["dorm", "moneda", "min", "max", "amb", "orden"])
      expect(html).not.toContain(`name="${name}"`);
  });

  it("los textos salen del idioma pedido", () => {
    const html = renderIntl(
      <SearchForm
        variant="filters"
        filters={base}
        locale="pt"
        defaultLocale="es"
        locationOptions={[]}
        types={[]}
      />,
      "pt",
    );
    expect(html).toContain('action="/pt/imoveis"');
    expect(html).toContain("Operação");
    expect(html).toContain("Aplicar");
  });
});

describe("Pagination", () => {
  const render = (page: number, totalPages: number, view: "list" | "map" = "list") =>
    renderIntl(
      <Pagination
        filters={{ ...base, operation: "sale", page }}
        page={page}
        totalPages={totalPages}
        locale="es"
        defaultLocale="es"
        view={view}
      />,
    );

  it("una sola pagina: no dibuja nada", () => {
    expect(render(1, 1)).toBe("");
    expect(render(1, 0)).toBe("");
  });

  it("enlaces reales con la URL canonica de los filtros", () => {
    const html = render(2, 3);
    expect(html).toContain('href="/propiedades?operacion=venta"'); // pagina 1: sin `pagina`
    expect(html).toContain('href="/propiedades?operacion=venta&amp;pagina=3"');
    expect(html).toContain("Página 2 de 3");
    expect(html).toContain('rel="prev"');
    expect(html).toContain('rel="next"');
  });

  it("la primera pagina no tiene 'anterior' y la ultima no tiene 'siguiente'", () => {
    expect(render(1, 3)).not.toContain('rel="prev"');
    expect(render(3, 3)).not.toContain('rel="next"');
  });
});

describe("ListingsEmpty (S2 sin resultados)", () => {
  it("ofrece ver todas las propiedades y, si hay, consultar por WhatsApp", () => {
    const html = renderIntl(
      <ListingsEmpty
        contact={{ whatsapp: "+5493434123456", social: {} }}
        locale="es"
        defaultLocale="es"
      />,
    );
    expect(html).toContain("No encontramos propiedades con estos filtros");
    expect(html).toContain('href="/propiedades"');
    expect(html).toContain("https://wa.me/5493434123456");
    expect(html).toContain('role="status"');
  });

  it("sin WhatsApp no hay boton de WhatsApp", () => {
    expect(
      renderIntl(<ListingsEmpty contact={{ social: {} }} locale="es" defaultLocale="es" />),
    ).not.toContain("wa.me");
  });
});

describe("SearchForm: filtros de D32 y diseno de la busqueda rapida", () => {
  const amenities = [
    { name: "Pileta", slug: "pileta" },
    { name: "Quincho", slug: "quincho" },
  ];
  const withAmenities = (
    filters: Parameters<typeof SearchForm>[0]["filters"],
    variant: "hero" | "filters" = "filters",
  ) =>
    renderIntl(
      <SearchForm
        variant={variant}
        filters={filters}
        locale="es"
        defaultLocale="es"
        locationOptions={options}
        types={types}
        amenities={amenities}
      />,
    );

  it("el panel ofrece baños, superficie, expensas, financiacion y comodidades con los nombres de shared", () => {
    const html = withAmenities(base);
    for (const name of ["banos", "sup", "expensas", "financiacion", "comodidades"])
      expect(html).toContain(`name="${name}"`);
    expect(html).toContain('name="financiacion" value="si"');
    // No hay filtro numerico de cocheras (la cochera es una comodidad).
    expect(html).not.toContain('name="cocheras"');
  });

  it("una casilla por comodidad, marcada segun la URL", () => {
    const html = withAmenities({ ...base, amenities: ["pileta"] });
    expect(html.match(/name="comodidades"/g)).toHaveLength(2);
    expect(html).toMatch(/<input[^>]*name="comodidades"[^>]*checked=""[^>]*value="pileta"/);
    expect(html).toMatch(/<input[^>]*name="comodidades" value="quincho"/);
  });

  it("sin comodidades en el catalogo no se dibuja el grupo", () => {
    expect(form(base)).not.toContain('name="comodidades"');
  });

  it("los valores de la URL llegan a los controles", () => {
    const html = withAmenities({
      ...base,
      bathrooms: 2,
      totalM2Min: 80,
      expensesMax: 150000,
      financing: true,
    });
    expect(html).toContain('value="80"');
    expect(html).toContain('value="150000"');
    expect(html).toMatch(/<input[^>]*name="financiacion"[^>]*checked/);
  });

  it("un tipo sin ambientes ni dormitorios no ofrece baños", () => {
    expect(withAmenities({ ...base, propertyType: "terreno" })).not.toContain('name="banos"');
  });

  it("la busqueda rapida no lleva los filtros nuevos y ofrece 'Todas' como operacion inicial", () => {
    const html = withAmenities(base, "hero");
    for (const name of ["banos", "sup", "expensas", "financiacion", "comodidades"])
      expect(html).not.toContain(`name="${name}"`);
    expect(html).toMatch(/<input[^>]*name="operacion"[^>]*checked=""[^>]*value=""/);
    expect(html).toContain('value="alquiler"');
  });

  it("la operacion elegida queda marcada en la busqueda rapida", () => {
    const html = withAmenities({ ...base, operation: "rent" }, "hero");
    expect(html).toMatch(/<input[^>]*name="operacion"[^>]*checked=""[^>]*value="alquiler"/);
  });
});

describe("SortSelect (D41)", () => {
  const sortHtml = renderIntl(
    <SortSelect
      action="/propiedades"
      label="Ordenar por"
      submitLabel="Aplicar"
      name="orden"
      value="precio-asc"
      options={[
        { value: "recientes", label: "Más recientes" },
        { value: "precio-asc", label: "Precio: menor a mayor" },
        { value: "precio-desc", label: "Precio: mayor a menor" },
      ]}
      hidden={[
        ["operacion", "venta"],
        ["vista", "mapa"],
      ]}
    />,
  );

  it("es un form GET al listado con la opcion actual elegida y los demas filtros conservados", () => {
    expect(sortHtml).toContain('method="get"');
    expect(sortHtml).toContain('action="/propiedades"');
    expect(sortHtml).toMatch(/<option value="precio-asc" selected/);
    expect(sortHtml).toContain('name="operacion" value="venta"');
    expect(sortHtml).toContain('name="vista" value="mapa"');
    expect(sortHtml).not.toContain('name="pagina"');
  });

  it("ofrece las opciones del orden con su etiqueta", () => {
    expect(sortHtml).toContain("Más recientes");
    expect(sortHtml).toContain("Precio: menor a mayor");
    expect(sortHtml).toContain("Precio: mayor a menor");
  });
});
