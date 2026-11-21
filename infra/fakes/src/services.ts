export const SERVICES = [
  "mercadopago",
  "vercel",
  "cloudinary",
  "resend",
  "georef",
  "ibge",
  "google",
] as const;
export type ServiceName = (typeof SERVICES)[number];

export function isServiceName(value: string): value is ServiceName {
  return (SERVICES as readonly string[]).includes(value);
}

/** Credenciales y claves de PRUEBA (publicas, fijas, sin valor fuera de los fakes). */
export const TEST_KEYS = {
  mercadopagoWebhookSecret: "test-mp-webhook-secret",
  cloudinaryCloudName: "smartprop-test",
  cloudinaryApiKey: "100000000000001",
  cloudinaryApiSecret: "test-cloudinary-api-secret",
  /** Proveedor OIDC falso de Google (D28): credenciales de PRUEBA, sin valor fuera del servidor de fakes. */
  googleClientId: "smartprop-test.apps.googleusercontent.fake",
  googleClientSecret: "test-google-client-secret",
} as const;
