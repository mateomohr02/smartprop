import { Router } from "express";
import { obj, requireBearer, str } from "../http.js";
import type { FakeState, VercelProject } from "../state.js";

/**
 * Fake de la API de Vercel (proyectos, dominios, variables, deployments, rollback).
 * Rutas bajo `/vercel`, con los mismos paths versionados que la API real.
 * Un dominio nace sin verificar; `POST /v9/projects/:id/domains/:domain/verify` lo verifica
 * (o `/__control/vercel/domains/:domain/verified` para simular el DNS ya propagado).
 */
export function vercelRouter(state: FakeState): Router {
  const router = Router();
  router.use(requireBearer);

  router.post("/v10/projects", (req, res) => {
    const name = str(obj(req.body)["name"]);
    if (!name) {
      res.status(400).json({ error: { code: "bad_request", message: "name required" } });
      return;
    }
    if ([...state.vercelProjects.values()].some((p) => p.name === name)) {
      res.status(409).json({ error: { code: "conflict", message: "project exists" } });
      return;
    }
    const id = state.nextId("prj");
    const project: VercelProject = {
      id,
      name,
      env: [],
      productionDeploymentId: null,
      settings: pickSettings(obj(req.body)),
    };
    state.vercelProjects.set(id, project);
    res.status(200).json({ id, name });
  });

  router.get("/v9/projects/:id", (req, res) => {
    const project = findProject(state, req.params.id);
    if (!project) {
      res.status(404).json({ error: { code: "not_found", message: "project not found" } });
      return;
    }
    res.json({ id: project.id, name: project.name });
  });

  // Actualiza la configuracion del proyecto (idempotente: converge a lo pedido) y la proteccion de la vista previa.
  router.patch("/v9/projects/:id", (req, res) => {
    const project = findProject(state, req.params.id);
    if (!project) {
      res.status(404).json({ error: { code: "not_found", message: "project not found" } });
      return;
    }
    const body = obj(req.body);
    project.settings = { ...project.settings, ...pickSettings(body) };
    if (typeof obj(body["passwordProtection"])["password"] === "string") {
      project.previewPasswordProtected = true;
    }
    res.json({ id: project.id, name: project.name });
  });

  router.post("/v10/projects/:id/env", (req, res) => {
    const project = findProject(state, req.params.id);
    if (!project) {
      res.status(404).json({ error: { code: "not_found", message: "project not found" } });
      return;
    }
    const body = obj(req.body);
    const key = str(body["key"]);
    if (!key) {
      res.status(400).json({ error: { code: "bad_request", message: "key required" } });
      return;
    }
    const target = Array.isArray(body["target"]) ? body["target"].map(String) : ["production"];
    project.env = project.env.filter((e) => e.key !== key);
    project.env.push({ key, value: str(body["value"]) ?? "", target });
    res.status(201).json({ created: { key, target } });
  });

  router.post("/v10/projects/:id/domains", (req, res) => {
    const project = findProject(state, req.params.id);
    const name = str(obj(req.body)["name"]);
    if (!project || !name) {
      res.status(project ? 400 : 404).json({ error: { code: "bad_request", message: "invalid" } });
      return;
    }
    if (state.vercelDomains.has(name)) {
      res.status(409).json({ error: { code: "domain_already_in_use", message: "domain exists" } });
      return;
    }
    state.vercelDomains.set(name, { name, projectId: project.id, verified: false });
    res.status(200).json({ name, projectId: project.id, verified: false });
  });

  router.get("/v9/projects/:id/domains/:domain", (req, res) => {
    const domain = state.vercelDomains.get(req.params.domain);
    if (!domain || domain.projectId !== findProject(state, req.params.id)?.id) {
      res.status(404).json({ error: { code: "not_found", message: "domain not found" } });
      return;
    }
    res.json(domain);
  });

  router.post("/v9/projects/:id/domains/:domain/verify", (req, res) => {
    const domain = state.vercelDomains.get(req.params.domain);
    if (!domain || domain.projectId !== findProject(state, req.params.id)?.id) {
      res.status(404).json({ error: { code: "not_found", message: "domain not found" } });
      return;
    }
    // Como en la real: verifica solo si el DNS ya apunta; aca eso lo decide el control.
    res.json(domain);
  });

  router.post("/v13/deployments", (req, res) => {
    const body = obj(req.body);
    const project =
      findProject(state, str(body["project"]) ?? "") ?? findProject(state, str(body["name"]) ?? "");
    if (!project) {
      res.status(404).json({ error: { code: "not_found", message: "project not found" } });
      return;
    }
    const target = str(body["target"]) ?? "preview";
    const id = state.nextId("dpl");
    state.vercelDeployments.set(id, {
      id,
      projectId: project.id,
      readyState: "READY",
      target,
      createdAt: Date.now(),
    });
    if (target === "production") project.productionDeploymentId = id;
    res.status(200).json({ id, readyState: "READY", target, url: `${id}.fake.vercel.test` });
  });

  router.get("/v13/deployments/:id", (req, res) => {
    const deployment = state.vercelDeployments.get(req.params.id);
    if (!deployment) {
      res.status(404).json({ error: { code: "not_found", message: "deployment not found" } });
      return;
    }
    res.json(deployment);
  });

  router.post("/v9/projects/:id/rollback/:deploymentId", (req, res) => {
    const project = findProject(state, req.params.id);
    const deployment = state.vercelDeployments.get(req.params.deploymentId);
    if (!project || !deployment || deployment.projectId !== project.id) {
      res.status(404).json({ error: { code: "not_found", message: "not found" } });
      return;
    }
    project.productionDeploymentId = deployment.id;
    res.status(201).json({ id: project.id, productionDeploymentId: deployment.id });
  });

  return router;
}

const SETTING_KEYS = [
  "framework",
  "rootDirectory",
  "productionBranch",
  "commandForIgnoringBuildStep",
  "gitRepository",
] as const;

/** Solo la configuracion del proyecto: nunca contrasenas ni valores secretos. */
function pickSettings(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(SETTING_KEYS.filter((k) => k in body).map((k) => [k, body[k]]));
}

export function findProject(state: FakeState, idOrName: string) {
  return (
    state.vercelProjects.get(idOrName) ??
    [...state.vercelProjects.values()].find((p) => p.name === idOrName)
  );
}
