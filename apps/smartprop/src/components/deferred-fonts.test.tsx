// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeferredFonts } from "./deferred-fonts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DeferredFonts", () => {
  it("no dibuja nada", () => {
    const { container } = render(<DeferredFonts loadFonts={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });

  it("espera al evento load si la pagina todavia carga", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const loadFonts = vi.fn(() => Promise.resolve());
    render(<DeferredFonts loadFonts={loadFonts} />);
    expect(loadFonts).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("load"));
    expect(loadFonts).toHaveBeenCalledTimes(1);

    // Un segundo `load` no vuelve a pedirlas.
    window.dispatchEvent(new Event("load"));
    expect(loadFonts).toHaveBeenCalledTimes(1);
  });

  it("las pide enseguida si la pagina ya cargo", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
    const loadFonts = vi.fn(() => Promise.resolve());
    render(<DeferredFonts loadFonts={loadFonts} />);
    expect(loadFonts).toHaveBeenCalledTimes(1);
  });

  it("deja de escuchar al desmontarse", () => {
    vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const loadFonts = vi.fn(() => Promise.resolve());
    const { unmount } = render(<DeferredFonts loadFonts={loadFonts} />);
    unmount();

    window.dispatchEvent(new Event("load"));
    expect(loadFonts).not.toHaveBeenCalled();
  });
});
