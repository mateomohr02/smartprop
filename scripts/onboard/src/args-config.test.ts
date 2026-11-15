import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseOnboardArgs } from "./args.js";
import { parseEnv, resolveSettings } from "./config.js";
import { createAesGcmCipher, generateSecret } from "./crypto.js";
import { UsageError } from "./errors.js";
import { randomEncryptionKey } from "./testing/fixtures.js";

const CWD = resolve("/work/dir");

describe("parseOnboardArgs", () => {
  it("aplica los valores por defecto: fakes, tanda 1, sin dry-run", () => {
    const input = parseOnboardArgs(["inmo-ejemplo"], CWD);
    expect(input).toMatchObject({
      slug: "inmo-ejemplo",
      wave: 1,
      mode: "fakes",
      dryRun: false,
      owner: null,
      domain: null,
    });
  });

  it("--real y --dry-run son explicitos; las rutas relativas salen de donde se invoco el comando", () => {
    const input = parseOnboardArgs(
      [
        "inmo-ejemplo",
        "--real",
        "--dry-run",
        "--site-config",
        "cfg/site.json",
        "--assets",
        "img",
        "--wave",
        "0",
      ],
      CWD,
    );
    expect(input).toMatchObject({
      mode: "real",
      dryRun: true,
      wave: 0,
      siteConfigPath: resolve(CWD, "cfg/site.json"),
      assetsDir: resolve(CWD, "img"),
    });
  });

  it.each([
    [[]],
    [["-x-no"]],
    [["AB"]],
    [["inmo-ejemplo", "otro"]],
    [["inmo-ejemplo", "--wave", "2"]],
    [["inmo-ejemplo", "--domain", "algo.vercel.app"]],
    [["inmo-ejemplo", "--timezone", "no-es-zona"]],
    [["inmo-ejemplo", "--owner-email", "a@example.com"]],
    [["inmo-ejemplo", "--owner-email", "no-es-email", "--owner-name", "X"]],
    [["inmo-ejemplo", "--opcion-inexistente"]],
  ])("rechaza %j con un error de uso", (argv) => {
    expect(() => parseOnboardArgs(argv, CWD)).toThrow(UsageError);
  });

  it("el email del dueño viaja solo como argumento: queda en el objeto de entrada, no en otro lado", () => {
    const input = parseOnboardArgs(
      ["inmo-ejemplo", "--owner-email", "dueno@example.com", "--owner-name", "Ana"],
      CWD,
    );
    expect(input.owner).toEqual({ email: "dueno@example.com", name: "Ana" });
  });
});

describe("resolveSettings: fakes por defecto, real solo con credenciales explicitas", () => {
  const db = { MIGRATOR_DATABASE_URL: "postgresql://migrator@localhost:5433/db" };

  it("por defecto apunta al servidor de fakes local y no pide credenciales", () => {
    const { settings } = resolveSettings("fakes", db);
    expect(settings).toMatchObject({ mode: "fakes", requirePreviewProtection: false });
  });

  it("los fakes solo pueden estar en esta maquina: un FAKES_URL remoto se rechaza", () => {
    expect(() => resolveSettings("fakes", { ...db, FAKES_URL: "https://api.vercel.com" })).toThrow(
      /FAKES_URL/,
    );
  });

  it("--real sin credenciales falla nombrando las variables y SIN hacer ninguna llamada", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      resolveSettings("real", db);
      expect.unreachable("debio fallar");
    } catch (error) {
      expect(error).toBeInstanceOf(UsageError);
      const message = (error as Error).message;
      for (const name of [
        "VERCEL_TOKEN",
        "CLOUDINARY_API_SECRET",
        "RESEND_API_KEY",
        "DATA_ENCRYPTION_KEY",
      ]) {
        expect(message).toContain(name);
      }
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("--real exige API_URL https y proteger la vista previa", () => {
    // Valores armados en runtime: no son credenciales reales.
    const creds = {
      ...db,
      API_URL: "https://api.ejemplo.test",
      DATA_ENCRYPTION_KEY: randomEncryptionKey(),
      VERCEL_TOKEN: generateSecret(),
      VERCEL_GIT_REPO: "org/repo",
      PREVIEW_PASSWORD: generateSecret(),
      CLOUDINARY_CLOUD_NAME: "nube",
      CLOUDINARY_API_KEY: "123456789012345",
      CLOUDINARY_API_SECRET: generateSecret(),
      RESEND_API_KEY: generateSecret(),
    };
    expect(resolveSettings("real", creds).settings).toMatchObject({
      mode: "real",
      requirePreviewProtection: true,
    });
    expect(() => resolveSettings("real", { ...creds, API_URL: "http://api.ejemplo.test" })).toThrow(
      /https/,
    );
  });

  it("un entorno invalido nombra la variable, nunca el valor", () => {
    try {
      parseEnv({ INVITATION_TTL_DAYS: "999", PREVIEW_PASSWORD: "corta" });
      expect.unreachable("debio fallar");
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain("INVITATION_TTL_DAYS");
      expect(message).not.toContain("999");
      expect(message).not.toContain("corta");
    }
  });
});

describe("cifrado de secretos", () => {
  it("ida y vuelta, atado al tenant por el AAD", () => {
    const cipher = createAesGcmCipher(randomEncryptionKey());
    const secret = generateSecret();
    const encrypted = cipher.encrypt(secret, "11111111-1111-4111-8111-111111111111");
    expect(encrypted).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(cipher.decrypt(encrypted, "11111111-1111-4111-8111-111111111111")).toBe(secret);
    expect(() => cipher.decrypt(encrypted, "22222222-2222-4222-8222-222222222222")).toThrow(
      /descifrar/,
    );
  });

  it("rechaza una clave que no es de 32 bytes", () => {
    expect(() => createAesGcmCipher("Y29ydGE=")).toThrow();
  });

  it("los secretos generados son distintos y tienen al menos 32 caracteres", () => {
    const a = generateSecret();
    expect(a.length).toBeGreaterThanOrEqual(32);
    expect(generateSecret()).not.toBe(a);
  });
});
