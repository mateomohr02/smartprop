import base from "./index.js";
import globals from "globals";

/** Variante para apps Next.js (navegador + node). El plugin de Next se suma en cada app al crearla. */
export default [
  ...base,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
  },
];
