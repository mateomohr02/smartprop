import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";
import { apiEnv, HOST, PORTS, SITE_ENVS, smartpropEnv, URLS } from "./environment";

/** Carpeta de una app del monorepo (relativa a este archivo: tests/e2e -> ../../apps/<app>). */
const appDir = (name: string): string =>
  fileURLToPath(new URL(`../../apps/${name}`, import.meta.url));

const nextStart = (port: number): string =>
  `pnpm exec next start --hostname ${HOST} --port ${port}`;

// Los servidores se levantan desde el build (`pnpm test:e2e` lo hace antes via turbo `^build`).
// `reuseExistingServer: false`: un puerto ocupado debe fallar fuerte, no probar contra otra cosa.
const server = (opts: {
  name: string;
  command: string;
  cwd: string;
  url: string;
  env: Record<string, string>;
}) => ({
  ...opts,
  reuseExistingServer: false,
  timeout: 120_000,
  gracefulShutdown: { signal: "SIGTERM" as const, timeout: 5_000 },
  stdout: "pipe" as const,
  stderr: "pipe" as const,
});

export default defineConfig({
  testDir: "./specs",
  // Sin esperas fijas: las pruebas esperan condiciones (expect auto-retry), no tiempo.
  timeout: 30_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [["list"]],
  use: { trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    server({
      name: "api",
      command: "node dist/server.js",
      cwd: appDir("api"),
      url: `${URLS.api}/health`,
      env: apiEnv(),
    }),
    server({
      name: "site-a",
      command: nextStart(PORTS.siteA),
      cwd: appDir("site"),
      url: URLS.siteA,
      env: SITE_ENVS.A,
    }),
    server({
      name: "site-b",
      command: nextStart(PORTS.siteB),
      cwd: appDir("site"),
      url: URLS.siteB,
      env: SITE_ENVS.B,
    }),
    server({
      name: "smartprop",
      command: nextStart(PORTS.smartprop),
      cwd: appDir("smartprop"),
      url: URLS.smartpropBase,
      env: smartpropEnv(),
    }),
  ],
});
