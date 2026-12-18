/**
 * Runs the responder unit suite and fails when it silently shrinks.
 * Raise minTests in src/lib/expected-count.json when tests are added.
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const lib = join(root, "src", "lib");
const files = readdirSync(lib)
  .filter((f) => f.endsWith(".test.ts"))
  .sort()
  .map((f) => join("src", "lib", f));
const { minTests } = JSON.parse(readFileSync(join(lib, "expected-count.json"), "utf8"));

const child = spawn(
  process.execPath,
  ["--experimental-strip-types", "--test", "--test-reporter=spec", ...files],
  { cwd: root, stdio: ["inherit", "pipe", "inherit"] },
);
let out = "";
child.stdout.on("data", (chunk) => {
  out += chunk;
  process.stdout.write(chunk);
});
child.on("close", (code) => {
  // FORCE_COLOR makes node colour its summary lines; parse a copy without ANSI codes, the console already got the original.
  const plain = out.replace(/\u001b\[[0-9;]*m/g, "");
  const num = (label) => Number(new RegExp(`^(?:ℹ|#) ${label} (\\d+)`, "m").exec(plain)?.[1] ?? Number.NaN);
  const tests = num("tests");
  const skipped = num("skipped");
  const cancelled = num("cancelled");
  const problems = [];
  if (code !== 0) problems.push(`node --test exited with code ${code}`);
  if (!Number.isFinite(tests)) problems.push("could not read the test summary");
  else if (tests < minTests) problems.push(`only ${tests} tests ran, expected at least ${minTests}`);
  if (skipped > 0) problems.push(`${skipped} test(s) skipped`);
  if (cancelled > 0) problems.push(`${cancelled} test(s) cancelled`);
  if (problems.length > 0) {
    console.error(`\nTEST RUN NOT TRUSTWORTHY:\n - ${problems.join("\n - ")}`);
    process.exit(1);
  }
  console.log(`\nTest guard OK: ${tests} tests (minimum ${minTests}), ${skipped} skipped.`);
});
