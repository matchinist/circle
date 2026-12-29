import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Sql } from "./db.ts";
import { DEMO_DOMAIN, DEMO_USERNAME } from "./demo.ts";
import { hashPassword } from "./password.ts";

const Input = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)).refine((e) => !e.endsWith(DEMO_DOMAIN), "Reserved address"),
  username: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_]{3,30}$/, "Use 3 to 30 letters, numbers or underscores")
    .refine((name) => name.toLowerCase() !== DEMO_USERNAME, "Reserved username"),
});

/**
 * Gives the person with this email a username and a new random password, creating them if needed.
 * Running it again resets the password and signs them out.
 */
export async function createPasswordAccount(sql: Sql, input: { email?: string; username?: string }) {
  const { email, username } = Input.parse(input);
  const password = randomBytes(12).toString("base64url");
  const passwordHash = await hashPassword(password);
  await sql.begin(async (tx) => {
    const [user] = await tx`
      INSERT INTO users (email, display_name, username, password_hash)
      VALUES (${email}, ${username}, ${username.toLowerCase()}, ${passwordHash})
      ON CONFLICT (email) DO UPDATE SET username = EXCLUDED.username, password_hash = EXCLUDED.password_hash
      RETURNING id`;
    await tx`DELETE FROM sessions WHERE user_id = ${user!.id}`;
  });
  return { username, password };
}
