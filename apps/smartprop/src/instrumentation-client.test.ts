import { describe, expect, it } from "vitest";
import { z } from "zod";

describe("instrumentation-client (Zod sin JIT en el navegador)", () => {
  it("activa `jitless` antes de construir cualquier schema", async () => {
    // El modulo corre una vez al cargar la app, antes de hidratar; aca se importa igual que lo hace Next.
    await import("./instrumentation-client");

    expect(z.config().jitless).toBe(true);
  });

  it("con `jitless` Zod no prueba `new Function` (la CSP no admite 'unsafe-eval')", async () => {
    await import("./instrumentation-client");
    // `allowsEval` es la prueba que dispara `kEvalViolation`: bajo `jitless` ni se intenta.
    expect(z.core.util.allowsEval.value).toBe(false);
  });

  it("los schemas siguen validando igual sin JIT", async () => {
    await import("./instrumentation-client");
    const schema = z.object({ email: z.email(), age: z.number().int().min(0) });

    expect(schema.safeParse({ email: "a@b.co", age: 3 }).success).toBe(true);
    expect(schema.safeParse({ email: "no", age: -1 }).success).toBe(false);
  });
});
