import express, { type Express, type RequestHandler } from "express";
import { controlRouter } from "./routes/control.js";
import { cloudinaryRouter } from "./routes/cloudinary.js";
import { georefRouter } from "./routes/georef.js";
import { googleRouter } from "./routes/google.js";
import { ibgeRouter } from "./routes/ibge.js";
import { mercadoPagoRouter } from "./routes/mercadopago.js";
import { resendRouter, type MailpitRelay } from "./routes/resend.js";
import { vercelRouter } from "./routes/vercel.js";
import type { ServiceName } from "./services.js";
import { FakeState } from "./state.js";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Aplica la latencia y las fallas inyectadas del servicio, y registra la request. */
function chaos(state: FakeState, service: ServiceName): RequestHandler {
  return async (req, res, next) => {
    res.on("finish", () => {
      state.requestLog.push({
        service,
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
      });
    });
    const latency = state.latencyMs[service];
    if (latency) await sleep(latency);
    const fault = state.takeFault(service, req.path);
    if (fault) {
      res.status(fault.status).json(fault.body ?? { error: "injected_fault", service });
      return;
    }
    next();
  };
}

export interface AppOptions {
  /**
   * Mailpit al que el fake de Resend reenvia cada email aceptado (`POST <url>/api/v1/send`), para que E2E-01 lea los
   * correos desde Mailpit. Sin esto, los emails solo quedan en `/__inspect/resend/emails`.
   */
  mailpit?: MailpitRelay;
}

export function createApp(state: FakeState = new FakeState(), options: AppOptions = {}): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.use(controlRouter(state));

  app.use("/mercadopago", chaos(state, "mercadopago"), mercadoPagoRouter(state));
  app.use("/vercel", chaos(state, "vercel"), vercelRouter(state));
  app.use("/cloudinary", chaos(state, "cloudinary"), cloudinaryRouter(state));
  app.use("/resend", chaos(state, "resend"), resendRouter(state, options.mailpit));
  app.use("/georef", chaos(state, "georef"), georefRouter());
  app.use("/ibge", chaos(state, "ibge"), ibgeRouter());
  app.use("/google", chaos(state, "google"), googleRouter(state));

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });
  return app;
}
