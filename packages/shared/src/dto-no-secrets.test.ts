import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  LoginSuccessSchema,
  RefreshResponseSchema,
  SessionDtoSchema,
  TenantDtoSchema,
  UserDtoSchema,
} from "./index.js";

/** Campos 🟠/🔴 que ningún DTO de salida puede declarar (docs/modelo-datos.md §4.1). */
const FORBIDDEN_KEYS = [
  "passwordHash",
  "totpSecretEnc",
  "totpSecret",
  "revalidateSecretEnc",
  "tokenHash",
  "refreshToken",
  "accessToken",
  "password",
];

function collectKeys(schema: z.ZodType, seen = new Set<z.ZodType>()): string[] {
  if (seen.has(schema)) return [];
  seen.add(schema);
  const def = (schema as { def: { type: string } }).def;
  switch (def.type) {
    case "object": {
      const shape = (schema as z.ZodObject).shape;
      return Object.entries(shape).flatMap(([k, v]) => [k, ...collectKeys(v as z.ZodType, seen)]);
    }
    case "optional":
    case "nullable":
      return collectKeys((schema as z.ZodOptional).unwrap() as z.ZodType, seen);
    case "pipe":
      return collectKeys((schema as z.ZodPipe).def.in as z.ZodType, seen);
    case "union":
      return (schema as z.ZodUnion).options.flatMap((o) => collectKeys(o as z.ZodType, seen));
    default:
      return [];
  }
}

describe("DTOs de salida no exponen secretos", () => {
  it.each([
    ["UserDto", UserDtoSchema],
    ["TenantDto", TenantDtoSchema],
    ["SessionDto", SessionDtoSchema],
    ["LoginSuccess", LoginSuccessSchema],
    ["RefreshResponse", RefreshResponseSchema],
  ] as const)("%s no declara campos prohibidos", (_name, schema) => {
    const keys = collectKeys(schema);
    expect(keys.length).toBeGreaterThan(0);
    for (const forbidden of FORBIDDEN_KEYS) expect(keys).not.toContain(forbidden);
  });
});
