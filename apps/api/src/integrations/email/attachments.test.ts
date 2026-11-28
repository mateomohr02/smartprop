import { describe, expect, it, vi } from "vitest";
import {
  assertSafeMessage,
  EmailSendError,
  MAX_ATTACHMENTS,
  MAX_ATTACHMENTS_BYTES,
  sanitizeAttachmentFilename,
  type EmailAttachment,
  type EmailMessage,
} from "./email-sender.js";
import { FakeEmailSender } from "./fake-email-sender.js";
import { ResendEmailSender } from "./resend-email-sender.js";

const PDF = Buffer.from("%PDF-1.4 contenido ficticio");
const pdf = (overrides: Partial<EmailAttachment> = {}): EmailAttachment => ({
  filename: "liquidacion-2026-11.pdf",
  contentType: "application/pdf",
  content: PDF,
  ...overrides,
});
const message = (overrides: Partial<EmailMessage> = {}): EmailMessage => ({
  from: { address: "avisos@smartprop.example.com", name: "SmartProp" },
  to: ["propietario@example.com"],
  subject: "Liquidacion",
  text: "Adjuntamos tu liquidacion.",
  idempotencyKey: "settlement:abc:issued-email",
  ...overrides,
});
const invalid = (m: EmailMessage): void => {
  expect(() => assertSafeMessage(m)).toThrow(EmailSendError);
  try {
    assertSafeMessage(m);
  } catch (error) {
    expect((error as EmailSendError).code).toBe("invalid_message");
  }
};

describe("sanitizeAttachmentFilename", () => {
  it.each([
    ["liquidacion.pdf", "liquidacion.pdf"],
    ["../../etc/passwd", "passwd"],
    ["C:\\Users\\x\\recibo.pdf", "recibo.pdf"],
    ['re"ci<bo>.pdf', "re_ci_bo_.pdf"],
    ["a\r\nBcc: x@y.co.pdf", "aBcc_ x@y.co.pdf"],
    ["  ..oculto.pdf. ", "oculto.pdf"],
    ["nombre\u202Egnp.exe", "nombregnp.exe"],
    ["Liquidación Garcia.pdf", "Liquidación Garcia.pdf"],
  ])("%j -> %j", (input, expected) => {
    expect(sanitizeAttachmentFilename(input)).toBe(expected);
  });

  it("solo separadores o puntos: queda vacio", () => {
    expect(sanitizeAttachmentFilename("///")).toBe("");
    expect(sanitizeAttachmentFilename("...")).toBe("");
  });

  it("un nombre larguisimo se acorta a 120 y conserva la extension", () => {
    const name = sanitizeAttachmentFilename(`${"a".repeat(300)}.pdf`);
    expect(name).toHaveLength(120);
    expect(name.endsWith(".pdf")).toBe(true);
  });
});

describe("assertSafeMessage · adjuntos", () => {
  it("un mensaje sin adjuntos (o con la lista vacia) no cambia", () => {
    expect(() => assertSafeMessage(message())).not.toThrow();
    expect(() => assertSafeMessage(message({ attachments: [] }))).not.toThrow();
  });

  it("acepta PDF, PNG y JPEG", () => {
    expect(() =>
      assertSafeMessage(
        message({
          attachments: [
            pdf(),
            pdf({ filename: "a.png", contentType: "image/png" }),
            pdf({ filename: "a.jpg", contentType: "image/jpeg" }),
          ],
        }),
      ),
    ).not.toThrow();
  });

  it.each([
    ["tipo no permitido", pdf({ contentType: "text/html" })],
    ["ejecutable", pdf({ contentType: "application/x-msdownload" })],
    ["contenido vacio", pdf({ content: Buffer.alloc(0) })],
    ["nombre que se sanea a nada", pdf({ filename: "../" })],
  ])("rechaza %s", (_label, attachment) => {
    invalid(message({ attachments: [attachment] }));
  });

  it("rechaza mas de 5 adjuntos y mas de 10 MB en total", () => {
    invalid(message({ attachments: Array.from({ length: MAX_ATTACHMENTS + 1 }, () => pdf()) }));
    const half = Buffer.alloc(MAX_ATTACHMENTS_BYTES / 2 + 1, 1);
    invalid(message({ attachments: [pdf({ content: half }), pdf({ content: half })] }));
    expect(() =>
      assertSafeMessage(
        message({ attachments: [pdf({ content: Buffer.alloc(MAX_ATTACHMENTS_BYTES, 1) })] }),
      ),
    ).not.toThrow();
  });
});

