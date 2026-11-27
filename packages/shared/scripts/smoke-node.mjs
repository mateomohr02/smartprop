// Prueba de humo: Node puro (sin tsx ni vitest) resuelve @smartprop/shared y sus subpaths.
// Requiere haber corrido `pnpm --filter @smartprop/shared build`.
import * as root from "@smartprop/shared";
import * as enums from "@smartprop/shared/enums";
import * as common from "@smartprop/shared/common";
import * as http from "@smartprop/shared/http";
import * as tenants from "@smartprop/shared/tenants";
import * as users from "@smartprop/shared/users";
import * as auth from "@smartprop/shared/auth";
import * as catalog from "@smartprop/shared/catalog";

import * as inventory from "@smartprop/shared/inventory";
import * as site from "@smartprop/shared/site";
import * as leads from "@smartprop/shared/leads";
import * as metrics from "@smartprop/shared/metrics";
import * as admin from "@smartprop/shared/admin";
import * as management from "@smartprop/shared/management";

const checks = [
  ["@smartprop/shared/admin", admin.CreateAdminTenantSchema],
  ["@smartprop/shared/management", management.splitByShares],
  ["@smartprop/shared/metrics", metrics.BeaconEventSchema],
  ["@smartprop/shared/leads", leads.PublicLeadRequestSchema],
  ["@smartprop/shared/inventory", inventory.CreateListingSchema],
  ["@smartprop/shared/site", site.TenantSiteSchema],
  ["@smartprop/shared", root.UserRoleSchema],
  ["@smartprop/shared/enums", enums.ErrorSourceSchema],
  ["@smartprop/shared/common", Object.values(common)[0]],
  ["@smartprop/shared/http", http.apiSuccessSchema],
  ["@smartprop/shared/tenants", tenants.TenantDtoSchema],
  ["@smartprop/shared/users", Object.values(users)[0]],
  ["@smartprop/shared/auth", auth.LoginSchema],
  ["@smartprop/shared/catalog", catalog.CreateNeighborhoodSchema],
];

for (const [name, value] of checks) {
  if (value === undefined) {
    console.error(`FALLO: ${name} no expone lo esperado`);
    process.exit(1);
  }
  process.stdout.write(`ok ${name}\n`);
}

if (
  !root.ErrorSourceSchema.safeParse("api").success ||
  root.ErrorSourceSchema.safeParse("x").success
) {
  console.error("FALLO: ErrorSourceSchema no valida como se espera");
  process.exit(1);
}
process.stdout.write("ok validacion con Zod en runtime\n");
