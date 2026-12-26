import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "../lib/db.ts";
import { buildApp, HttpError, listen, signUser, readUser, type AuthUser } from "../lib/http.ts";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

const registerSchema = loginSchema.extend({
  fullName: z.string().min(2),
  role: z.enum(["ADMIN", "WAREHOUSE_MANAGER", "PICKER"]),
});

type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  full_name: string;
  role: AuthUser["role"];
};

function toUser(row: UserRow): AuthUser {
  return { id: row.id, email: row.email, role: row.role, name: row.full_name };
}

async function seed(): Promise<void> {
  const existing = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM users");
  if (existing.rows[0].n > 0) return;
  const people: Array<[string, string, string, AuthUser["role"]]> = [
    ["admin@wms.local", "Admin12345", "Администратор стенда", "ADMIN"],
    ["manager@wms.local", "Manager12345", "Смена склада", "WAREHOUSE_MANAGER"],
    ["picker@wms.local", "Picker12345", "Смена сборки", "PICKER"],
  ];
  for (const [email, password, fullName, role] of people) {
    await pool.query(
      "INSERT INTO users (id, email, password_hash, full_name, role) VALUES ($1, $2, $3, $4, $5)",
      [crypto.randomUUID(), email, await bcrypt.hash(password, 10), fullName, role],
    );
  }
}

const app = buildApp("auth");

app.post("/auth/login", async (request) => {
  const body = loginSchema.parse(request.body);
  const found = await pool.query<UserRow>("SELECT * FROM users WHERE email = $1", [body.email.toLowerCase()]);
  const row = found.rows[0];
  if (!row || !(await bcrypt.compare(body.password, row.password_hash))) {
    throw new HttpError(401, "Неверная почта или пароль");
  }
  const user = toUser(row);
  return { token: signUser(user), user };
});

app.get("/auth/me", async (request) => {
  return { user: readUser(request.headers.authorization) };
});

app.post("/auth/users", async (request) => {
  const actor = readUser(request.headers.authorization);
  if (actor.role !== "ADMIN") throw new HttpError(403, "Недостаточно прав");
  const body = registerSchema.parse(request.body);
  try {
    const id = crypto.randomUUID();
    await pool.query(
      "INSERT INTO users (id, email, password_hash, full_name, role) VALUES ($1, $2, $3, $4, $5)",
      [id, body.email.toLowerCase(), await bcrypt.hash(body.password, 10), body.fullName, body.role],
    );
    return { id, email: body.email.toLowerCase(), fullName: body.fullName, role: body.role };
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new HttpError(409, "Пользователь с такой почтой уже есть");
    }
    throw error;
  }
});

seed().then(() => listen(app, 3001)).catch((error) => {
  console.error(error);
  process.exit(1);
});
