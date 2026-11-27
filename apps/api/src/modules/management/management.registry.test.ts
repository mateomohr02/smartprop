import type { RequestHandler } from "express";
import { describe, expect, it } from "vitest";
import { RouteDefinitionError, createRouteRegistry } from "../../shared/http/route-registry.js";
import {
  MANAGEMENT_BASE_PATH,
  MANAGEMENT_FEATURE,
  ManagementRouteError,
  createManagementRouteRegistry,
  findUngatedManagementRoutes,
  listManagementRoutes,
} from "./management.registry.js";

const handler: RequestHandler = (_req, res) => {
  res.json({ status: "success", data: null });
};

describe("router raiz de gestion · registro de rutas", () => {
  it("toda ruta declarada por el router de gestion queda bajo el prefijo, de panel, con suscripcion y la feature", () => {
    const registry = createRouteRegistry();
    createManagementRouteRegistry(registry)
      .defineRoute({ method: "get", path: "/settings", roles: ["owner", "admin"], handler })
      .defineRoute({ method: "post", path: "/ping", handler });

    const routes = listManagementRoutes(registry);
    expect(routes.map((r) => `${r.method} ${r.path}`)).toEqual([
      `post ${MANAGEMENT_BASE_PATH}/ping`,
      `get ${MANAGEMENT_BASE_PATH}/settings`,
    ]);
    for (const route of routes) {
      expect(route.surface).toBe("panel");
      expect(route.feature).toBe(MANAGEMENT_FEATURE);
      expect(route.subscription).toBe("required");
    }
    expect(routes.find((r) => r.path.endsWith("/settings"))?.roles).toEqual(["owner", "admin"]);
    expect(routes.find((r) => r.path.endsWith("/ping"))?.roles).toEqual([
      "owner",
      "admin",
      "agent",
    ]);
    expect(findUngatedManagementRoutes(registry)).toEqual([]);
  });

  it("no admite un path absoluto ni sin barra inicial", () => {
    const routes = createManagementRouteRegistry(createRouteRegistry());
    expect(() =>
      routes.defineRoute({ method: "get", path: `${MANAGEMENT_BASE_PATH}/x`, handler }),
    ).toThrow(ManagementRouteError);
    expect(() => routes.defineRoute({ method: "get", path: "x", handler })).toThrow(
      ManagementRouteError,
    );
  });

  it("una ruta de gestion con un parametro sin recurso se rechaza (la validacion del registro sigue vigente)", () => {
    const routes = createManagementRouteRegistry(createRouteRegistry());
    expect(() => routes.defineRoute({ method: "get", path: "/leases/:id", handler })).toThrow(
      RouteDefinitionError,
    );
  });

  it("una ruta duplicada se rechaza", () => {
    const routes = createManagementRouteRegistry(createRouteRegistry());
    routes.defineRoute({ method: "get", path: "/x", handler });
    expect(() => routes.defineRoute({ method: "get", path: "/x", handler })).toThrow(
      RouteDefinitionError,
    );
  });

  describe("findUngatedManagementRoutes (esqueleto de SEC-35)", () => {
    it("detecta una ruta bajo /management declarada directo en el registro, sin feature ni suscripcion", () => {
      const registry = createRouteRegistry();
      registry.defineRoute({
        method: "get",
        path: `${MANAGEMENT_BASE_PATH}/sin-feature`,
        surface: "panel",
        handler,
      });
      registry.defineRoute({
        method: "get",
        path: `${MANAGEMENT_BASE_PATH}/exenta`,
        surface: "panel",
        feature: MANAGEMENT_FEATURE,
        subscription: "exempt",
        handler,
      });
      registry.defineRoute({
        method: "get",
        path: `${MANAGEMENT_BASE_PATH}/otra-feature`,
        surface: "panel",
        feature: "blog",
        handler,
      });
      const problems = findUngatedManagementRoutes(registry);
      expect(problems).toHaveLength(3);
      expect(problems.join("\n")).toContain("sin-feature: no exige requireFeature('management')");
      expect(problems.join("\n")).toContain("exenta: no exige suscripcion");
      expect(problems.join("\n")).toContain("otra-feature: no exige requireFeature('management')");
    });

    it("detecta una ruta que usa la feature de gestion fuera del router raiz", () => {
      const registry = createRouteRegistry();
      registry.defineRoute({
        method: "get",
        path: "/api/v1/alquileres",
        surface: "panel",
        feature: MANAGEMENT_FEATURE,
        handler,
      });
      expect(findUngatedManagementRoutes(registry)).toEqual([
        `GET /api/v1/alquileres: usa la feature de gestion fuera de ${MANAGEMENT_BASE_PATH}`,
      ]);
    });

    it("una ruta de gestion que no es de panel ya la rechaza el registro (no llega a quedar registrada)", () => {
      const registry = createRouteRegistry();
      expect(() =>
        registry.defineRoute({
          method: "get",
          path: `${MANAGEMENT_BASE_PATH}/x`,
          surface: "internal",
          handler,
        }),
      ).toThrow(RouteDefinitionError);
      expect(findUngatedManagementRoutes(registry)).toEqual([]);
    });
  });
});
