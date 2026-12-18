import test from "node:test";
import assert from "node:assert/strict";
import { createSendGuard } from "../src/core/sendGuard";

test("two calls in the same tick run the work exactly once", async () => {
  const guard = createSendGuard();
  let created = 0;
  const work = async () => {
    await new Promise((r) => setTimeout(r, 5));
    created += 1;
    return "id-1";
  };
  const [a, b] = await Promise.all([guard.run(work), guard.run(work)]);
  assert.equal(created, 1);
  assert.deepEqual([a.ran, b.ran].sort(), [false, true]);
});

test("lock is released after success so a later send can run", async () => {
  const guard = createSendGuard();
  let n = 0;
  await guard.run(async () => void n++);
  assert.equal(guard.locked, false);
  await guard.run(async () => void n++);
  assert.equal(n, 2);
});

test("lock is released after a failure so the user can retry", async () => {
  const guard = createSendGuard();
  await assert.rejects(guard.run(async () => { throw new Error("offline"); }));
  assert.equal(guard.locked, false);
  const again = await guard.run(async () => "ok");
  assert.equal(again.ran, true);
});

test("lock is taken synchronously, before the first await", () => {
  const guard = createSendGuard();
  void guard.run(() => new Promise<void>(() => {}));
  assert.equal(guard.locked, true);
});
