import cors from "@fastify/cors";
import Fastify, { type FastifyInstance } from "fastify";
import jwt from "jsonwebtoken";
import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export type AuthUser = {
  id: string;
  email: string;
  role: "ADMIN" | "WAREHOUSE_MANAGER" | "PICKER";
  name: string;
};

export function jwtSecret(): string {
  return process.env.JWT_SECRET ?? "dev-secret-change-me";
}

export function signUser(user: AuthUser): string {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role, name: user.name },
    jwtSecret(),
    { expiresIn: "12h" },
  );
}

export function readUser(header: string | undefined): AuthUser {
  if (!header?.startsWith("Bearer ")) {
    throw new HttpError(401, "Требуется вход");
  }
  try {
    const payload = jwt.verify(header.slice(7), jwtSecret()) as {
      sub: string;
      email: string;
      role: AuthUser["role"];
      name: string;
    };
    return { id: payload.sub, email: payload.email, role: payload.role, name: payload.name };
  } catch {
    throw new HttpError(401, "Сессия недействительна");
  }
}

export function assertRole(user: AuthUser, roles: AuthUser["role"][]): void {
  if (!roles.includes(user.role)) {
    throw new HttpError(403, "Недостаточно прав");
  }
}

export function buildApp(name: string): FastifyInstance {
  const app = Fastify({ logger: false });
  app.register(cors, { origin: true });
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: "Проверьте заполнение полей" });
    }
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({ error: error.message });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500 && error instanceof Error) {
      return reply.code(status).send({ error: error.message });
    }
    console.error(error);
    return reply.code(500).send({ error: "Внутренняя ошибка службы" });
  });
  app.get("/health", async () => ({ ok: true, service: name }));
  return app;
}

export function listen(app: FastifyInstance, fallbackPort: number): void {
  const port = Number(process.env.PORT ?? fallbackPort);
  app.listen({ port, host: "0.0.0.0" }).then(() => {
    console.log(`listening on ${port}`);
  }).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
