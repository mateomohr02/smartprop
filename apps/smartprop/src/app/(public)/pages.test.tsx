// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { seriousViolations } from "@/test/axe";
import CommercialLayout from "./layout";
import HomePage, { metadata as homeMetadata } from "./page";
import HowItWorksPage, { metadata as howMetadata } from "./como-funciona/page";
import PrivacyPage, { metadata as privacyMetadata } from "./privacidad/page";
import PlansPage, { metadata as plansMetadata } from "./planes/page";

vi.mock("@/modules/commercial/actions/submit-inquiry.action", () => ({
  submitInquiryAction: vi.fn(),
}));

function inLayout(page: React.ReactNode) {
  return render(<CommercialLayout>{page}</CommercialLayout>);
}

describe("sitio comercial", { timeout: 30_000 }, () => {
  it("home: un solo h1, nav principal, enlace para saltar al contenido y sin violaciones graves", async () => {
    const view = inLayout(<HomePage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("navigation", { name: "Principal" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Saltar al contenido" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Pedí una demo del panel" }).length).toBeGreaterThan(
      0,
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("planes: Base y Premium con los dos precios de setup; Pro y Full Proximamente sin precios", async () => {
    const view = inLayout(<PlansPage />);
    for (const slug of ["base", "premium"]) {
      const card = view.container.querySelector(`[data-plan="${slug}"]`) as HTMLElement;
      expect(within(card).getByText("Setup contratando en la llamada")).toBeTruthy();
      expect(within(card).getByText("Setup sin llamada")).toBeTruthy();
      expect(within(card).getByText("Abono mensual")).toBeTruthy();
      expect(within(card).queryByText("Próximamente")).toBeNull();
    }
    for (const slug of ["pro", "full"]) {
      const card = view.container.querySelector(`[data-plan="${slug}"]`) as HTMLElement;
      expect(within(card).getByText("Próximamente")).toBeTruthy();
      expect(within(card).queryByText("Abono mensual")).toBeNull();
    }
    // Precios de prueba avisados en la pagina.
    expect(screen.getByText(/valores de prueba/)).toBeTruthy();
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("como funciona: lista ordenada de pasos y sin violaciones graves", async () => {
    const view = inLayout(<HowItWorksPage />);
    expect(screen.getAllByRole("listitem").length).toBeGreaterThanOrEqual(6);
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("privacidad: un h1, secciones con titulo, borrador y marcadores visibles, y sin violaciones graves", async () => {
    const view = inLayout(<PrivacyPage />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Política de privacidad");
    expect(screen.getByRole("note").textContent).toMatch(/Borrador pendiente de revisión/);
    for (const name of [/razón social/, /CUIT/, /domicilio legal/, /email de contacto/]) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
    expect(view.container.textContent).toContain("[A COMPLETAR: CUIT]");
    for (const provider of [
      "Cloudinary",
      "Resend",
      "Mercado Pago",
      "Cloudflare",
      "Railway",
      "Vercel",
    ]) {
      expect(view.container.textContent).toContain(provider);
    }
    expect(view.container.textContent).toContain("Ley 25.326");
    const footer = within(screen.getByRole("navigation", { name: "Pie de página" }));
    expect(footer.getByRole("link", { name: "Política de privacidad" }).getAttribute("href")).toBe(
      "/privacidad",
    );
    expect(await seriousViolations(view.container)).toEqual([]);
  });

  it("ninguna pagina comercial pide noindex en su metadata (el entorno lo decide el layout raiz y las cabeceras)", () => {
    for (const meta of [homeMetadata, plansMetadata, howMetadata, privacyMetadata]) {
      expect(meta.robots).toBeUndefined();
      expect(meta.openGraph).toBeTruthy();
      expect(meta.alternates?.canonical).toBeTruthy();
    }
  });
});
