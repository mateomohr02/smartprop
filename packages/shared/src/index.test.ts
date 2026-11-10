import { describe, expect, it } from "vitest";
import * as shared from "./index.js";

describe("@smartprop/shared", () => {
  it("se importa sin efectos secundarios", () => {
    expect(Object.keys(shared)).toEqual([]);
  });
});
