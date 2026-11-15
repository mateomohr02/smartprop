import type { Locator, Page } from "@playwright/test";
import { URLS } from "../environment";

/**
 * Ayudas del formulario de consulta de S3 y del servidor de fakes para los E2E de M5-06 (emails con Mailpit). Son
 * las mismas tecnicas que `e2e-01-sitio-formulario` (sin importar ese archivo: un spec no se importa desde otro).
 */
const TURNSTILE_URL = /^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/;

/** Reemplaza el script de Turnstile por uno falso que entrega el token elegido (`fake-turnstile-valid` pasa). */
export async function stubTurnstile(page: Page, answer = "fake-turnstile-valid"): Promise<void> {
  await page.route(TURNSTILE_URL, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: `(function () {
        var options = null;
        window.turnstile = {
          render: function (el, o) { options = o; return "w1"; },
          execute: function () { setTimeout(function () { options.callback(${JSON.stringify(answer)}); }, 0); },
          reset: function () {},
          remove: function () {},
        };
      })();`,
    }),
  );
}

/** El navegador manda su IP como la mandaria la plataforma (`x-real-ip`, que el sitio de pruebas toma como IP del visitante). */
export async function asVisitor(page: Page, ip: string): Promise<void> {
  await page.route("**/api/leads", (route) =>
    route.continue({ headers: { ...route.request().headers(), "x-real-ip": ip } }),
  );
}

export const inquirySlot = (page: Page): Locator => page.locator('[data-slot="inquiry-form"]');

/** Abre un detalle y espera a que el formulario este hidratado (antes de hidratar un clic no hace nada). */
export async function openInquiry(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => {
    const form = document.querySelector('[data-slot="inquiry-form"] form');
    return form !== null && Object.keys(form).some((key) => key.startsWith("__reactProps$"));
  });
}

export async function fillInquiry(
  page: Page,
  values: { name?: string; email?: string; phone?: string; message?: string; consent?: boolean },
): Promise<void> {
  const form = inquirySlot(page);
  if (values.name !== undefined) await form.getByLabel("Nombre").fill(values.name);
  if (values.email !== undefined) await form.getByLabel("Email").fill(values.email);
  if (values.phone !== undefined) await form.getByLabel("Teléfono").fill(values.phone);
  if (values.message !== undefined) await form.getByLabel("Mensaje").fill(values.message);
  if (values.consent) await form.getByLabel(/Acepto que la inmobiliaria/).check();
}

export const inquirySubmit = (page: Page): Locator =>
  inquirySlot(page).getByRole("button", { name: /Enviar consulta|Enviando/ });

/** Quita TODAS las fallas inyectadas (ninguna otra prueba E2E las usa): si sobrara alguna, no contamina a la siguiente. */
export async function clearFaults(): Promise<void> {
  await fetch(`${URLS.fakes}/__control/faults`, { method: "DELETE" });
}

/**
 * Hace fallar al Resend FALSO `times` veces con `status` (solo `POST /emails`). Se consume solo: no hay que limpiarlo, y
 * no toca las fallas de otros servicios del mismo servidor de fakes (que otras pruebas pueden estar usando).
 */
export async function failResend(status: number, times: number): Promise<void> {
  const response = await fetch(`${URLS.fakes}/__control/faults`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ service: "resend", status, times, pathContains: "/emails" }),
  });
  if (response.status !== 201)
    throw new Error(`No se pudo inyectar la falla: ${String(response.status)}`);
}
