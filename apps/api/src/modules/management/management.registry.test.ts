import type { RequestHandler } from "express";
import { describe, expect, it } from "vitest";
import { RouteDefinitionError, createRouteRegistry } from "../../shared/http/route-registry.js";
import {
  MANAGEMENT_AGENT_ROUTES,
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
      .defineRoute({ method: "post", path: "/ping", roles: ["owner"], handler });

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
    expect(routes.find((r) => r.path.endsWith("/ping"))?.roles).toEqual(["owner"]);
    expect(findUngatedManagementRoutes(registry)).toEqual([]);
  });

  it("no admite un path absoluto ni sin barra inicial", () => {
    const routes = createManagementRouteRegistry(createRouteRegistry());
    expect(() =>
      routes.defineRoute({
        method: "get",
        path: `${MANAGEMENT_BASE_PATH}/x`,
        roles: ["owner"],
        handler,
      }),
    ).toThrow(ManagementRouteError);
    expect(() =>
      routes.defineRoute({ method: "get", path: "x", roles: ["owner"], handler }),
    ).toThrow(ManagementRouteError);
  });

  it("una ruta de gestion con un parametro sin recurso se rechaza (la validacion del registro sigue vigente)", () => {
    const routes = createManagementRouteRegistry(createRouteRegistry());
    expect(() =>
      routes.defineRoute({ method: "get", path: "/leases/:id", roles: ["owner"], handler }),
    ).toThrow(RouteDefinitionError);
  });

  it("una ruta duplicada se rechaza", () => {
    const routes = createManagementRouteRegistry(createRouteRegistry());
    routes.defineRoute({ method: "get", path: "/x", roles: ["owner"], handler });
    expect(() =>
      routes.defineRoute({ method: "get", path: "/x", roles: ["owner"], handler }),
    ).toThrow(RouteDefinitionError);
  });

  it("los roles son obligatorios: sin roles (o vacios) la ruta no se registra, y no hay un valor por defecto", () => {
    const registry = createRouteRegistry();
    const routes = createManagementRouteRegistry(registry);
    // El tipo ya lo impide; el registro lo vuelve a exigir en tiempo de ejecucion (JS, `any`, un spread descuidado).
    const withoutRoles = { method: "get", path: "/sin-roles", handler } as never;
    expect(() => routes.defineRoute(withoutRoles)).toThrow(ManagementRouteError);
    expect(() => routes.defineRoute({ method: "get", path: "/vacio", roles: [], handler })).toThrow(
      ManagementRouteError,
    );
    expect(listManagementRoutes(registry)).toEqual([]);
  });

  describe("findUngatedManagementRoutes (esqueleto de SEC-35)", () => {
    it("ninguna ruta de gestion admite al rol agent mientras no figure en la lista de excepciones", () => {
      // La ruta de prueba `/b` no figura en la lista real (la lista solo tiene rutas de modulos reales).
      expect(MANAGEMENT_AGENT_ROUTES.has(`GET ${MANAGEMENT_BASE_PATH}/b`)).toBe(false);
      const registry = createRouteRegistry();
      createManagementRouteRegistry(registry)
        .defineRoute({ method: "get", path: "/a", roles: ["owner", "admin"], handler })
        .defineRoute({ method: "get", path: "/b", roles: ["owner", "admin", "agent"], handler });
      expect(findUngatedManagementRoutes(registry)).toEqual([
        `GET ${MANAGEMENT_BASE_PATH}/b: incluye al rol agent sin estar en la lista de excepciones`,
      ]);
      // Una excepcion explicita (decision de diseño) la habilita; las demas siguen marcadas.
      expect(
        findUngatedManagementRoutes(registry, new Set([`GET ${MANAGEMENT_BASE_PATH}/b`])),
      ).toEqual([]);
    });

    it("detecta una ruta bajo /management declarada directo en el registro, sin feature ni suscripcion", () => {
      const registry = createRouteRegistry();
      registry.defineRoute({
        method: "get",
        path: `${MANAGEMENT_BASE_PATH}/sin-feature`,
        surface: "panel",
        roles: ["owner"],
        handler,
      });
      registry.defineRoute({
        method: "get",
        path: `${MANAGEMENT_BASE_PATH}/exenta`,
        surface: "panel",
        feature: MANAGEMENT_FEATURE,
        subscription: "exempt",
        roles: ["owner"],
        handler,
      });
      registry.defineRoute({
        method: "get",
        path: `${MANAGEMENT_BASE_PATH}/otra-feature`,
        surface: "panel",
        feature: "blog",
        roles: ["owner"],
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
