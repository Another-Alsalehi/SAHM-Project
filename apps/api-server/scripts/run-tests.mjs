/**
 * Runs the API test suite and fails loudly when it silently shrinks:
 *  - fewer tests than test/expected-count.json "minTests" (a suite or file did not run),
 *  - any skipped or cancelled test (unless SAHM_ALLOW_DB_SKIP=1),
 *  - a non-zero exit from node --test.
 * Raise minTests when tests are added; lowering it must be a deliberate edit.
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = readdirSync(join(root, "test")).filter((f) => f.endsWith(".test.ts")).sort().map((f) => join("test", f));
const { minTests } = JSON.parse(readFileSync(join(root, "test", "expected-count.json"), "utf8"));

const child = spawn(process.execPath, ["--import", "tsx", "--test", "--test-reporter=spec", ...files], {
  cwd: root,
  stdio: ["inherit", "pipe", "inherit"],
});
let out = "";
child.stdout.on("data", (chunk) => {
  out += chunk;
  process.stdout.write(chunk);
});
child.on("close", (code) => {
  // FORCE_COLOR makes node colour its summary lines; parse a copy without ANSI codes, the console already got the original.
  const plain = out.replace(/\u001b\[[0-9;]*m/g, "");
  const num = (label) => Number(new RegExp(`^ℹ ${label} (\\d+)`, "m").exec(plain)?.[1] ?? Number.NaN);
  const tests = num("tests");
  const skipped = num("skipped");
  const cancelled = num("cancelled");
  const problems = [];
  if (code !== 0) problems.push(`node --test exited with code ${code}`);
  if (!Number.isFinite(tests)) problems.push("could not read the test summary (the runner ended early?)");
  else if (tests < minTests && process.env.SAHM_ALLOW_DB_SKIP !== "1") problems.push(`only ${tests} tests ran, expected at least ${minTests} (a suite or file did not run)`);
  if (skipped > 0 && process.env.SAHM_ALLOW_DB_SKIP !== "1") problems.push(`${skipped} test(s) skipped`);
  if (cancelled > 0) problems.push(`${cancelled} test(s) cancelled`);
  if (/test database not reachable/i.test(plain) && process.env.SAHM_ALLOW_DB_SKIP !== "1") problems.push("a DB-backed suite was skipped: test database not reachable");
  if (problems.length > 0) {
    console.error(`\nTEST RUN NOT TRUSTWORTHY:\n - ${problems.join("\n - ")}`);
    process.exit(1);
  }
  console.log(`\nTest guard OK: ${tests} tests (minimum ${minTests}), ${skipped} skipped${process.env.SAHM_ALLOW_DB_SKIP === "1" ? " (DB suites skipped on purpose)" : ""}.`);
});
