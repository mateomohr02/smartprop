import { DemoError } from "./config.js";

/**
 * Pide un texto por la terminal SIN eco (para contrasenas). Exige una terminal interactiva: la contrasena la escribe la
 * persona, no llega por argumentos ni por entorno. Ctrl+C aborta.
 */
export function promptHidden(label: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY)
    throw new DemoError("Hace falta una terminal interactiva para escribir la contrasena.");
  process.stderr.write(label);
  return new Promise((resolve) => {
    let value = "";
    const finish = (): void => {
      input.setRawMode(false);
      input.pause();
      input.removeListener("data", onData);
      process.stderr.write("\n");
    };
    const onData = (chunk: Buffer): void => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\r" || char === "\n") {
          finish();
          resolve(value);
          return;
        }
        if (char === "\u0003") {
          finish();
          process.exit(130);
        }
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else value += char;
      }
    };
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}
