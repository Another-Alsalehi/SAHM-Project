import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import jwt from "jsonwebtoken";
import type { AuthUser } from "@sahm/api-zod";
import { db, respondersTable } from "@sahm/db";
import { env } from "../config";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const N = 16384, R = 8, P = 1, KEYLEN = 64;

function scrypt(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCallback(password, salt, KEYLEN, { N, r: R, p: P }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

/** Format: scrypt$N$r$p$saltB64$hashB64 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt);
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, , , , saltB64, hashB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// Used to keep login timing constant when the e-mail does not exist.
export const DUMMY_HASH = `scrypt$${N}$${R}$${P}$${Buffer.alloc(16).toString("base64")}$${Buffer.alloc(KEYLEN).toString("base64")}`;

const TOKEN_TTL_SECONDS = 8 * 60 * 60;

/**
 * A length check alone is not enough: the placeholder shipped in .env.example is 53
 * characters long, so an operator who copies the template without regenerating would
 * boot a server whose signing key is public. Reject that explicitly.
 */
const PLACEHOLDER_MARKERS = ["replace-me", "changeme", "change-me", "your-secret", "example", "insecure", "secret-here"];
const MIN_DISTINCT_CHARS = 12;

export function assertAuthConfig() {
  const secret = env.jwtSecret;
  if (secret.length < 32) {
    throw new Error("JWT_SECRET must be set to at least 32 characters (openssl rand -hex 32).");
  }
  const lower = secret.toLowerCase();
  const marker = PLACEHOLDER_MARKERS.find((m) => lower.includes(m));
  if (marker) {
    throw new Error(
      `JWT_SECRET still looks like the template value (it contains "${marker}"). Generate a real one: openssl rand -hex 32.`,
    );
  }
  const distinct = new Set(secret).size;
  if (distinct < MIN_DISTINCT_CHARS) {
    throw new Error(
      `JWT_SECRET draws on only ${distinct} distinct characters, fewer than the ${MIN_DISTINCT_CHARS} required. Generate one with: openssl rand -hex 32.`,
    );
  }
}

export function signToken(user: AuthUser) {
  const token = jwt.sign({ email: user.email, name: user.name, role: user.role }, env.jwtSecret, {
    subject: user.id,
    expiresIn: TOKEN_TTL_SECONDS,
    algorithm: "HS256",
  });
  return { token, expiresAt: new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString() };
}

export async function requireResponder(req: Request, res: Response, next: NextFunction) {
  const header = req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) {
    res.status(401).json({ error: "Sign in required" });
    return;
  }
  try {
    const payload = jwt.verify(token, env.jwtSecret, { algorithms: ["HS256"] }) as jwt.JwtPayload;
    const id = String(payload.sub ?? "");
    if (!id) {
      res.status(401).json({ error: "Session expired. Sign in again." });
      return;
    }
    // Cheap indexed PK lookup: a deleted account must not keep working for the rest of the TTL (F-04).
    const [row] = await db
      .select({
        id: respondersTable.id,
        email: respondersTable.email,
        name: respondersTable.name,
        role: respondersTable.role,
      })
      .from(respondersTable)
      .where(eq(respondersTable.id, id))
      .limit(1);
    if (!row) {
      res.status(401).json({ error: "Session expired. Sign in again." });
      return;
    }
    req.user = {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role === "admin" ? "admin" : "responder",
    };
    next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError || error instanceof jwt.NotBeforeError) {
      res.status(401).json({ error: "Session expired. Sign in again." });
      return;
    }
    console.error("auth lookup failed", error);
    res.status(500).json({ error: "Unable to verify session" });
  }
}

/** Must run after requireResponder. Role comes from the live account row, not the token. */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (req.user?.role !== "admin") {
    res.status(403).json({ error: "Admin access required" });
    return;
  }
  next();
}
