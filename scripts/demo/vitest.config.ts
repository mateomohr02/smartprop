import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // El seed hashea de verdad con bcryptjs (JS puro, costo 10) varias veces por corrida. En el runner de CI, con el
    // resto del monorepo en paralelo, un test pasa los 5 s por defecto aunque localmente tarde menos de 1 s. Se da mas
    // tiempo en lugar de bajar el costo o mockear bcrypt, para seguir probando el hash real.
    testTimeout: 30_000,
  },
});