describe("FakeEmailSender · adjuntos", () => {
  it("registra los adjuntos con el nombre saneado y una copia del contenido", async () => {
    const fake = new FakeEmailSender();
    const content = Buffer.from(PDF);
    await fake.send(message({ attachments: [pdf({ filename: "../liq<1>.pdf", content })] }));
    content.fill(0); // mutar el original no cambia lo registrado
    expect(fake.sent[0]!.attachments).toEqual([
      { filename: "liq_1_.pdf", contentType: "application/pdf", content: PDF },
    ]);
  });

  it("un mensaje sin adjuntos no trae la clave", async () => {
    const fake = new FakeEmailSender();
    await fake.send(message());
    expect(fake.sent[0]).not.toHaveProperty("attachments");
  });

  it("un adjunto invalido falla como cualquier mensaje invalido", async () => {
    const fake = new FakeEmailSender();
    await expect(
      fake.send(message({ attachments: [pdf({ contentType: "text/html" })] })),
    ).rejects.toMatchObject({ code: "invalid_message" });
    expect(fake.sent).toHaveLength(0);
  });

  it("la clave de idempotencia sigue evitando el duplicado con adjuntos", async () => {
    const fake = new FakeEmailSender();
    await fake.send(message({ attachments: [pdf()] }));
    await fake.send(message({ attachments: [pdf()] }));
    expect(fake.sent).toHaveLength(1);
  });
});

describe("ResendEmailSender · adjuntos", () => {
  function setup() {
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("{}", { status: 200 })),
    );
    const sender = new ResendEmailSender({ apiKey: "re_clave_de_prueba", fetchImpl });
    const body = (): Record<string, unknown> =>
      JSON.parse((fetchImpl.mock.calls[0]![1] as RequestInit).body as string) as Record<
        string,
        unknown
      >;
    return { sender, fetchImpl, body };
  }

  it("manda `attachments` con el contenido en base64, `content_type` y el nombre saneado", async () => {
    const { sender, body } = setup();
    await sender.send(
      message({
        attachments: [
          pdf({ filename: "../liquidacion.pdf" }),
          pdf({ filename: "a.png", contentType: "image/png", content: Buffer.from([1, 2, 3]) }),
        ],
      }),
    );
    expect(body().attachments).toEqual([
      {
        filename: "liquidacion.pdf",
        content: PDF.toString("base64"),
        content_type: "application/pdf",
      },
      { filename: "a.png", content: "AQID", content_type: "image/png" },
    ]);
    expect(body()).toMatchObject({ to: ["propietario@example.com"], subject: "Liquidacion" });
  });

  it("sin adjuntos el pedido no cambia (no lleva la clave)", async () => {
    const { sender, body } = setup();
    await sender.send(message());
    expect(body()).not.toHaveProperty("attachments");
  });

  it("un adjunto invalido no llega al proveedor", async () => {
    const { sender, fetchImpl } = setup();
    await expect(
      sender.send(message({ attachments: [pdf({ content: Buffer.alloc(0) })] })),
    ).rejects.toMatchObject({ code: "invalid_message" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("la clave de idempotencia y la autorizacion viajan como siempre", async () => {
    const { sender, fetchImpl } = setup();
    await sender.send(message({ attachments: [pdf()] }));
    const headers = (fetchImpl.mock.calls[0]![1] as RequestInit).headers as Record<string, string>;
    expect(headers["Idempotency-Key"]).toBe("settlement:abc:issued-email");
    expect(headers.Authorization).toBe("Bearer re_clave_de_prueba");
  });
});
