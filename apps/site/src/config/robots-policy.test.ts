import { describe, expect, it } from "vitest";
import {
  DISALLOWED_PATHS,
  SEARCH_AND_USER_BOTS,
  TRAINING_ONLY_BOTS,
  buildRobots,
} from "./robots-policy";

type Rule = {
  userAgent?: string | string[];
  allow?: string | string[];
  disallow?: string | string[];
};
const rulesOf = (robots: ReturnType<typeof buildRobots>): Rule[] =>
  Array.isArray(robots.rules) ? (robots.rules as Rule[]) : [robots.rules as Rule];
const agents = (rule: Rule) => [rule.userAgent ?? []].flat();

describe("buildRobots", () => {
  it("fuera de produccion bloquea todo y no declara sitemap", () => {
    const robots = buildRobots({ isProduction: false, siteUrl: "https://x.example" });
    expect(rulesOf(robots)).toEqual([{ userAgent: "*", disallow: "/" }]);
    expect(robots.sitemap).toBeUndefined();
  });

  describe("produccion", () => {
    const robots = buildRobots({ isProduction: true, siteUrl: "https://www.ejemplo.com.ar" });
    const rules = rulesOf(robots);

    it("declara el sitemap del dominio", () => {
      expect(robots.sitemap).toBe("https://www.ejemplo.com.ar/sitemap.xml");
    });

    it("permite los bots de busqueda y de usuario, con /api/ y las URLs con query bloqueadas", () => {
      const rule = rules.find((r) => agents(r).includes("OAI-SearchBot"))!;
      expect(agents(rule)).toEqual([...SEARCH_AND_USER_BOTS]);
      expect(rule.allow).toBe("/");
      expect(rule.disallow).toEqual([...DISALLOWED_PATHS]);
    });

    it("cubre los bots que D1.2 manda permitir", () => {
      for (const bot of [
        "Googlebot",
        "Bingbot",
        "OAI-SearchBot",
        "ChatGPT-User",
        "Claude-SearchBot",
        "Claude-User",
        "PerplexityBot",
        "Perplexity-User",
      ]) {
        expect(agents(rules.find((r) => r.allow === "/" && agents(r).includes(bot))!)).toContain(
          bot,
        );
      }
    });

    it("bloquea por completo los bots que solo entrenan modelos", () => {
      const rule = rules.find((r) => agents(r).includes("GPTBot"))!;
      expect(agents(rule)).toEqual([...TRAINING_ONLY_BOTS]);
      expect(rule.disallow).toBe("/");
      expect(rule.allow).toBeUndefined();
      for (const bot of ["GPTBot", "ClaudeBot", "Google-Extended", "CCBot"]) {
        expect(agents(rule)).toContain(bot);
      }
    });

    it("ningun bot esta a la vez permitido y bloqueado", () => {
      const allowed = new Set<string>(SEARCH_AND_USER_BOTS);
      for (const bot of TRAINING_ONLY_BOTS) expect(allowed.has(bot)).toBe(false);
    });

    it("el grupo general repite los Disallow (un bot con grupo propio ignora el *)", () => {
      const general = rules.find((r) => r.userAgent === "*")!;
      expect(general.allow).toBe("/");
      expect(general.disallow).toEqual(["/api/", "/*?"]);
    });
  });
});
