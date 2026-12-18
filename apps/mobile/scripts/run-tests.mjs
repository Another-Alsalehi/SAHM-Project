/**
 * Runs the mobile unit suite and fails when the suite silently shrinks.
 * Count is pass + fail + skipped (node --test "tests" line). SQLCipher CLI
 * gaps must appear as skipped > 0 with a WARNING from encryption.test.ts —
 * they must never disappear from the summary.
 * Raise minTests in tests/expected-count.json when tests are added.
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = readdirSync(join(root, "tests"))
  .filter((f) => f.endsWith(".test.ts"))
  .sort()
  .map((f) => join("tests", f));
const { minTests } = JSON.parse(readFileSync(join(root, "tests", "expected-count.json"), "utf8"));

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
  const pass = num("pass");
  const fail = num("fail");
  const skipped = num("skipped");
  const cancelled = num("cancelled");
  const accounted = (Number.isFinite(pass) ? pass : 0) + (Number.isFinite(fail) ? fail : 0) + (Number.isFinite(skipped) ? skipped : 0);
  const problems = [];
  if (code !== 0) problems.push(`node --test exited with code ${code}`);
  if (!Number.isFinite(tests)) problems.push("could not read the test summary (the runner ended early?)");
  else if (tests < minTests) problems.push(`only ${tests} tests ran, expected at least ${minTests} (a suite or file did not run)`);
  if (Number.isFinite(accounted) && Number.isFinite(tests) && accounted !== tests) {
    problems.push(`pass+fail+skipped (${accounted}) does not match tests (${tests})`);
  }
  if (cancelled > 0) problems.push(`${cancelled} test(s) cancelled`);
  if (skipped > 0) {
    console.warn(
      `\nNOTE: ${skipped} test(s) skipped. If these are the SQLCipher CLI tests, install sqlcipher + sqlite3 and re-run before the final evaluation.`,
    );
  }
  if (problems.length > 0) {
    console.error(`\nTEST RUN NOT TRUSTWORTHY:\n - ${problems.join("\n - ")}`);
    process.exit(1);
  }
  console.log(`\nTest guard OK: ${tests} tests (minimum ${minTests}), pass ${pass}, skipped ${skipped}.`);
});
