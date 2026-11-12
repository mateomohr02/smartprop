// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SessionProfile } from "@/lib/auth/cookies";

vi.mock("next/navigation", () => ({ usePathname: () => "/panel" }));
vi.mock("@/modules/auth/actions/logout.action", () => ({ logoutAction: vi.fn() }));

import { AppShell } from "./app-shell";

function profile(status: NonNullable<SessionProfile["tenant"]>["status"]): SessionProfile {
  return { name: "Ana Pérez", role: "owner", tenant: { slug: "inmobiliaria-mohr", status } };
}

function renderPanel(status: NonNullable<SessionProfile["tenant"]>["status"]) {
  render(
    <AppShell area="panel" profile={profile(status)}>
      <h1>Hola, Ana</h1>
    </AppShell>,
  );
}

describe("AppShell · estado de suscripcion (L12 H2)", () => {
  it.each(["blocked", "site_suspended", "canceled"] as const)(
    "%s: solo la pantalla de pago y 'Suscripción' activa",
    (status) => {
      renderPanel(status);
      expect(screen.getByRole("heading", { name: "Tu suscripción está vencida" })).toBeTruthy();
      expect(screen.queryByRole("heading", { name: "Hola, Ana" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Inicio" })).toBeNull();
      expect(screen.getByRole("link", { name: "Suscripción" })).toBeTruthy();
    },
  );

  it.each(["active", "past_due"] as const)("%s: el panel se muestra completo", (status) => {
    renderPanel(status);
    expect(screen.getByRole("heading", { name: "Hola, Ana" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Tu suscripción está vencida" })).toBeNull();
    expect(screen.getByRole("link", { name: "Inicio" })).toBeTruthy();
  });
});
