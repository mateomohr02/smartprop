// Precarga (`node --import`) de la API de la corrida E2E con features: registra el enlazador de `hooks.mjs`.
import { register } from "node:module";

register("./hooks.mjs", import.meta.url);
