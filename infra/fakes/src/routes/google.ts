import {
  createHash,
  createSign,
  generateKeyPairSync,
  randomBytes,
  type KeyObject,
} from "node:crypto";
import express, { Router, type Request, type Response } from "express";
import { obj, str } from "../http.js";
import { TEST_KEYS } from "../services.js";
import type { FakeState, GoogleAccount, GoogleTokenFault } from "../state.js";

/**
 * Fake del proveedor OIDC de Google (D28): `authorize` (pantalla minima de "elegir cuenta"), `token` (canje del codigo
 * con PKCE) y `jwks`. Firma `id_token` RS256 con una clave generada al arrancar el servidor (la misma durante toda su
 * vida, asi la API puede cachear el JWKS). La API usa su implementacion REAL (`GoogleOidcProvider`) apuntada aca con
 * `GOOGLE_OIDC_BASE_URL=<fakes>/google`: la validacion de la firma, `iss`, `aud`, `exp` y `nonce` se ejerce de verdad.
 *
 * Las cuentas que ofrece la pantalla las fija la prueba (`PUT /__control/google/accounts`). Una falla de token
 * (`POST /__control/google/token-fault`) se aplica al SIGUIENTE `id_token` y se consume.
 */

const CODE_TTL_MS = 5 * 60 * 1000;
const KID = "fake-google-key-1";

interface Keys {
  privateKey: KeyObject;
  /** Otra clave, solo para firmar el `id_token` con una firma que no corresponde al JWKS publicado. */
  strayKey: KeyObject;
  jwk: Record<string, unknown>;
}

function createKeys(): Keys {
  const make = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
  const main = make();
  const stray = make();
  return {
    privateKey: main.privateKey,
    strayKey: stray.privateKey,
    jwk: { ...main.publicKey.export({ format: "jwk" }), kid: KID, alg: "RS256", use: "sig" },
  };
}

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");

