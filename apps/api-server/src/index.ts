import "./env";
import app from "./app";
import { env } from "./config";
import { assertAuthConfig } from "./lib/auth";

assertAuthConfig();
if (!Number.isInteger(env.port) || env.port <= 0) throw new Error(`Invalid PORT: ${process.env.PORT}`);

app.listen(env.port, () => {
  console.log(`SAHM API listening on :${env.port}`);
});
