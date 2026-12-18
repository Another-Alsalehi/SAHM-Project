/**
 * DB-backed suites used to skip themselves silently when PostgreSQL was unreachable
 * (or TEST_DATABASE_URL pointed at a missing database), so a run could report
 * "108 tests, 0 failed" while ~140 tests never ran. Fail loudly instead.
 * Opt out on purpose with SAHM_ALLOW_DB_SKIP=1.
 */
export function assertDbReachable(reachable: boolean, url: string): void {
  if (reachable || process.env.SAHM_ALLOW_DB_SKIP === "1") return;
  let shown = url;
  try {
    const u = new URL(url);
    u.password = u.password ? "***" : "";
    shown = u.toString();
  } catch {
    /* keep the raw value */
  }
  throw new Error(
    `Test database not reachable (${shown}). The DB-backed suites would not run. ` +
      `Start PostgreSQL / fix TEST_DATABASE_URL, or set SAHM_ALLOW_DB_SKIP=1 to skip them on purpose.`,
  );
}
