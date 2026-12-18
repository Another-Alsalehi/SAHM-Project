import "../env";
import { emitKeypressEvents } from "node:readline";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

export const PASSWORD_ON_ARGV_MESSAGE =
  "Do not pass --password on the command line; it is visible in the process list. Set SAHM_RESPONDER_PASSWORD, or omit it to be prompted.";

export const CREATE_RESPONDER_USAGE =
  "Usage: SAHM_RESPONDER_PASSWORD='<12+ chars>' pnpm create-responder --email a@b.om --name \"Full Name\" [--role admin]\n" +
  "       Or omit SAHM_RESPONDER_PASSWORD to be prompted (input is hidden).";

export type ParsedCreateResponder =
  | { ok: true; email: string; name: string; role: "responder" | "admin" }
  | { ok: false; error: string };

export function argvContainsPasswordFlag(argv: string[]): boolean {
  return argv.some((a) => a === "--password" || a.startsWith("--password="));
}

export function parseCreateResponderArgs(argv: string[]): ParsedCreateResponder {
  if (argvContainsPasswordFlag(argv)) {
    return { ok: false, error: PASSWORD_ON_ARGV_MESSAGE };
  }
  let values: { email?: string; name?: string; role?: string };
  try {
    ({ values } = parseArgs({
      args: argv.filter((a) => a !== "--"),
      options: {
        email: { type: "string" },
        name: { type: "string" },
        role: { type: "string", default: "responder" },
      },
      strict: true,
    }));
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : CREATE_RESPONDER_USAGE };
  }
  if (!values.email || !values.name) {
    return { ok: false, error: CREATE_RESPONDER_USAGE };
  }
  if (values.role !== "responder" && values.role !== "admin") {
    return { ok: false, error: "Role must be responder or admin." };
  }
  return { ok: true, email: values.email, name: values.name, role: values.role };
}

export function passwordFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.SAHM_RESPONDER_PASSWORD;
  return value === undefined || value === "" ? null : value;
}

function readHiddenPassword(prompt: string): Promise<string> {
  return new Promise((resolvePassword, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
      reject(new Error("No TTY. Set SAHM_RESPONDER_PASSWORD instead of prompting."));
      return;
    }
    emitKeypressEvents(stdin);
    process.stderr.write(prompt);
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    let buf = "";
    const finish = (error?: Error) => {
      stdin.off("keypress", onKey);
      stdin.setRawMode(wasRaw ?? false);
      stdin.pause();
      process.stderr.write("\n");
      if (error) reject(error);
      else resolvePassword(buf);
    };
    const onKey = (_chunk: string, key: { name?: string; ctrl?: boolean; sequence?: string }) => {
      if (key.ctrl && key.name === "c") {
        finish(new Error("Cancelled"));
        return;
      }
      if (key.name === "return" || key.name === "enter") {
        finish();
        return;
      }
      if (key.name === "backspace") {
        buf = buf.slice(0, -1);
        return;
      }
      const seq = key.sequence ?? "";
      if (seq && seq.length === 1 && seq >= " ") buf += seq;
    };
    stdin.on("keypress", onKey);
  });
}

async function resolvePassword(): Promise<string> {
  const fromEnv = passwordFromEnv();
  if (fromEnv !== null) return fromEnv;
  return readHiddenPassword("Password: ");
}

async function main() {
  const parsed = parseCreateResponderArgs(process.argv.slice(2));
  if (!parsed.ok) {
    console.error(parsed.error);
    process.exit(1);
  }
  let password: string;
  try {
    password = await resolvePassword();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Unable to read the password.");
    process.exit(1);
  }
  if (password.length < 12) {
    console.error("Password must be at least 12 characters.");
    process.exit(1);
  }

  const { randomUUID } = await import("node:crypto");
  const { eq } = await import("drizzle-orm");
  const { db, pool, respondersTable } = await import("@sahm/db");
  const { hashPassword } = await import("../lib/auth");

  const email = parsed.email.trim().toLowerCase();
  const passwordHash = await hashPassword(password);
  const [existing] = await db.select().from(respondersTable).where(eq(respondersTable.email, email));
  if (existing) {
    await db
      .update(respondersTable)
      .set({ passwordHash, name: parsed.name, role: parsed.role })
      .where(eq(respondersTable.email, email));
    console.log(`Updated responder ${email}`);
  } else {
    await db.insert(respondersTable).values({
      id: randomUUID(),
      email,
      name: parsed.name,
      passwordHash,
      role: parsed.role,
      createdAt: new Date(),
    });
    console.log(`Created responder ${email}`);
  }
  await pool.end();
}

const thisFile = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === thisFile) {
  await main();
}
