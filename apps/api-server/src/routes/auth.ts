import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { LoginBody, type AuthUser, type LoginResponse } from "@sahm/api-zod";
import { db, respondersTable } from "@sahm/db";
import { writeAudit } from "../lib/audit";
import { DUMMY_HASH, requireResponder, signToken, verifyPassword } from "../lib/auth";
import { loginEmailLimiter, loginLimiter } from "../lib/limits";

const router: IRouter = Router();

router.post("/auth/login", loginLimiter, loginEmailLimiter, async (req, res) => {
  const parsed = LoginBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid e-mail and password" });
    return;
  }
  const { email, password } = parsed.data;
  try {
    const [row] = await db.select().from(respondersTable).where(eq(respondersTable.email, email));
    const ok = await verifyPassword(password, row?.passwordHash ?? DUMMY_HASH);
    if (!row || !ok) {
      await writeAudit(db, { action: "login_failed", actor: email, detail: "Failed sign-in attempt" });
      res.status(401).json({ error: "Incorrect e-mail or password" });
      return;
    }
    const user: AuthUser = { id: row.id, email: row.email, name: row.name, role: row.role === "admin" ? "admin" : "responder" };
    const { token, expiresAt } = signToken(user);
    await writeAudit(db, { action: "login", actor: row.email, detail: "Signed in" });
    const body: LoginResponse = { token, expiresAt, user };
    res.json(body);
  } catch (error) {
    console.error("login failed", error);
    res.status(500).json({ error: "Unable to sign in right now" });
  }
});

router.get("/auth/me", requireResponder, (req, res) => {
  res.json(req.user);
});

export default router;
