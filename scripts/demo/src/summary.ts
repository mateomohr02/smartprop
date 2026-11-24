import { describeAccounts, sendsReal, type DemoAccounts } from "./accounts.js";
import { portsFor, urlsFor } from "./config.js";
import { totp } from "./crypto.js";
import {
  DEMO_PILOT_TENANT,
  DEMO_PUBLIC_TENANTS,
  DEMO_REAL_TENANT,
  DEMO_TENANTS,
  sitePortOf,
  userEmail,
} from "./seed-db.js";
import type { DemoState } from "./state.js";

/**
 * Resumen que imprime `pnpm demo` al terminar, como lineas de texto (separado del CLI para poder probarlo). D44: lista
 * aparte las tres demos publicas (con la URL de su sitio) y las inmobiliarias de prueba. Las direcciones reales de
 * D30 y D44.4 NUNCA salen aca: solo «configurada» o «no configurada».
 */
export function summaryLines(state: DemoState, accounts: DemoAccounts): string[] {
  const lines: string[] = [];
  const log = (line = ""): void => {
    lines.push(line);
  };
  const u = urlsFor(state.portBase);
  const pw = state.password;
  log();
  log("==================== DEMO SMARTPROP (local, ficticia) ====================");
  const p = portsFor(state.portBase);
  const demoUrl = (tenant: (typeof DEMO_PUBLIC_TENANTS)[number]): string => {
    const host = tenant.key === "smartprop" ? "smartprop" : tenant.slug;
    return `http://${host}.localhost:${String(sitePortOf(tenant.key, p))}`;
  };
  log("DEMOS PUBLICAS (D44: las tres que muestra la landing)");
  for (const tenant of DEMO_PUBLIC_TENANTS) {
    if (!state.tenants[tenant.key as "smartprop" | "costa" | "altos"]) continue;
    const label = `${tenant.name} (${tenant.key === "smartprop" ? "classic" : tenant.key === "costa" ? "editorial" : "essential"})`;
    log(`  Sitio ${label.padEnd(42)} ${demoUrl(tenant)}`);
  }
  log("  (la landing local las lee de NEXT_PUBLIC_DEMO_SITE_URL_CLASSIC, _EDITORIAL y _ESSENTIAL)");
  log();
  log("INMOBILIARIAS DE PRUEBA (aislamiento y pagos; no son demos publicas)");
  log(`  Sitio Del Norte (al dia, plan Premium)   ${u.siteNorte}`);
  log(`  Sitio Costa Sur (en mora, plan Base)     ${u.siteSur}`);
  if (state.tenants.real) {
    log(`  Sitio Prueba Real (cuentas reales, D30)  ${u.siteReal}`);
  }
  log();
  log(`Comercial / login / panel / admin        ${u.smartprop}   (/panel · /admin)`);
  log(`API                                      ${u.api}/health`);
  log(`Mailpit (emails de la demo)              ${u.mailpit}`);
  log();
  for (const line of describeAccounts(accounts)) log(line);
  log();
  log("Cuentas (contrasena unica, FICTICIA, generada en esta instalacion):");
  for (const t of DEMO_TENANTS) {
    log(`  ${t.name}`);
    for (const role of ["owner", "admin", "agent"] as const)
      log(`    ${role.padEnd(6)} ${userEmail(t.slug, role)}`);
  }
  for (const t of DEMO_PUBLIC_TENANTS) {
    if (!state.tenants[t.key as "smartprop" | "costa" | "altos"]) continue;
    log(`  ${t.name} (demo publica)`);
    for (const role of ["owner", "agent"] as const) {
      const real =
        t.key === "smartprop" && role === "owner" && accounts.identities.smartpropOwnerEmail;
      log(
        `    ${role.padEnd(6)} ${real ? "(direccion real configurada: sin contrasena conocida, usa «recuperar contrasena»)" : userEmail(t.slug, role)}`,
      );
    }
  }
  if (state.tenants.pilot) {
    log(`  ${DEMO_PILOT_TENANT.name} (piloto D43: sin suscripcion ni configuracion pagada)`);
    log(`    owner  ${userEmail(DEMO_PILOT_TENANT.slug, "owner")}`);
  }
  if (state.tenants.real) {
    log(`  ${DEMO_REAL_TENANT.name}`);
    log(`    owner  ${userEmail(DEMO_REAL_TENANT.slug, "owner")}`);
    const users = accounts.realUsers;
    if (users) {
      const where = (address: string): string =>
        sendsReal(accounts, address) ? "email REAL enviado" : "email en Mailpit";
      log(
        `    admin y agente: invitaciones pendientes con las direcciones de DEMO_REAL_* (no se muestran): admin ${where(users.adminEmail)}, agente ${where(users.agentEmail)}.`,
      );
      log("    Aceptalas desde el enlace del email y elegi tu contrasena.");
    }
  }
  // D44.4: con la cuenta real configurada la direccion NO se imprime (ni en el otpauth: el nombre de la cuenta va generico).
  const realSuperadmin = accounts.identities.superadminEmail !== null;
  log(
    realSuperadmin
      ? "  Superadmin   (direccion real configurada: sin contrasena conocida, usa «recuperar contrasena»)"
      : `  Superadmin   ${state.superadmin.email}`,
  );
  log(
    `  Contrasena   ${pw}${realSuperadmin ? "   (las cuentas de ejemplo; no la del superadmin ni la del dueno real)" : ""}`,
  );
  const otpLabel = realSuperadmin ? "superadmin" : state.superadmin.email;
  log(
    `  2FA superadmin: secreto ${state.superadmin.totpSecret} (otpauth://totp/SmartProp%20Demo:${otpLabel}?secret=${state.superadmin.totpSecret}&issuer=SmartProp%20Demo)`,
  );
  log(`  Codigo vigente ahora: ${totp(state.superadmin.totpSecret)}   (pnpm demo totp)`);
  log("===========================================================================");
  log(
    "Detener: pnpm demo:stop · Volver al inicio: pnpm demo:reset · Guion: docs/desarrollo/demo-final.md",
  );
  return lines;
}
