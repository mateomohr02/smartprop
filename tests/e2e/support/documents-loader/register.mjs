// Precarga (`node --import`) de la API con features de la corrida E2E: registra el enlazador de `hooks.mjs`.
import { register } from "node:module";

register("./hooks.mjs", import.meta.url);
