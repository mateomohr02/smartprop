import type { DnsProvider, ManualSetupStatus, SearchConsoleProvider } from "./types.js";

/**
 * Cloudflare (DNS) y Search Console en el MVP-A: SIN automatizacion (RT-18; CLAUDE.md "Fuera del MVP-A").
 * Las "reales" solo declaran que el paso es manual: el script imprime la checklist guiada y no toca ninguna
 * cuenta. Cuando se automatice, se reemplaza esta clase por un cliente HTTP detras de la misma interfaz.
 */
export class ManualDns implements DnsProvider {
  status(_domain: string): Promise<ManualSetupStatus> {
    return Promise.resolve({ automated: false, state: "unknown" });
  }
}

export class ManualSearchConsole implements SearchConsoleProvider {
  status(_domain: string): Promise<ManualSetupStatus> {
    return Promise.resolve({ automated: false, state: "unknown" });
  }
}
