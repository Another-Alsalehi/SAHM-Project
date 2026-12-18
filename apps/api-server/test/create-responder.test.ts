import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CREATE_RESPONDER_USAGE,
  PASSWORD_ON_ARGV_MESSAGE,
  argvContainsPasswordFlag,
  parseCreateResponderArgs,
  passwordFromEnv,
} from "../src/scripts/create-responder";

describe("create-responder argument parsing (F-08)", () => {
  it("refuses --password on the command line", () => {
    const withFlag = parseCreateResponderArgs([
      "--email",
      "a@b.om",
      "--name",
      "Ada",
      "--password",
      "correct-horse-battery-staple",
    ]);
    assert.equal(withFlag.ok, false);
    if (!withFlag.ok) assert.equal(withFlag.error, PASSWORD_ON_ARGV_MESSAGE);

    const withEquals = parseCreateResponderArgs([
      "--email",
      "a@b.om",
      "--name",
      "Ada",
      "--password=correct-horse-battery-staple",
    ]);
    assert.equal(withEquals.ok, false);
    if (!withEquals.ok) assert.equal(withEquals.error, PASSWORD_ON_ARGV_MESSAGE);
    assert.equal(argvContainsPasswordFlag(["--email", "a@b.om"]), false);
  });

  it("parses email, name and role when the password is not on argv", () => {
    const parsed = parseCreateResponderArgs(["--email", "Ops@Sahm.test", "--name", "Ops Officer", "--role", "admin"]);
    assert.deepEqual(parsed, { ok: true, email: "Ops@Sahm.test", name: "Ops Officer", role: "admin" });
  });

  it("prints usage when email or name is missing", () => {
    const missing = parseCreateResponderArgs(["--email", "a@b.om"]);
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.equal(missing.error, CREATE_RESPONDER_USAGE);
  });

  it("reads the password from SAHM_RESPONDER_PASSWORD and treats an empty value as unset", () => {
    assert.equal(passwordFromEnv({ SAHM_RESPONDER_PASSWORD: "correct-horse-battery-staple" }), "correct-horse-battery-staple");
    assert.equal(passwordFromEnv({ SAHM_RESPONDER_PASSWORD: "" }), null);
    assert.equal(passwordFromEnv({}), null);
  });
});
