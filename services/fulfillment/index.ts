import { z } from "zod";
import { pool, tx } from "../lib/db.ts";
import { assertRole, buildApp, HttpError, listen, readUser, type AuthUser } from "../lib/http.ts";

const orderSchema = z.object({
  lines: z.array(z.object({
    sku: z.string().trim().min(1),
    qty: z.number().int().positive(),
  })).min(1),
});

const STAFF: AuthUser["role"][] = ["ADMIN", "WAREHOUSE_MANAGER"];
const PICK_STAFF: AuthUser["role"][] = ["ADMIN", "WAREHOUSE_MANAGER", "PICKER"];

const NEXT_STATUS: Record<string, string> = {
  PICKED: "HANDED_TO_CARRIER",
  HANDED_TO_CARRIER: "IN_TRANSIT",
  IN_TRANSIT: "DELIVERED",
};

type OrderView = {
  id: string;
  number: string;
  status: string;
  lines: Array<{ sku: string; qty: number }>;
  pickLines: Array<{ sku: string; locationCode: string; qty: number }>;
  events: Array<{ status: string; createdAt: string }>;
};

async function warehouse(path: string, token: string, body?: unknown): Promise<{ allocations?: Array<{ sku: string; locationCode: string; qty: number }> }> {
  const base = process.env.WAREHOUSE_URL ?? "http://127.0.0.1:3002";
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body ?? {}),
  });
  const payload = await response.json().catch(() => ({})) as { error?: string; allocations?: OrderView["pickLines"] };
  if (!response.ok) throw new HttpError(response.status, payload.error ?? "Склад отклонил операцию");
  return payload;
}

async function orderView(id: string): Promise<OrderView> {
  const order = await pool.query<{ id: string; number: string; status: string }>(
    "SELECT id, number, status FROM orders WHERE id = $1",
    [id],
  );
  if (!order.rowCount) throw new HttpError(404, "Заказ не найден");
  const lines = await pool.query<{ sku: string; qty: number }>(
    "SELECT sku, qty FROM order_lines WHERE order_id = $1 ORDER BY sku",
    [id],
  );
  const pickLines = await pool.query<{ sku: string; location_code: string; qty: number }>(
    "SELECT sku, location_code, qty FROM pick_lines WHERE order_id = $1 ORDER BY location_code, sku",
    [id],
  );
  const events = await pool.query<{ status: string; created_at: Date }>(
    "SELECT status, created_at FROM shipment_events WHERE order_id = $1 ORDER BY created_at",
    [id],
  );
  return {
    id: order.rows[0].id,
    number: order.rows[0].number,
    status: order.rows[0].status,
    lines: lines.rows.map((row) => ({ sku: row.sku, qty: Number(row.qty) })),
    pickLines: pickLines.rows.map((row) => ({ sku: row.sku, locationCode: row.location_code, qty: Number(row.qty) })),
    events: events.rows.map((row) => ({ status: row.status, createdAt: row.created_at.toISOString() })),
  };
}

async function mark(id: string, status: string): Promise<void> {
  await pool.query("UPDATE orders SET status = $2, updated_at = now() WHERE id = $1", [id, status]);
  await pool.query(
    "INSERT INTO shipment_events (id, order_id, status) VALUES ($1, $2, $3)",
    [crypto.randomUUID(), id, status],
  );
}

const app = buildApp("fulfillment");

app.get("/orders", async (request) => {
  readUser(request.headers.authorization);
  const rows = await pool.query<{ id: string }>("SELECT id FROM orders ORDER BY created_at DESC");
  const orders = [];
  for (const row of rows.rows) orders.push(await orderView(row.id));
  return { orders };
});

app.get<{ Params: { id: string } }>("/orders/:id", async (request) => {
  readUser(request.headers.authorization);
  return { order: await orderView(request.params.id) };
});

app.post("/orders", async (request) => {
  const user = readUser(request.headers.authorization);
  assertRole(user, STAFF);
  const body = orderSchema.parse(request.body);
  const token = request.headers.authorization?.slice(7) ?? "";
  const id = crypto.randomUUID();
  const created = await tx(async (client) => {
    const numberRow = await client.query<{ n: string }>("SELECT lpad(nextval('order_number_seq')::text, 4, '0') AS n");
    const number = `ЗК-${numberRow.rows[0].n}`;
    await client.query(
      "INSERT INTO orders (id, number, status) VALUES ($1, $2, 'RESERVED')",
      [id, number],
    );
    for (const line of body.lines) {
      await client.query(
        "INSERT INTO order_lines (id, order_id, sku, qty) VALUES ($1, $2, $3, $4)",
        [crypto.randomUUID(), id, line.sku, line.qty],
      );
    }
    return number;
  });

  try {
    const reserved = await warehouse("/reservations", token, { orderId: id, lines: body.lines });
    await tx(async (client) => {
      for (const line of reserved.allocations ?? []) {
        await client.query(
          "INSERT INTO pick_lines (id, order_id, sku, location_code, qty) VALUES ($1, $2, $3, $4, $5)",
          [crypto.randomUUID(), id, line.sku, line.locationCode, line.qty],
        );
      }
      await client.query(
        "INSERT INTO shipment_events (id, order_id, status) VALUES ($1, $2, 'RESERVED')",
        [crypto.randomUUID(), id],
      );
    });
  } catch (error) {
    await warehouse(`/reservations/${id}/release`, token).catch(() => undefined);
    await pool.query("DELETE FROM pick_lines WHERE order_id = $1", [id]);
    await pool.query("DELETE FROM shipment_events WHERE order_id = $1", [id]);
    await pool.query("DELETE FROM order_lines WHERE order_id = $1", [id]);
    await pool.query("DELETE FROM orders WHERE id = $1", [id]);
    throw error;
  }

  void created;
  return { order: await orderView(id) };
});

app.post<{ Params: { id: string } }>("/orders/:id/confirm-pick", async (request) => {
  const user = readUser(request.headers.authorization);
  assertRole(user, PICK_STAFF);
  const current = await orderView(request.params.id);
  if (current.status === "RESERVED") {
    const token = request.headers.authorization?.slice(7) ?? "";
    await warehouse(`/reservations/${request.params.id}/commit`, token);
    await mark(request.params.id, "PICKED");
  } else if (current.status === "PICKED" || NEXT_STATUS[current.status] || current.status === "DELIVERED") {
    return { order: current };
  } else {
    throw new HttpError(409, "Сборка на этом статусе недоступна");
  }
  return { order: await orderView(request.params.id) };
});

app.post<{ Params: { id: string } }>("/orders/:id/advance", async (request) => {
  const user = readUser(request.headers.authorization);
  assertRole(user, STAFF);
  const current = await orderView(request.params.id);
  const next = NEXT_STATUS[current.status];
  if (!next) throw new HttpError(409, "Статус отгрузки дальше не переводится");
  await mark(request.params.id, next);
  return { order: await orderView(request.params.id) };
});

app.post<{ Params: { id: string } }>("/orders/:id/cancel", async (request) => {
  const user = readUser(request.headers.authorization);
  assertRole(user, STAFF);
  const current = await orderView(request.params.id);
  if (current.status === "CANCELLED") return { order: current };
  if (current.status !== "RESERVED") throw new HttpError(409, "После сборки заказ не отменяется");
  const token = request.headers.authorization?.slice(7) ?? "";
  await warehouse(`/reservations/${request.params.id}/release`, token);
  await mark(request.params.id, "CANCELLED");
  return { order: await orderView(request.params.id) };
});

listen(app, 3003);
