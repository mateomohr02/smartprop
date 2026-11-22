// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { LIVE_REFRESH_INTERVAL_MS, LIVE_REFRESH_MIN_GAP_MS, LiveRefresh } from "./live-refresh";

function setVisibility(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-14T12:00:00Z"));
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("metricas en tiempo real: refresco del panel", () => {
  it("no dibuja nada y no pide datos al montar (la pagina ya los trae)", () => {
    const view = render(<LiveRefresh />);
    expect(view.container.innerHTML).toBe("");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("pide los datos de nuevo cada ~60 s mientras la pestana esta visible", () => {
    render(<LiveRefresh />);
    act(() => void vi.advanceTimersByTime(LIVE_REFRESH_INTERVAL_MS - 1));
    expect(refresh).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(LIVE_REFRESH_INTERVAL_MS * 2));
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("con la pestana oculta no pide nada; al volver pide de inmediato y retoma el ritmo", () => {
    render(<LiveRefresh />);
    act(() => setVisibility("hidden"));
    act(() => void vi.advanceTimersByTime(LIVE_REFRESH_INTERVAL_MS * 5));
    expect(refresh).not.toHaveBeenCalled();
    act(() => setVisibility("visible"));
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(LIVE_REFRESH_INTERVAL_MS));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("al volver el foco de la ventana pide de inmediato, pero no dos veces seguidas", () => {
    render(<LiveRefresh />);
    act(() => void vi.advanceTimersByTime(LIVE_REFRESH_MIN_GAP_MS));
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => void window.dispatchEvent(new Event("focus"))); // al instante: se ignora
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("al desmontar deja de pedir datos y quita los listeners", () => {
    const view = render(<LiveRefresh />);
    view.unmount();
    act(() => void vi.advanceTimersByTime(LIVE_REFRESH_INTERVAL_MS * 3));
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(refresh).not.toHaveBeenCalled();
  });
});
