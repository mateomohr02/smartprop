import { describe, expect, it } from "vitest";
import {
  LISTING_STATUSES,
  LISTING_TRANSITION_TARGETS,
  USER_ROLES,
  ListingTransitionSchema,
  canDeleteListing,
  canTransition,
  checkTransition,
  nextStatusAfter,
  type ListingStatus,
  type ListingTransitionTarget,
} from "../index.js";

/** Aristas de L02 (draft → published, published ↔ paused, published|paused → closed). */
const VALID: ReadonlyArray<[ListingStatus, ListingTransitionTarget]> = [
  ["draft", "published"],
  ["published", "paused"],
  ["published", "closed"],
  ["paused", "published"],
  ["paused", "closed"],
];

describe("transiciones de publicación (L02): 4 estados x 3 destinos", () => {
  const combos = LISTING_STATUSES.flatMap((from) =>
    LISTING_TRANSITION_TARGETS.map((to) => [from, to] as const),
  );

  it("cubre las 12 combinaciones", () => {
    expect(combos).toHaveLength(12);
  });

  it.each(combos)("%s → %s: nextStatusAfter coincide con L02", (from, to) => {
    const valid = VALID.some(([f, t]) => f === from && t === to);
    expect(nextStatusAfter(from, to)).toBe(valid ? to : null);
  });

  it.each(combos)("%s → %s: owner y admin pueden si la arista existe", (from, to) => {
    const valid = VALID.some(([f, t]) => f === from && t === to);
    expect(canTransition(from, to, "owner")).toBe(valid);
    expect(canTransition(from, to, "admin")).toBe(valid);
  });

  it.each(combos)("%s → %s: el agente puede salvo cerrar (D10)", (from, to) => {
    const valid = VALID.some(([f, t]) => f === from && t === to);
    expect(canTransition(from, to, "agent")).toBe(valid && to !== "closed");
  });

  it.each(combos)("%s → %s: el superadmin nunca opera sobre publicaciones (D20)", (from, to) => {
    expect(canTransition(from, to, "superadmin")).toBe(false);
  });

  it("la tabla de roles cubre todos los roles", () => {
    expect(USER_ROLES).toHaveLength(4);
  });
});

describe("cierre irreversible (D15)", () => {
  it.each(LISTING_TRANSITION_TARGETS)("closed → %s responde LISTING_CLOSED para todo rol", (to) => {
    for (const role of USER_ROLES) {
      expect(checkTransition("closed", to, role)).toEqual({ ok: false, code: "LISTING_CLOSED" });
    }
  });

  it("una arista inexistente responde INVALID_TRANSITION, también para el agente", () => {
    expect(checkTransition("draft", "paused", "owner")).toEqual({
      ok: false,
      code: "INVALID_TRANSITION",
    });
    expect(checkTransition("published", "published", "agent")).toEqual({
      ok: false,
      code: "INVALID_TRANSITION",
    });
    expect(checkTransition("draft", "closed", "agent")).toEqual({
      ok: false,
      code: "INVALID_TRANSITION",
    });
  });

  it("el agente que intenta cerrar recibe FORBIDDEN", () => {
    expect(checkTransition("published", "closed", "agent")).toEqual({
      ok: false,
      code: "FORBIDDEN",
    });
  });

  it("una transición válida devuelve el estado siguiente", () => {
    expect(checkTransition("paused", "published", "agent")).toEqual({
      ok: true,
      next: "published",
    });
  });
});

describe("eliminar publicaciones", () => {
  it("solo un borrador y solo owner o admin", () => {
    expect(canDeleteListing("draft", "owner")).toBe(true);
    expect(canDeleteListing("draft", "admin")).toBe(true);
    expect(canDeleteListing("draft", "agent")).toBe(false);
    expect(canDeleteListing("draft", "superadmin")).toBe(false);
    for (const status of ["published", "paused", "closed"] as const) {
      expect(canDeleteListing(status, "owner")).toBe(false);
    }
  });
});

describe("ListingTransitionSchema", () => {
  it("válido: publicar sin motivo y cerrar con motivo", () => {
    expect(ListingTransitionSchema.safeParse({ to: "published" }).success).toBe(true);
    expect(ListingTransitionSchema.safeParse({ to: "closed", reason: "sold" }).success).toBe(true);
    expect(ListingTransitionSchema.safeParse({ to: "closed", reason: "rented" }).success).toBe(
      true,
    );
  });

  it("inválido: cerrar sin motivo", () => {
    const r = ListingTransitionSchema.safeParse({ to: "closed" });
    expect(r.success).toBe(false);
    if (!r.success) {
      expect(r.error.issues[0]?.message).toBe("Indicá si la propiedad se vendió o se alquiló");
      expect(r.error.issues[0]?.path).toEqual(["reason"]);
    }
  });

  it("inválido: motivo desconocido, motivo fuera del cierre y destino draft", () => {
    expect(ListingTransitionSchema.safeParse({ to: "closed", reason: "donated" }).success).toBe(
      false,
    );
    expect(ListingTransitionSchema.safeParse({ to: "paused", reason: "sold" }).success).toBe(false);
    expect(ListingTransitionSchema.safeParse({ to: "draft" }).success).toBe(false);
  });
});
