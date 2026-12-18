import cors from "cors";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { env } from "./config";
import { requireHttps } from "./lib/limits";
import router from "./routes";

const app: Express = express();

if (env.trustProxy) app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet());
app.use(requireHttps);
// Native phone apps send no Origin header, so CORS only governs the browser dashboard.
app.use(cors({ origin: env.corsOrigins, methods: ["GET", "POST", "PATCH"], allowedHeaders: ["Content-Type", "Authorization"] }));
app.use(express.json({ limit: "20kb" }));

app.use("/api", router);

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Malformed JSON, oversized bodies, and anything unexpected: never leak internals.
app.use((error: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  const status = error.status && error.status >= 400 && error.status < 500 ? error.status : 500;
  if (status === 500) console.error("unhandled error", error);
  res.status(status).json({ error: status === 500 ? "Something went wrong" : "Invalid request" });
});

export default app;
