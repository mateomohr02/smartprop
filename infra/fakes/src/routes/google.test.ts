import { createHash, createPublicKey, createVerify } from "node:crypto";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { TEST_KEYS } from "../services.js";
import { FakeState } from "../state.js";

const REDIRECT = "http://127.0.0.1:7100/api/v1/auth/google/callback";
const VERIFIER = "v".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const ANA = { sub: "sub-ana", email: "ana@example.com", name: "Ana" };

let state: FakeState;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  state = new FakeState();
  app = createApp(state);
});

const authorizeQuery = (overrides: Record<string, string> = {}) => ({
  response_type: "code",
  client_id: TEST_KEYS.googleClientId,
  redirect_uri: REDIRECT,
  state: "estado",
  nonce: "nonce-1",
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
  ...overrides,
});

async function chooseCode(): Promise<string> {
  const res = await request(app)
    .get("/google/choose")
    .query({ ...authorizeQuery(), account: ANA.email });
  expect(res.status).toBe(302);
  return new URL(res.headers.location!).searchParams.get("code")!;
}

const exchange = (code: string, overrides: Record<string, string> = {}) =>
  request(app)
    .post("/google/token")
    .type("form")
    .send({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT,
      client_id: TEST_KEYS.googleClientId,
      client_secret: TEST_KEYS.googleClientSecret,
      code_verifier: VERIFIER,
      ...overrides,
    });

describe("google (OIDC falso, D28)", () => {
  beforeEach(async () => {
    await request(app)
      .put("/google/__control/accounts")
      .send({ accounts: [ANA] });
  });

  it("la pantalla lista las cuentas y escapa el HTML", async () => {
    await request(app)
      .put("/google/__control/accounts")
      .send({
        accounts: [{ sub: "x", email: "x@example.com", name: "<script>alert(1)</script>" }],
      });
    const res = await request(app).get("/google/authorize").query(authorizeQuery());
    expect(res.status).toBe(200);
    expect(res.text).toContain("Elegir una cuenta");
    expect(res.text).not.toContain("<script>alert(1)</script>");
  });

  it("rechaza parametros invalidos o un redirect_uri fuera de loopback", async () => {
    const invalid: Record<string, string>[] = [
      { client_id: "otro" },
      { redirect_uri: "https://evil.example/cb" },
      { code_challenge_method: "plain" },
      { response_type: "token" },
    ];
    for (const bad of invalid) {
      expect((await request(app).get("/google/authorize").query(authorizeQuery(bad))).status).toBe(
        400,
      );
    }
  });

  it("PUT reemplaza las cuentas y POST las fusiona por email", async () => {
    await request(app)
      .post("/google/__control/accounts")
      .send({ accounts: [{ sub: "b", email: "b@example.com" }] });
    expect(state.googleAccounts.map((a) => a.email).sort()).toEqual([ANA.email, "b@example.com"]);
    await request(app)
      .post("/google/__control/accounts")
      .send({ accounts: [{ sub: "b2", email: "b@example.com" }] });
    expect(state.googleAccounts.find((a) => a.email === "b@example.com")?.sub).toBe("b2");
    await request(app)
      .put("/google/__control/accounts")
      .send({ accounts: [ANA] });
    expect(state.googleAccounts).toHaveLength(1);
  });

  it("canje: devuelve un id_token RS256 firmado con la clave del JWKS y con nonce, aud y iss", async () => {
    const token = (await exchange(await chooseCode())).body.id_token as string;
    const [header, payload, signature] = token.split(".") as [string, string, string];
    const jwks = (await request(app).get("/google/jwks")).body.keys[0];
    const ok = createVerify("RSA-SHA256")
      .update(`${header}.${payload}`)
      .verify(createPublicKey({ key: jwks, format: "jwk" }), Buffer.from(signature, "base64url"));
    expect(ok).toBe(true);
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    expect(claims).toMatchObject({
      aud: TEST_KEYS.googleClientId,
      sub: ANA.sub,
      email: ANA.email,
      email_verified: true,
      nonce: "nonce-1",
    });
    expect(claims.iss).toMatch(/\/google$/);
  });

  it("el codigo se canjea una sola vez, con el PKCE correcto y las credenciales del cliente", async () => {
    const code = await chooseCode();
    expect((await exchange(code, { code_verifier: "w".repeat(43) })).status).toBe(400);
    // El intento fallido ya consumio el codigo.
    expect((await exchange(code)).status).toBe(400);
    const second = await chooseCode();
    expect((await exchange(second, { client_secret: "mal" })).status).toBe(401);
    expect(
      (await exchange(await chooseCode(), { redirect_uri: "http://127.0.0.1:1/x" })).status,
    ).toBe(400);
    expect((await exchange(await chooseCode())).status).toBe(200);
  });

  it("un defecto inyectado afecta solo al proximo id_token", async () => {
    await request(app)
      .post("/google/__control/token-fault")
      .send({ fault: "wrong_nonce" })
      .expect(201);
    const first = (await exchange(await chooseCode())).body.id_token as string;
    const second = (await exchange(await chooseCode())).body.id_token as string;
    const nonceOf = (token: string) =>
      JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString("utf8")).nonce;
    expect(nonceOf(first)).toBe("nonce-que-no-es");
    expect(nonceOf(second)).toBe("nonce-1");
    await request(app)
      .post("/google/__control/token-fault")
      .send({ fault: "inventado" })
      .expect(400);
  });

  it("cancelar vuelve con error y el state", async () => {
    const res = await request(app)
      .get("/google/choose")
      .query({ ...authorizeQuery(), cancel: "1" });
    const back = new URL(res.headers.location!);
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("state")).toBe("estado");
  });

  it("reset() vacia cuentas, codigos y defectos", async () => {
    await chooseCode();
    state.reset();
    expect(state.googleAccounts).toEqual([]);
    expect(state.googleCodes.size).toBe(0);
  });
});
