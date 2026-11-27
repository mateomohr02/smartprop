import { describe, expect, it } from "vitest";
import { buildHandoffPage, escapeHtml } from "./handoff-page";

describe("buildHandoffPage", () => {
  it("navega al destino con meta refresh, muestra el texto de carga y deja un enlace de respaldo", () => {
    const html = buildHandoffPage("https://example.test/smartprop/panel");
    expect(html).toContain(
      '<meta http-equiv="refresh" content="0;url=https://example.test/smartprop/panel">',
    );
    expect(html).toContain("Ingresando a tu panel…");
    expect(html).toContain('<a href="https://example.test/smartprop/panel">Continuar</a>');
    expect(html).toContain('lang="es"');
  });

  it("no lleva scripts", () => {
    expect(buildHandoffPage("https://example.test/smartprop/panel")).not.toMatch(/<script/i);
  });

  it("escapa el destino en el atributo y en el enlace", () => {
    const html = buildHandoffPage("https://x.test/a\"><script>alert(1)</script>&b='c");
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain('a">');
    expect(html).toContain("&quot;&gt;&lt;script&gt;");
    expect(html).toContain("&amp;b=&#39;c");
  });
});

describe("escapeHtml", () => {
  it("escapa los cinco caracteres peligrosos", () => {
    expect(escapeHtml(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
  });
});
