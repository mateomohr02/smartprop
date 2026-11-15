import { asRecord, asString, callJson, type HttpOptions } from "./http.js";
import type { EmailDomainProvider, EmailDomainState } from "./types.js";

export interface HttpResendOptions extends HttpOptions {
  /** `https://api.resend.com` (real) o `<fakes>/resend` (servidor de fakes). */
  baseUrl: string;
  apiKey: string;
}

const KNOWN: readonly EmailDomainState[] = ["not_started", "pending", "verified", "failed"];

/**
 * Estado del dominio de email en Resend: SOLO LECTURA (`GET /domains`). Registrar el dominio y cargar DKIM/SPF/DMARC
 * es la checklist guiada del MVP-A (RT-18); este script no crea dominios ni envia emails.
 */
export class HttpResendDomains implements EmailDomainProvider {
  constructor(private readonly options: HttpResendOptions) {}

  async getStatus(domain: string): Promise<EmailDomainState> {
    const res = await callJson(
      "resend",
      "listar dominios",
      `${this.options.baseUrl.replace(/\/+$/, "")}/domains`,
      { method: "GET", headers: { authorization: `Bearer ${this.options.apiKey}` } },
      this.options,
    );
    const data = asRecord(res.body)["data"];
    const list = Array.isArray(data) ? data : [];
    const found = list.map(asRecord).find((d) => asString(d["name"]) === domain);
    if (!found) return "not_registered";
    const status = asString(found["status"]);
    return (KNOWN as readonly string[]).includes(status ?? "")
      ? (status as EmailDomainState)
      : "pending";
  }
}
