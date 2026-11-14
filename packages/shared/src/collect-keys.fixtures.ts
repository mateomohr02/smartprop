import type { z } from "zod";

/** Ids de prueba válidos (UUID v4) para los tests de contratos. */
export const ID = {
  a: "550e8400-e29b-41d4-a716-446655440001",
  b: "550e8400-e29b-41d4-a716-446655440002",
  c: "550e8400-e29b-41d4-a716-446655440003",
  d: "550e8400-e29b-41d4-a716-446655440004",
} as const;

/** Todas las claves que un schema declara (recorre objetos, listas, uniones, opcionales y pipes). */
export function collectKeys(schema: z.ZodType, seen = new Set<z.ZodType>()): string[] {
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
    case "array":
      return collectKeys((schema as z.ZodArray).element as z.ZodType, seen);
    case "pipe":
      return [
        ...collectKeys((schema as z.ZodPipe).def.in as z.ZodType, seen),
        ...collectKeys((schema as z.ZodPipe).def.out as z.ZodType, seen),
      ];
    case "union":
      return (schema as z.ZodUnion).options.flatMap((o) => collectKeys(o as z.ZodType, seen));
    case "default":
      return collectKeys((schema as z.ZodDefault).unwrap() as z.ZodType, seen);
    case "record":
      return collectKeys((schema as z.ZodRecord).valueType as z.ZodType, seen);
    default:
      return [];
  }
}

/** Primer mensaje de error de un `safeParse` fallido (o `undefined` si pasó). */
export function firstIssue(result: {
  success: boolean;
  error?: { issues: { message: string; path: PropertyKey[] }[] };
}): { message: string; path: string } | undefined {
  const issue = result.error?.issues[0];
  return issue ? { message: issue.message, path: issue.path.join(".") } : undefined;
}
