import type { Page, Request } from "@playwright/test";
import { URLS } from "../environment";
import { PNG_1X1 } from "./inventory";

export interface Inspect {
  uploads: { public_id: string; folder: string; format: string }[];
  rejected: { reason: string }[];
  destroyed: { public_id: string; result: string }[];
}

export async function inspectFake(): Promise<Inspect> {
  return (await (await fetch(`${URLS.fakes}/__inspect/cloudinary`)).json()) as Inspect;
}

/** Campos NO archivo de un multipart (el `file` va con bytes binarios: solo se leen los textos). */
function multipartFields(request: Request): Record<string, string> {
  const boundary = /boundary=(.+)$/.exec(request.headers()["content-type"] ?? "")?.[1] ?? "";
  const body = request.postDataBuffer()?.toString("latin1") ?? "";
  const fields: Record<string, string> = {};
  for (const part of body.split(`--${boundary}`)) {
    const match =
      /name="([^"]+)"(?:; filename="[^"]*")?\r\n(?:[^\r\n]+\r\n)*\r\n([\s\S]*?)\r\n$/.exec(part);
    if (match && match[1] !== "file") fields[match[1]!] = match[2]!;
  }
  return fields;
}

/**
 * Reenvia las subidas del navegador al Cloudinary falso (mismo path, otro origen) y devuelve lo que el
 * navegador mando. Las miniaturas (`res.cloudinary.com`) se responden localmente: nada sale a internet.
 */
export async function routeToFake(page: Page): Promise<Record<string, string>[]> {
  const sent: Record<string, string>[] = [];
  await page.route("https://api.cloudinary.com/**", async (route) => {
    const request = route.request();
    sent.push({ url: request.url(), ...multipartFields(request) });
    const response = await route.fetch({
      url: request.url().replace("https://api.cloudinary.com", `${URLS.fakes}/cloudinary`),
    });
    await route.fulfill({
      response,
      headers: { ...response.headers(), "access-control-allow-origin": "*" },
    });
  });
  await page.route("https://res.cloudinary.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: PNG_1X1 }),
  );
  return sent;
}
