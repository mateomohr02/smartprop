import type { Page } from "@playwright/test";
import { expect } from "../fixtures";
import { totpStep } from "../../../apps/api/src/shared/crypto/index.js";
import { TestDb } from "./db";
import { totpFor } from "./totp";
import { clickAndWaitAction, submitLogin, waitForHydration } from "./ui";
import type { World, WorldSuperadmin } from "./world";

const STEP_MS = 30_000;

/**
 * Codigo TOTP que la API va a aceptar. El 2FA es monotono (D21: cada codigo sirve una vez y el paso tiene que ser mayor que el
 * ultimo aceptado, `User.totpLastStep`) y la API tolera +-1 paso. Si el paso actual ya se uso, se manda el del paso siguiente
 * (dentro de la ventana); si tambien se uso, se espera al proximo paso. La proteccion contra reuso NO se toca.
 */
async function nextTotpCode(world: World, admin: WorldSuperadmin): Promise<string> {
  const db = await TestDb.connect(world.db.migratorUri);
  try {
    for (;;) {
      const now = Date.now();
      const current = totpStep(now);
      const row = await db.one<{ last: string | null }>(
        `SELECT "totpLastStep"::text AS last FROM "User" WHERE "id" = $1`,
        [admin.id],
      );
      const last = row.last === null ? -1 : Number(row.last);
      const offset = Math.max(0, last + 1 - current);
      if (offset <= 1) return totpFor(admin.totpSecretBase32, offset, now);
      await new Promise((resolve) => setTimeout(resolve, (current + 1) * STEP_MS - now + 250));
    }
  } finally {
    await db.end();
  }
}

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
  await page.getByLabel("Código de verificación").fill(await nextTotpCode(world, admin));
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
