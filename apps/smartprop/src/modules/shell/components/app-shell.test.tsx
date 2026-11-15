// @vitest-environment jsdom
import { buildBillingNotices } from "@smartprop/shared";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionProfile } from "@/lib/auth/cookies";
import { noticeView } from "@/modules/billing/lib/notices";

const { pathname } = vi.hoisted(() => ({ pathname: { current: "/panel" } }));
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));
vi.mock("@/modules/auth/actions/logout.action", () => ({ logoutAction: vi.fn() }));

import { AppShell } from "./app-shell";

type Status = NonNullable<SessionProfile["tenant"]>["status"];

function profile(status: Status, role: SessionProfile["role"] = "owner"): SessionProfile {
  return { name: "Ana Pérez", role, tenant: { slug: "inmobiliaria-mohr", status } };
}

function renderPanel(
  status: Status,
  options: {
    role?: SessionProfile["role"];
    notices?: Parameters<typeof AppShell>[0]["billingNotices"];
  } = {},
) {
  render(
    <AppShell
      area="panel"
      profile={profile(status, options.role)}
      billingNotices={options.notices ?? null}
    >
      <h1>Hola, Ana</h1>
    </AppShell>,
  );
}

beforeEach(() => {
  pathname.current = "/panel";
});

describe("AppShell · estado de suscripcion (L12 H2, D11)", () => {
  it.each([
    ["blocked", "Tu suscripción está vencida"],
    ["site_suspended", "Tu suscripción está vencida"],
    ["canceled", "Tu suscripción fue dada de baja"],
  ] as const)("%s: solo la pantalla de pago y 'Suscripción' activa", (status, title) => {
    renderPanel(status);
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Hola, Ana" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Inicio" })).toBeNull();
    expect(screen.getByRole("link", { name: "Suscripción" })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Ir a la pantalla de pago" }).getAttribute("href"),
    ).toBe("/panel/suscripcion");
  });

  it("bloqueado: en la ruta de pago se ve la pantalla de pago (el contenido de la ruta), no el aviso generico", () => {
    pathname.current = "/panel/suscripcion";
    renderPanel("blocked");
    expect(screen.getByRole("heading", { name: "Hola, Ana" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Ir a la pantalla de pago" })).toBeNull();
  });

  it.each(["/panel/leads", "/panel/propiedades", "/panel/metricas", "/panel/blog"])(
    "bloqueado: %s no muestra su contenido",
    (path) => {
      pathname.current = path;
      renderPanel("blocked");
      expect(screen.queryByRole("heading", { name: "Hola, Ana" })).toBeNull();
    },
  );

  it.each(["active", "past_due"] as const)("%s: el panel se muestra completo", (status) => {
    renderPanel(status);
    expect(screen.getByRole("heading", { name: "Hola, Ana" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Tu suscripción está vencida" })).toBeNull();
    expect(screen.getByRole("link", { name: "Inicio" })).toBeTruthy();
  });

  it("past_due: banner con la fecha limite de la API y enlace a la suscripcion", () => {
    const notices = buildBillingNotices({ status: "past_due", currentPeriodEnd: "2026-11-10" }).map(
      noticeView,
    );
    renderPanel("past_due", { notices });
    expect(
      screen.getByText(/Regularizá antes del 18\/11 para evitar el bloqueo del panel/),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver mi suscripción" }).getAttribute("href")).toBe(
      "/panel/suscripcion",
    );
  });

  it("past_due sin datos de la API (o agente): aviso por estado, sin fecha inventada", () => {
    renderPanel("past_due");
    expect(screen.getByRole("alert").textContent).not.toMatch(/\d{2}\/\d{2}/);
    expect(screen.getByRole("alert").textContent).toContain("Regularizá el pago");
  });

  it("agente: no ve el enlace a la suscripcion ni la pantalla de pago; se le pide avisar al dueño", () => {
    renderPanel("past_due", { role: "agent" });
    expect(screen.queryByRole("link", { name: "Ver mi suscripción" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("Pedile al dueño");
    renderPanel("blocked", { role: "agent" });
    expect(screen.queryByRole("link", { name: "Ir a la pantalla de pago" })).toBeNull();
  });

  it("bloqueado con aviso de la API: muestra la fecha hasta la que sigue online", () => {
    const notices = buildBillingNotices({ status: "blocked", currentPeriodEnd: "2026-11-10" }).map(
      noticeView,
    );
    renderPanel("blocked", { notices });
    expect(screen.getByText(/hasta el 26\/11/)).toBeTruthy();
  });
});
