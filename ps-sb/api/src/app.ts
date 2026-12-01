import express from "express";
import cors from "cors";
import { networkInterfaces } from "node:os";
import { catalogRouter } from "./routes/catalog.js";
import { queueRouter } from "./routes/queue.js";
import { forecastRouter } from "./routes/forecast.js";
import { architectureRouter } from "./routes/architecture.js";
import { authRouter } from "./routes/auth.js";
import { staffRouter } from "./routes/staff.js";
import { adminWorkspaceRouter } from "./routes/adminWorkspace.js";
import { customerRouter } from "./routes/customer.js";
import { config } from "./config.js";

export function createApp() {
  const app = express();
  const developmentLanOrigins = process.env.NODE_ENV === "production"
    ? []
    : Object.values(networkInterfaces())
      .flatMap((interfaces) => interfaces ?? [])
      .filter((address) => !address.internal && address.family === "IPv4")
      .flatMap(({ address }) => [5173, 5174, 4173].map((port) => `http://${address}:${port}`));
  const allowedOrigins = new Set(
    [
      config.webAppUrl,
      ...(process.env.NODE_ENV === "production"
        ? []
        : [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:5174",
            "http://127.0.0.1:5174",
            "http://localhost:4173",
            "http://127.0.0.1:4173",
            ...developmentLanOrigins,
          ]),
    ]
      .filter(Boolean)
      .map((origin) => {
        try {
          return new URL(origin).origin;
        } catch {
          throw new Error("WEB_APP_URL must be a valid origin.");
        }
      })
  );
  app.use(cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error("Origin is not allowed by CORS."));
    },
    exposedHeaders: ["X-Backup-Record-Counts"],
  }));
  app.use(express.json({ limit: "200mb" }));

  app.use("/api/catalog", catalogRouter);
  app.use("/api/queue", queueRouter);
  app.use("/api/forecast", forecastRouter);
  app.use("/api/architecture", architectureRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/customer", customerRouter);
  app.use("/api/admin/staff", staffRouter);
  app.use("/api/admin/workspace", adminWorkspaceRouter);

  return app;
}
