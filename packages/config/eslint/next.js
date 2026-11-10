import base from "./index.js";
import globals from "globals";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * Variante para apps Next.js (navegador + node): base de SmartProp + plugin de Next
 * (recommended + core-web-vitals, react, react-hooks) + reglas TypeScript de Next.
 * Una sola definicion del plugin: apps/site y apps/smartprop solo re-exportan esto.
 */
export default [
  ...base,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
  },
  ...nextVitals,
  ...nextTs,
];