function signJwt(claims: Record<string, unknown>, key: KeyObject): string {
  const signingInput = `${b64({ alg: "RS256", typ: "JWT", kid: KID })}.${b64(claims)}`;
  const signature = createSign("RSA-SHA256").update(signingInput).sign(key).toString("base64url");
  return `${signingInput}.${signature}`;
}

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Solo loopback: el `redirect_uri` lo manda el navegador y el fake nunca debe redirigir a un host de internet. */
function isLoopbackRedirect(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

interface AuthorizeParams {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
}

function readAuthorize(query: Record<string, unknown>): AuthorizeParams | null {
  const clientId = str(query["client_id"]);
  const redirectUri = str(query["redirect_uri"]);
  const state = str(query["state"]);
  const nonce = str(query["nonce"]);
  const codeChallenge = str(query["code_challenge"]);
  if (
    query["response_type"] !== "code" ||
    query["code_challenge_method"] !== "S256" ||
    clientId !== TEST_KEYS.googleClientId ||
    !redirectUri ||
    !isLoopbackRedirect(redirectUri) ||
    !state ||
    !nonce ||
    !codeChallenge
  ) {
    return null;
  }
  return { clientId, redirectUri, state, nonce, codeChallenge };
}

function hiddenInputs(params: AuthorizeParams): string {
  const fields: Record<string, string> = {
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    state: params.state,
    nonce: params.nonce,
    code_challenge: params.codeChallenge,
    code_challenge_method: "S256",
    response_type: "code",
  };
  return Object.entries(fields)
    .map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`)
    .join("");
}

function chooserPage(params: AuthorizeParams, accounts: readonly GoogleAccount[]): string {
  const items = accounts
    .map(
      (account) => `
      <form method="get" action="choose">
        ${hiddenInputs(params)}
        <input type="hidden" name="account" value="${escapeHtml(account.email)}">
        <button type="submit">${escapeHtml(account.name)} (${escapeHtml(account.email)})</button>
      </form>`,
    )
    .join("");
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Elegir una cuenta (Google falso)</title>
<style>body{font-family:system-ui,sans-serif;max-width:28rem;margin:3rem auto;padding:0 1rem}button{display:block;width:100%;margin:.5rem 0;padding:.75rem;font:inherit;text-align:left}p{color:#555}</style>
</head><body>
<h1>Elegir una cuenta</h1>
<p>Proveedor de identidad de PRUEBA (no es Google). Para continuar con SmartProp.</p>
${items || "<p>No hay cuentas configuradas.</p>"}
<form method="get" action="choose">${hiddenInputs(params)}<input type="hidden" name="cancel" value="1"><button type="submit">Cancelar</button></form>
</body></html>`;
}

export function googleRouter(state: FakeState): Router {
  const router = Router();
  const keys = createKeys();
  router.use(express.urlencoded({ extended: false }));

  const issuer = (req: Request): string => `${req.protocol}://${req.get("host") ?? ""}/google`;

  router.get("/jwks", (_req, res) => {
    res.set("Cache-Control", "public, max-age=3600");
    res.json({ keys: [keys.jwk] });
  });

  router.get("/authorize", (req: Request, res: Response) => {
    const params = readAuthorize(obj(req.query));
    if (!params) {
      res.status(400).type("text/plain").send("invalid_request");
      return;
    }
    res.type("html").send(chooserPage(params, state.googleAccounts));
  });

  router.get("/choose", (req: Request, res: Response) => {
    const query = obj(req.query);
    const params = readAuthorize(query);
    if (!params) {
      res.status(400).type("text/plain").send("invalid_request");
      return;
    }
    const target = new URL(params.redirectUri);
    target.searchParams.set("state", params.state);
    if (query["cancel"] === "1") {
      target.searchParams.set("error", "access_denied");
      res.redirect(302, target.toString());
      return;
    }
    const account = state.googleAccounts.find((candidate) => candidate.email === query["account"]);
    if (!account) {
      res.status(400).type("text/plain").send("unknown_account");
      return;
    }
    const code = randomBytes(24).toString("base64url");
    state.googleCodes.set(code, {
      account,
      nonce: params.nonce,
      codeChallenge: params.codeChallenge,
      redirectUri: params.redirectUri,
      expiresAt: Date.now() + CODE_TTL_MS,
    });
    target.searchParams.set("code", code);
    res.redirect(302, target.toString());
  });

  router.post("/token", (req: Request, res: Response) => {
    const body = obj(req.body);
    const code = str(body["code"]);
    const pending = code ? state.googleCodes.get(code) : undefined;
    // Un codigo se canjea UNA vez (haya salido bien o mal).
    if (code) state.googleCodes.delete(code);
    const invalid = (error: string) => res.status(400).json({ error });

    if (body["grant_type"] !== "authorization_code") return invalid("unsupported_grant_type");
    if (
      body["client_id"] !== TEST_KEYS.googleClientId ||
      body["client_secret"] !== TEST_KEYS.googleClientSecret
    ) {
      return res.status(401).json({ error: "invalid_client" });
    }
    if (!pending || pending.expiresAt < Date.now()) return invalid("invalid_grant");
    if (body["redirect_uri"] !== pending.redirectUri) return invalid("invalid_grant");
    const verifier = str(body["code_verifier"]);
    if (
      !verifier ||
      createHash("sha256").update(verifier).digest("base64url") !== pending.codeChallenge
    ) {
      return invalid("invalid_grant");
    }

    const fault: GoogleTokenFault | undefined = state.googleTokenFaults.shift();
    const now = Math.floor(Date.now() / 1000);
    const claims: Record<string, unknown> = {
      iss: issuer(req),
      aud: fault === "wrong_audience" ? "otro-client-id" : TEST_KEYS.googleClientId,
      azp: TEST_KEYS.googleClientId,
      sub: pending.account.sub,
      email: pending.account.email,
      email_verified: fault === "email_unverified" ? false : pending.account.emailVerified,
      nonce: fault === "wrong_nonce" ? "nonce-que-no-es" : pending.nonce,
      iat: now,
      exp: fault === "expired" ? now - 3600 : now + 3600,
    };
    const idToken = signJwt(claims, fault === "bad_signature" ? keys.strayKey : keys.privateKey);
    res.set("Cache-Control", "no-store");
    return res.json({
      access_token: randomBytes(16).toString("base64url"),
      token_type: "Bearer",
      expires_in: 3600,
      id_token: idToken,
    });
  });

  // --- Control para las pruebas ---

  // PUT reemplaza la lista; POST agrega o actualiza por email (varias pruebas en paralelo no se pisan).
  router.all("/__control/accounts", (req: Request, res: Response) => {
    if (req.method !== "PUT" && req.method !== "POST") {
      res.status(405).json({ error: "use PUT (replace) or POST (merge)" });
      return;
    }
    const list = obj(req.body)["accounts"];
    if (!Array.isArray(list)) {
      res.status(400).json({ error: "accounts (array) required" });
      return;
    }
    const accounts: GoogleAccount[] = [];
    for (const raw of list as unknown[]) {
      const item = obj(raw);
      const sub = str(item["sub"]);
      const email = str(item["email"]);
      if (!sub || !email) {
        res.status(400).json({ error: "each account needs sub and email" });
        return;
      }
      accounts.push({
        sub,
        email,
        name: str(item["name"]) ?? email,
        emailVerified: item["emailVerified"] !== false,
      });
    }
    if (req.method === "PUT") {
      state.googleAccounts = accounts;
    } else {
      const merged = new Map(state.googleAccounts.map((account) => [account.email, account]));
      for (const account of accounts) merged.set(account.email, account);
      state.googleAccounts = [...merged.values()];
    }
    res.json({ accounts: state.googleAccounts.length });
  });

  router.post("/__control/token-fault", (req: Request, res: Response) => {
    const fault = str(obj(req.body)["fault"]);
    const allowed: readonly string[] = [
      "bad_signature",
      "wrong_nonce",
      "wrong_audience",
      "expired",
      "email_unverified",
    ];
    if (!fault || !allowed.includes(fault)) {
      res.status(400).json({ error: `fault must be one of ${allowed.join(", ")}` });
      return;
    }
    state.googleTokenFaults.push(fault as GoogleTokenFault);
    res.status(201).json({ pending: state.googleTokenFaults.length });
  });

  return router;
}
