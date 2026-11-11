import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Solo las pruebas de componente (jsdom) montan arboles de React.
if (typeof document !== "undefined") {
  afterEach(() => cleanup());
}
