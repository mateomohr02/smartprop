import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { loadMessages } from "@/i18n/messages";
import { PREVIEW_EXIT_PATH, PreviewBar } from "./preview-bar";

describe("PreviewBar", () => {
  it("con sesion: indica que es un borrador y ofrece salir con un enlace comun (no next/link: un prefetch cerraria la sesion)", async () => {
    const labels = (await loadMessages("es")).preview;
    const html = renderToStaticMarkup(<PreviewBar state="draft" labels={labels} />);
    expect(html).toContain('role="status"');
    expect(html).toContain('data-preview-bar="draft"');
    expect(html).toContain(labels.label);
    expect(html).toContain(`href="${PREVIEW_EXIT_PATH}"`);
    expect(html).toContain('rel="nofollow"');
    expect(html).toContain(labels.exit);
    expect(PREVIEW_EXIT_PATH).toBe("/api/preview/exit");
  });

  it("sesion vencida: avisa que se ve lo publicado", async () => {
    const labels = (await loadMessages("pt")).preview;
    const html = renderToStaticMarkup(<PreviewBar state="expired" labels={labels} />);
    expect(html).toContain('data-preview-bar="expired"');
    expect(html).toContain(labels.expired);
    expect(html).not.toContain(labels.label);
  });
});
