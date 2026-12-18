import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AuditLogQuery } from "@sahm/api-zod";

describe("AuditLogQuery", () => {
  it("accepts empty, from-only, to-only, and an ordered range", () => {
    assert.equal(AuditLogQuery.safeParse({}).success, true);
    assert.equal(AuditLogQuery.safeParse({ from: "2026-11-01" }).success, true);
    assert.equal(AuditLogQuery.safeParse({ to: "2026-11-13" }).success, true);
    assert.equal(AuditLogQuery.safeParse({ from: "2026-11-01", to: "2026-11-13" }).success, true);
    assert.equal(AuditLogQuery.safeParse({ from: "2026-11-13", to: "2026-11-13" }).success, true);
  });

  it("rejects invalid day strings and a from after to", () => {
    assert.equal(AuditLogQuery.safeParse({ from: "13-11-2026" }).success, false);
    assert.equal(AuditLogQuery.safeParse({ to: "2026/11/13" }).success, false);
    assert.equal(AuditLogQuery.safeParse({ from: "2026-11-14", to: "2026-11-13" }).success, false);
  });
});
