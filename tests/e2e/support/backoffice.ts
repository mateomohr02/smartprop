import type { Page } from "@playwright/test";
import { expect } from "../fixtures";
import { totpFor } from "./totp";
import { clickAndWaitAction, submitLogin, waitForHydration } from "./ui";
import type { World } from "./world";

/**
 * Soporte de los E2E del backoffice (M9-04): login real del superadmin por la interfaz (contraseña + 2FA con el secreto
 * sembrado de SU cuenta; el 2FA es monotono, por eso cada spec usa una cuenta propia de `World.catalogAdmins`) y espera de
 * hidratacion de un formulario por su nombre accesible.
 */
export async function loginBackoffice(
  page: Page,
  smartpropUrl: string,
  world: World,
  key: keyof World["catalogAdmins"] & string,
): Promise<void> {
  const admin = world.catalogAdmins[key];
  if (!admin) throw new Error(`No hay superadmin sembrado para "${key}"`);
  await submitLogin(page, smartpropUrl, admin.email, world.password);
  await expect(page).toHaveURL(`${smartpropUrl}/ingresar/2fa`);
  await waitForHydration(page);
  await page.getByLabel("Código de verificación").fill(totpFor(admin.totpSecretBase32));
  await clickAndWaitAction(page, page.getByRole("button", { name: "Verificar" }));
  await expect(page).toHaveURL(`${smartpropUrl}/admin`);
  await expect(page.getByRole("heading", { name: "Inmobiliarias", level: 1 })).toBeVisible();
}

/** Abre una pagina del backoffice y espera a que el formulario con ese nombre accesible este hidratado. */
export async function openBackofficeForm(
  page: Page,
  url: string,
  formName: string | RegExp,
): Promise<void> {
  await page.goto(url);
  const form = page.getByRole("form", { name: formName });
  await expect(form).toBeVisible();
  await form.evaluate(async (element) => {
    const hydrated = () => Object.keys(element).some((key) => key.startsWith("__reactProps$"));
    for (let i = 0; i < 100 && !hydrated(); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!hydrated()) throw new Error("El formulario no se hidrato");
  });
}

export const ID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
