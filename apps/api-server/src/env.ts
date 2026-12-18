// Must be the FIRST import of every entry point (loads the repo-root .env).
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import dotenv from "dotenv";

let dir = resolve(process.cwd());
for (let i = 0; i < 5; i++) {
  const candidate = join(dir, ".env");
  if (existsSync(candidate)) {
    dotenv.config({ path: candidate });
    break;
  }
  const parent = dirname(dir);
  if (parent === dir) break;
  dir = parent;
}
