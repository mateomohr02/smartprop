import { describe, expect, it } from "vitest";
import { decodeAccessSubject } from "@/lib/auth/claims";
import { mailHref, telHref, whatsappHref } from "./contact-links";
import { formatDateTime, localToIso, resolveTimezone } from "./datetime";
import { apiLeadQuery, hasLeadFilters, leadsHref, parseLeadSearch } from "./list-query";

const UUID = "3f2c1a40-5b1e-4c55-9d2a-0c9a8b7c6d5e";

describe("parseLeadSearch · la URL es entrada no confiable", () => {
  it("sin parametros: consulta por defecto y sin filtros", () => {
    const parsed = parseLeadSearch({});
    expect(parsed.page).toBe(1);
    expect(hasLeadFilters(parsed.filters)).toBe(false);
    expect(apiLeadQuery(parsed.query)).toBe("");
  });

  it("traduce los parametros en español a la consulta de la API", () => {
    const parsed = parseLeadSearch({
      q: " laura ",
      estado: "contacted",
      origen: "manual_phone",
      asignado: "me",
      publicacion: UUID,
      nuevos: "1",
      desde: "2026-11-01",
      hasta: "2026-11-13",
      pagina: "3",
    });
    expect(apiLeadQuery(parsed.query)).toBe(
      `?q=laura&status=contacted&source=manual_phone&assignee=me&listingId=${UUID}&unseen=true&from=2026-11-01&to=2026-11-13&page=3`,
    );
    expect(leadsHref(parsed.filters, 3)).toBe(
      `?q=laura&estado=contacted&origen=manual_phone&asignado=me&publicacion=${UUID}&nuevos=1&desde=2026-11-01&hasta=2026-11-13&pagina=3`,
    );
  });

  it("ignora valores invalidos sin romper la pantalla", () => {
    const parsed = parseLeadSearch({
      estado: "<script>",
      origen: "x",
      asignado: "otro",
      publicacion: "no-uuid",
      nuevos: "si",
      desde: "2026-13-45",
      pagina: "-3",
      q: "x".repeat(81),
    });
    expect(apiLeadQuery(parsed.query)).toBe("");
    expect(parsed.invalidRange).toBe(false);
  });

  it("acepta 'sin asignar' y el id de un usuario como asignado", () => {
    expect(parseLeadSearch({ asignado: "unassigned" }).filters.assignee).toBe("unassigned");
    expect(parseLeadSearch({ asignado: UUID }).filters.assignee).toBe(UUID);
  });

  it("un rango invertido se descarta y se avisa (la API lo rechazaria con 422)", () => {
    const parsed = parseLeadSearch({ desde: "2026-11-13", hasta: "2026-11-01" });
    expect(parsed.invalidRange).toBe(true);
    expect(parsed.filters.from).toBe("");
    expect(parsed.filters.to).toBe("");
    expect(apiLeadQuery(parsed.query)).toBe("");
  });

  it("toma el primer valor si el parametro viene repetido", () => {
    expect(parseLeadSearch({ estado: ["won", "lost"] }).filters.status).toBe("won");
  });
});

describe("enlaces de contacto", () => {
  it("WhatsApp y telefono salen del E.164; un telefono invalido no arma enlace", () => {
    expect(whatsappHref("+5493434123456")).toBe("https://wa.me/5493434123456");
    expect(telHref("+5493434123456")).toBe("tel:+5493434123456");
    expect(whatsappHref("343 412 3456")).toBeNull();
    expect(whatsappHref("javascript:alert(1)")).toBeNull();
    expect(telHref(null)).toBeNull();
  });

  it("mailto solo con un email bien formado y sin parametros inyectables", () => {
    expect(mailHref("laura@example.com")).toBe("mailto:laura@example.com");
    expect(mailHref("a@b.com?bcc=x@y.com")).toBeNull();
    expect(mailHref("sin-arroba")).toBeNull();
    expect(mailHref(null)).toBeNull();
  });
});

describe("fechas en la zona de la inmobiliaria", () => {
  it("formatea el instante UTC en la zona del tenant", () => {
    expect(formatDateTime("2026-11-13T13:42:00.000Z", "America/Argentina/Cordoba")).toBe(
      "13/11/2026 10:42",
    );
    expect(formatDateTime("2026-11-13T13:42:00.000Z", "America/Sao_Paulo")).toBe(
      "13/11/2026 10:42",
    );
    expect(formatDateTime("2026-11-13T02:30:00.000Z", "America/Argentina/Cordoba")).toBe(
      "12/11/2026 23:30",
    );
  });

  it("una zona desconocida o ausente cae en la de Argentina", () => {
    expect(resolveTimezone(undefined)).toBe("America/Argentina/Buenos_Aires");
    expect(resolveTimezone("Marte/Olimpo")).toBe("America/Argentina/Buenos_Aires");
    expect(resolveTimezone("America/Sao_Paulo")).toBe("America/Sao_Paulo");
  });

  it("convierte la hora de pared del formulario a un instante UTC", () => {
    expect(localToIso("2026-11-20T10:30", "America/Argentina/Cordoba")).toBe(
      "2026-11-20T13:30:00.000Z",
    );
    expect(localToIso("2026-11-20T10:30", "America/Sao_Paulo")).toBe("2026-11-20T13:30:00.000Z");
    // Cruza de dia: 22:00 en Argentina ya es el dia siguiente en UTC.
    expect(localToIso("2026-11-20T22:00", "America/Argentina/Cordoba")).toBe(
      "2026-11-21T01:00:00.000Z",
    );
  });

  it("rechaza lo que no es una fecha real", () => {
    expect(localToIso("2026-02-30T10:00", "America/Argentina/Cordoba")).toBeNull();
    expect(localToIso("2026-11-20", "America/Argentina/Cordoba")).toBeNull();
    expect(localToIso("", "America/Argentina/Cordoba")).toBeNull();
  });
});

describe("decodeAccessSubject · solo para pantalla", () => {
  const token = (payload: unknown) =>
    `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;

  it("lee `sub` si es un UUID", () => {
    expect(decodeAccessSubject(token({ sub: UUID }))).toBe(UUID);
  });

  it("devuelve null si falta, no es UUID o el token no se puede leer", () => {
    expect(decodeAccessSubject(token({}))).toBeNull();
    expect(decodeAccessSubject(token({ sub: "admin" }))).toBeNull();
    expect(decodeAccessSubject(undefined)).toBeNull();
    expect(decodeAccessSubject("a.b")).toBeNull();
    expect(decodeAccessSubject("a.%%%.c")).toBeNull();
  });
});
