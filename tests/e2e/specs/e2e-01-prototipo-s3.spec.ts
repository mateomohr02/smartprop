import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "../fixtures";
import {
  asVisitor,
  fillInquiry,
  inquirySlot,
  inquirySubmit,
  openInquiry,
  stubTurnstile,
} from "../support/inquiry";
import { detailUrl, seedListing, stubExternalImages, uniqueTitle } from "../support/site";

/**
 * Cotejo del formulario de consulta de S3 (M5-04) con el prototipo (`docs/prototipo/index.html`, estrategia §7 punto 5).
 * El prototipo es la fuente: cada texto se comprueba contra el prototipo (si el prototipo cambia, la prueba lo nota) y debe
 * estar en el sitio real. Las DIFERENCIAS declaradas estan al final con su motivo; la prueba falla si cambian. No se
 * «arregla» cambiando el prototipo: se reportan. Los cinco estados del formulario (reposo, invalido, enviando, falla, exito)
 * se recorren con el sitio real; la respuesta del servidor se simula solo para los estados que dependen de ella.
 */
const PROTOTYPE = readFileSync(
  fileURLToPath(new URL("../../../docs/prototipo/index.html", import.meta.url)),
  "utf8",
);
const proto = (text: string): string => {
  expect(PROTOTYPE, `el prototipo ya no dice «${text}»`).toContain(text);
  return text;
};

test.describe("Cotejo con el prototipo · S3 formulario de consulta", () => {
  test("los cinco estados (reposo, invalido, enviando, falla, exito) dicen lo mismo que el prototipo, salvo las diferencias declaradas", async ({
    api,
    world,
    db,
    page,
    clientIp,
  }) => {
    const listing = await seedListing({ api, world, db }, "A", {
      title: uniqueTitle("Casa cotejo S3"),
    });
    await stubTurnstile(page);
    await asVisitor(page, clientIp);
    await stubExternalImages(page);
    await openInquiry(page, detailUrl("A", listing));
    const form = inquirySlot(page);

    // Reposo: campos, rotulos y el consentimiento.
    for (const label of ["Nombre", "Email", "Teléfono", "Mensaje"]) {
      proto(`>${label}</label>`);
      await expect(form.getByLabel(label, { exact: true })).toBeVisible();
    }
    await expect(form.getByLabel("Email")).toHaveAttribute("type", "email");
    await expect(form.getByLabel("Teléfono")).toHaveAttribute("type", "tel");
    await expect(form.getByLabel("Nombre")).toHaveAttribute("autocomplete", "name");
    await expect(form.getByLabel("Email")).toHaveAttribute("autocomplete", "email");
    await expect(form.getByLabel("Teléfono")).toHaveAttribute("autocomplete", "tel");
    const consent = proto("Acepto que la inmobiliaria use mis datos para responder esta consulta.");
    await expect(form.getByLabel(/Acepto que la inmobiliaria/)).toBeVisible();
    await expect(form).toContainText(consent);
    await expect(form.getByRole("link", { name: "Política de privacidad" })).toBeVisible();
    proto("Política de privacidad");
    await expect(form.getByRole("button", { name: proto("Enviar consulta") })).toBeVisible();
    // Diferencia declarada (3): el honeypot lleva el rotulo «Website» (solo para lectores que lo ignoran por `aria-hidden`).
    await expect(form.locator("label", { hasText: "Website" })).toHaveCount(1);
    // Honeypot: fuera de pantalla, fuera del orden de tabulacion y oculto a lectores de pantalla.
    proto('name="website" tabindex="-1" autocomplete="off" aria-hidden="true"');
    const honeypot = form.locator('input[name="website"]');
    await expect(honeypot).toHaveAttribute("tabindex", "-1");
    await expect(honeypot).toHaveAttribute("autocomplete", "off");
    // Diferencia declarada: el prototipo oculta el input con `aria-hidden` propio y `left:-9999px`; el sitio lo oculta con el
    // contenedor (`aria-hidden="true"` + `sr-only`). Mismo efecto: fuera de pantalla y de lectores de pantalla.
    await expect(honeypot.locator("xpath=ancestor::div[@aria-hidden='true']")).toHaveCount(1);
    // Turnstile invisible: el prototipo lo avisa con una nota. Diferencia declarada de redaccion: el sitio dice «Protegido por
    // Turnstile.» (sin «(invisible)»: el visitante no ve ningun desafio).
    proto("Protegido por Turnstile (invisible)");
    await expect(form).toContainText("Protegido por Turnstile.");
    // El mensaje viene precargado como en el prototipo.
    await expect(form.getByLabel("Mensaje")).toHaveValue(
      proto("Hola, me interesa esta propiedad."),
    );

    // Invalido: sin consentimiento y sin email ni telefono (textos del prototipo).
    await inquirySubmit(page).click();
    await expect(form).toContainText(proto("Tenés que aceptar para enviar la consulta."));
    await expect(form).toContainText(proto("Ingresá un email válido o un teléfono."));
    await expect(form.getByLabel(/Acepto que la inmobiliaria/)).toHaveAttribute(
      "aria-invalid",
      "true",
    );

    // Enviando: boton deshabilitado «Enviando…» mientras el servidor responde (se retiene la respuesta).
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/leads", async (route) => {
      await held;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ state: { status: "error", reason: "unavailable" } }),
      });
    });
    await fillInquiry(page, { name: "Persona Cotejo", email: "cotejo@example.com", consent: true });
    await inquirySubmit(page).click();
    const sending = form.getByRole("button", { name: /Enviando/ });
    await expect(sending).toBeDisabled();
    await expect(sending).toHaveAttribute("aria-busy", "true");
    proto("Enviando…");

    // Falla (API caida / Cloudflare caido): mensaje con el respaldo de WhatsApp y telefono; el boton vuelve.
    release();
    const alert = form.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("No pudimos enviar tu consulta");
    await expect(alert).toContainText("WhatsApp");
    proto("No pudimos enviar tu consulta. Escribinos por");
    await expect(form.getByRole("button", { name: "Enviar consulta" })).toBeEnabled();

    // Exito: el mismo texto del prototipo.
    await page.unroute("**/api/leads");
    await page.route("**/api/leads", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ state: { status: "success" } }),
      }),
    );
    await inquirySubmit(page).click();
    const ok = form.getByRole("status");
    await expect(ok).toContainText(proto("¡Recibimos tu consulta!"));
    await expect(ok).toContainText("confirmación por email");
    proto(
      "Te enviamos una confirmación por email. La inmobiliaria te va a contactar a la brevedad.",
    );

    // DIFERENCIAS DECLARADAS con el prototipo (la prueba falla si cambian): (1) el honeypot se oculta con su contenedor
    // (`aria-hidden` + `sr-only`) y no con el estilo del input; (2) la nota de Turnstile dice «Protegido por Turnstile.»;
    // (3) el honeypot lleva el rotulo «Website» (solo para lectores de pantalla que lo ignoran por `aria-hidden`).
  });
});
