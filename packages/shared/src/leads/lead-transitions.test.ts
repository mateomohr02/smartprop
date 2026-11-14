import { describe, expect, it } from "vitest";
import {
  LEAD_STATUSES,
  LEAD_TRANSITIONS,
  LEAD_TRANSITION_TARGETS,
  canTransitionLead,
  checkLeadTransition,
  isLeadOpen,
  leadTransitionTargets,
  nextLeadStatusAfter,
  type LeadStatus,
  type LeadTransitionTarget,
} from "./index.js";
import type { UserRole } from "../enums/user-role.enum.js";

/** Aristas de L04, escritas a mano desde el diagrama: la tabla del código se compara contra ellas. */
const L04_EDGES: ReadonlyArray<readonly [LeadStatus, LeadTransitionTarget]> = [
  ["new", "contacted"],
  ["new", "lost"],
  ["contacted", "visit_scheduled"],
  ["contacted", "negotiating"],
  ["contacted", "lost"],
  ["visit_scheduled", "visited"],
  ["visit_scheduled", "contacted"],
  ["visit_scheduled", "lost"],
  ["visited", "negotiating"],
  ["visited", "visit_scheduled"],
  ["visited", "lost"],
  ["negotiating", "won"],
  ["negotiating", "lost"],
  ["lost", "contacted"],
];

describe("pipeline de leads (L04)", () => {
  it("la tabla coincide con las aristas del diagrama, ni una más ni una menos", () => {
    const actual = LEAD_STATUSES.flatMap((from) =>
      LEAD_TRANSITIONS[from].map((to) => `${from}>${to}`),
    );
    expect(actual.sort()).toEqual(L04_EDGES.map(([f, t]) => `${f}>${t}`).sort());
  });

  it("cada arista del diagrama es una transición válida para el agente", () => {
    for (const [from, to] of L04_EDGES) {
      expect(nextLeadStatusAfter(from, to), `${from}>${to}`).toBe(to);
      expect(canTransitionLead(from, to, "agent"), `${from}>${to}`).toBe(true);
    }
  });

  it("toda arista que no está en L04 se rechaza con INVALID_TRANSITION", () => {
    const valid = new Set(L04_EDGES.map(([f, t]) => `${f}>${t}`));
    for (const from of LEAD_STATUSES) {
      for (const to of LEAD_TRANSITION_TARGETS) {
        if (valid.has(`${from}>${to}`)) continue;
        const r = checkLeadTransition(from, to, "owner", to === "lost" ? "other" : null);
        expect(r, `${from}>${to}`).toEqual({ ok: false, code: "INVALID_TRANSITION" });
      }
    }
  });

  it("`won` es terminal y `new` nunca es destino", () => {
    expect(leadTransitionTargets("won")).toEqual([]);
    expect(checkLeadTransition("won", "contacted", "owner")).toEqual({
      ok: false,
      code: "INVALID_TRANSITION",
    });
    for (const from of LEAD_STATUSES) expect(LEAD_TRANSITIONS[from]).not.toContain("new");
  });

  it("un lead perdido se reabre solo hacia `contacted` y borra el motivo", () => {
    const r = checkLeadTransition("lost", "contacted", "admin");
    expect(r).toEqual({ ok: true, next: "contacted", lostReason: null, setsFirstResponse: false });
    expect(nextLeadStatusAfter("lost", "negotiating")).toBeNull();
  });

  it("perder exige motivo (VALIDATION_ERROR) y guarda el motivo recibido", () => {
    expect(checkLeadTransition("contacted", "lost", "agent")).toEqual({
      ok: false,
      code: "VALIDATION_ERROR",
    });
    expect(checkLeadTransition("contacted", "lost", "agent", null)).toEqual({
      ok: false,
      code: "VALIDATION_ERROR",
    });
    const ok = checkLeadTransition("contacted", "lost", "agent", "price");
    expect(ok).toEqual({ ok: true, next: "lost", lostReason: "price", setsFirstResponse: false });
  });

  it("un motivo de pérdida con otro destino es VALIDATION_ERROR", () => {
    expect(checkLeadTransition("new", "contacted", "agent", "price")).toEqual({
      ok: false,
      code: "VALIDATION_ERROR",
    });
  });

  it("firstResponseAt se fija en la primera salida de `new` (a `contacted` o a `lost`) y en ninguna otra", () => {
    const toContacted = checkLeadTransition("new", "contacted", "agent");
    const toLost = checkLeadTransition("new", "lost", "agent", "no_response");
    expect(toContacted.ok && toContacted.setsFirstResponse).toBe(true);
    expect(toLost.ok && toLost.setsFirstResponse).toBe(true);
    for (const [from, to] of L04_EDGES) {
      if (from === "new") continue;
      const r = checkLeadTransition(from, to, "agent", to === "lost" ? "other" : null);
      expect(r.ok && r.setsFirstResponse, `${from}>${to}`).toBe(false);
    }
  });

  it("owner, admin y agent mueven cualquier lead (D6); el superadmin no (D20)", () => {
    for (const role of ["owner", "admin", "agent"] as UserRole[]) {
      expect(canTransitionLead("new", "contacted", role)).toBe(true);
    }
    expect(checkLeadTransition("new", "contacted", "superadmin")).toEqual({
      ok: false,
      code: "FORBIDDEN",
    });
  });

  it("la existencia de la arista se evalúa antes que el rol", () => {
    expect(checkLeadTransition("won", "contacted", "superadmin")).toEqual({
      ok: false,
      code: "INVALID_TRANSITION",
    });
  });

  it("estados abiertos: todos menos `won` y `lost`", () => {
    expect(LEAD_STATUSES.filter(isLeadOpen)).toEqual([
      "new",
      "contacted",
      "visit_scheduled",
      "visited",
      "negotiating",
    ]);
  });
});
