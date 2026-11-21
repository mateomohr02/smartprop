import type { BrowserContext, Locator, Page } from "@playwright/test";
import { recordLogin } from "./login-budget";

/** Textos de la interfaz que las pruebas verifican (apps/smartprop/src/modules/auth/messages.ts y prototipo P0). */
export const TEXT = {
  invalidCredentials: "Email o contraseña incorrectos.",
  invalidCode: "El código es incorrecto o venció. Probá de nuevo.",
  loginTitle: "Ingresar a SmartProp",
  lockedPrefix: "Demasiados intentos. Probá de nuevo en",
  invalidLink: "El enlace no es válido, venció o ya se usó. Pedí uno nuevo.",
} as const;

export const SESSION_COOKIES = ["sp_access", "sp_refresh", "sp_2fa", "sp_profile"] as const;

export function loginForm(page: Page): {
  email: Locator;
  password: Locator;
  submit: Locator;
  alert: Locator;
} {
  return {
    email: page.getByLabel("Email"),
    password: page.getByLabel("Contraseña", { exact: true }),
    submit: page.getByRole("button", { name: /^Ingresar|Ingresando/ }),
    alert: page.locator("form").getByRole("alert"),
  };
}

/** Alerta de error de la pagina (excluye el anunciador de rutas de Next, que tambien es `role="alert"`). */
export function mainAlert(page: Page): Locator {
  return page.locator("main").getByRole("alert");
}

/**
 * Espera a que React haya hidratado el primer formulario de la pagina. Antes de eso un clic en "enviar"
 * dispara el submit nativo del navegador (un GET con los campos en la URL), no la Server Action: la prueba
 * saldria intermitente. Es una espera por condicion, no por tiempo.
 */
export async function waitForHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return form !== null && Object.keys(form).some((key) => key.startsWith("__reactProps$"));
  });
}

/** Abre una pagina de SmartProp y espera a que sus formularios esten hidratados. */
export async function openHydrated(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await waitForHydration(page);
}

/**
 * Hace clic en `trigger` y espera la respuesta de la Server Action que dispara (POST a la misma pagina con
 * la cabecera `Next-Action`). Devuelve cuando el servidor ya contesto, para no leer una alerta vieja.
 */
export async function clickAndWaitAction(page: Page, trigger: Locator): Promise<void> {
  const answered = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && "next-action" in response.request().headers(),
  );
  await trigger.click();
  await answered;
}

/** Completa y envia el formulario de login; devuelve cuando la Server Action respondio. */
export async function submitLogin(
  page: Page,
  smartpropUrl: string,
  email: string,
  password: string,
  query = "",
): Promise<void> {
  // Solo se anota (informe de `run-e2e.ts`): el formulario sale con la IP unica de la prueba y un login correcto pone en cero
  // el contador por email, asi que no puede agotar el limite (ver support/login-budget.ts).
  recordLogin({ email, via: "ui" });
  const form = loginForm(page);
  if (!page.url().startsWith(`${smartpropUrl}/ingresar`) || query) {
    await openHydrated(page, `${smartpropUrl}/ingresar${query}`);
  }
  await form.email.fill(email);
  await form.password.fill(password);
  await clickAndWaitAction(page, form.submit);
}

/** Cookies del navegador (incluye las httpOnly) por nombre. */
export async function cookiesByName(
  context: BrowserContext,
): Promise<Record<string, Awaited<ReturnType<BrowserContext["cookies"]>>[number]>> {
  const out: Record<string, Awaited<ReturnType<BrowserContext["cookies"]>>[number]> = {};
  for (const cookie of await context.cookies()) out[cookie.name] = cookie;
  return out;
}

/** Cookies de sesion que SIGUEN con valor (una borrada queda vacia o ausente). */
export async function liveSessionCookies(context: BrowserContext): Promise<string[]> {
  const jar = await cookiesByName(context);
  return SESSION_COOKIES.filter((name) => (jar[name]?.value ?? "") !== "");
}
