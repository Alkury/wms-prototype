import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSchema, graphql } from "graphql";
import { buildApp, listen, readUser, type AuthUser } from "../lib/http.ts";

const schema = buildSchema(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "schema.graphql"), "utf8"));

const authUrl = () => process.env.AUTH_URL ?? "http://127.0.0.1:3001";
const warehouseUrl = () => process.env.WAREHOUSE_URL ?? "http://127.0.0.1:3002";
const fulfillmentUrl = () => process.env.FULFILLMENT_URL ?? "http://127.0.0.1:3003";

type Ctx = { user: AuthUser | null; token: string | null };

async function call(url: string, token: string | null, init?: { method?: string; body?: unknown }): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(url, {
    method: init?.method ?? "GET",
    headers,
    body: init?.method === "POST" ? JSON.stringify(init.body ?? {}) : undefined,
  });
  const payload = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "Служба недоступна");
  return payload;
}

function requireUser(ctx: Ctx): AuthUser {
  if (!ctx.user || !ctx.token) throw new Error("Требуется вход");
  return ctx.user;
}

const root = {
  login: async ({ email, password }: { email: string; password: string }) => {
    const payload = await call(`${authUrl()}/auth/login`, null, { method: "POST", body: { email, password } }) as {
      token: string;
      user: { id: string; email: string; role: string; name: string };
    };
    return {
      token: payload.token,
      user: { id: payload.user.id, email: payload.user.email, role: payload.user.role, fullName: payload.user.name },
    };
  },
  me: async (_args: unknown, ctx: Ctx) => {
    requireUser(ctx);
    const payload = await call(`${authUrl()}/auth/me`, ctx.token) as {
      user: { id: string; email: string; role: string; name: string };
    };
    return {
      id: payload.user.id,
      email: payload.user.email,
      role: payload.user.role,
      fullName: payload.user.name,
    };
  },
  products: async (_args: unknown, ctx: Ctx) => {
    requireUser(ctx);
    const payload = await call(`${warehouseUrl()}/products`, ctx.token);
    return payload.products;
  },
  locations: async (_args: unknown, ctx: Ctx) => {
    requireUser(ctx);
    const payload = await call(`${warehouseUrl()}/locations`, ctx.token);
    const locations = payload.locations as Array<{ id: string; code: string; zone: string; warehouse_code: string }>;
    return locations.map((row) => ({ ...row, warehouseCode: row.warehouse_code }));
  },
  stock: async (_args: unknown, ctx: Ctx) => {
    requireUser(ctx);
    const payload = await call(`${warehouseUrl()}/stock`, ctx.token);
    const stock = payload.stock as Array<{ sku: string; product_name: string; location_code: string; zone: string; on_hand: number; reserved: number; available: number }>;
    return stock.map((row) => ({
      sku: row.sku,
      productName: row.product_name,
      locationCode: row.location_code,
      zone: row.zone,
      onHand: Number(row.on_hand),
      reserved: Number(row.reserved),
      available: Number(row.available),
    }));
  },
  movements: async (_args: unknown, ctx: Ctx) => {
    requireUser(ctx);
    const payload = await call(`${warehouseUrl()}/movements`, ctx.token);
    const movements = payload.movements as Array<{ id: string; type: string; sku: string; location_code: string; qty: number; created_at: string }>;
    return movements.map((row) => ({
      id: row.id,
      type: row.type,
      sku: row.sku,
      locationCode: row.location_code,
      qty: Number(row.qty),
      createdAt: new Date(row.created_at).toISOString(),
    }));
  },
  orders: async (_args: unknown, ctx: Ctx) => {
    requireUser(ctx);
    const payload = await call(`${fulfillmentUrl()}/orders`, ctx.token);
    return payload.orders;
  },
  createProduct: async (args: { sku: string; name: string; unit?: string }, ctx: Ctx) => {
    requireUser(ctx);
    return call(`${warehouseUrl()}/products`, ctx.token, {
      method: "POST",
      body: { sku: args.sku, name: args.name, unit: args.unit ?? "шт" },
    });
  },
  postReceipt: async (args: { supplier: string; lines: unknown[] }, ctx: Ctx) => {
    requireUser(ctx);
    return call(`${warehouseUrl()}/receipts`, ctx.token, { method: "POST", body: args });
  },
  createOrder: async (args: { lines: unknown[] }, ctx: Ctx) => {
    requireUser(ctx);
    const payload = await call(`${fulfillmentUrl()}/orders`, ctx.token, { method: "POST", body: { lines: args.lines } });
    return payload.order;
  },
  confirmPick: async ({ orderId }: { orderId: string }, ctx: Ctx) => {
    requireUser(ctx);
    const payload = await call(`${fulfillmentUrl()}/orders/${orderId}/confirm-pick`, ctx.token, { method: "POST" });
    return payload.order;
  },
  advanceShipment: async ({ orderId }: { orderId: string }, ctx: Ctx) => {
    requireUser(ctx);
    const payload = await call(`${fulfillmentUrl()}/orders/${orderId}/advance`, ctx.token, { method: "POST" });
    return payload.order;
  },
  cancelOrder: async ({ orderId }: { orderId: string }, ctx: Ctx) => {
    requireUser(ctx);
    const payload = await call(`${fulfillmentUrl()}/orders/${orderId}/cancel`, ctx.token, { method: "POST" });
    return payload.order;
  },
};

const app = buildApp("gateway");

app.post("/graphql", async (request) => {
  const body = request.body as { query?: string; variables?: Record<string, unknown> };
  let user: AuthUser | null = null;
  try {
    user = readUser(request.headers.authorization);
  } catch {
    user = null;
  }
  const token = request.headers.authorization?.startsWith("Bearer ")
    ? request.headers.authorization.slice(7)
    : null;
  return graphql({
    schema,
    source: body.query ?? "",
    variableValues: body.variables,
    rootValue: root,
    contextValue: { user, token } satisfies Ctx,
  });
});

listen(app, 4000);
