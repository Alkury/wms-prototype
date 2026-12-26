import type { PoolClient } from "pg";
import { z } from "zod";
import { pool, tx } from "../lib/db.ts";
import { assertRole, buildApp, HttpError, listen, readUser, type AuthUser } from "../lib/http.ts";
import { allocate, type Allocation } from "./allocate.ts";

const productSchema = z.object({
  sku: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(200),
  unit: z.string().trim().min(1).max(20).default("шт"),
});

const receiptSchema = z.object({
  supplier: z.string().trim().min(1),
  lines: z.array(z.object({
    sku: z.string().trim().min(1),
    locationCode: z.string().trim().min(1),
    qty: z.number().int().positive(),
  })).min(1),
});

const reserveSchema = z.object({
  orderId: z.string().uuid(),
  lines: z.array(z.object({
    sku: z.string().trim().min(1),
    qty: z.number().int().positive(),
  })).min(1),
});

const STAFF: AuthUser["role"][] = ["ADMIN", "WAREHOUSE_MANAGER"];
const PICK_STAFF: AuthUser["role"][] = ["ADMIN", "WAREHOUSE_MANAGER", "PICKER"];

async function seed(): Promise<void> {
  const existing = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM warehouses");
  if (existing.rows[0].n > 0) return;
  const warehouseId = crypto.randomUUID();
  await pool.query(
    "INSERT INTO warehouses (id, code, name) VALUES ($1, 'WH-1', 'Основной склад')",
    [warehouseId],
  );
  await pool.query(
    "INSERT INTO locations (id, warehouse_id, code, zone) VALUES ($1, $3, 'A-01', 'Приёмка'), ($2, $3, 'B-01', 'Хранение')",
    [crypto.randomUUID(), crypto.randomUUID(), warehouseId],
  );
}

async function productId(client: PoolClient, sku: string): Promise<string> {
  const found = await client.query<{ id: string }>("SELECT id FROM products WHERE sku = $1", [sku]);
  if (!found.rowCount) throw new HttpError(404, `Товар ${sku} не найден`);
  return found.rows[0].id;
}

async function writeMovement(
  client: PoolClient,
  type: string,
  productIdValue: string,
  locationId: string,
  qty: number,
  refType: string,
  refId: string,
): Promise<void> {
  await client.query(
    `INSERT INTO movements (id, type, product_id, location_id, qty, ref_type, ref_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [crypto.randomUUID(), type, productIdValue, locationId, qty, refType, refId],
  );
}

async function allocationsOf(client: PoolClient, reservationId: string) {
  const rows = await client.query<{ sku: string; location_code: string; qty: number }>(
    `SELECT p.sku, l.code AS location_code, rl.qty
     FROM reservation_lines rl
     JOIN products p ON p.id = rl.product_id
     JOIN locations l ON l.id = rl.location_id
     WHERE rl.reservation_id = $1
     ORDER BY p.sku, l.code`,
    [reservationId],
  );
  return rows.rows.map((row) => ({ sku: row.sku, locationCode: row.location_code, qty: row.qty }));
}

const app = buildApp("warehouse");

app.get("/products", async (request) => {
  readUser(request.headers.authorization);
  const rows = await pool.query("SELECT id, sku, name, unit FROM products ORDER BY sku");
  return { products: rows.rows };
});

app.post("/products", async (request) => {
  const user = readUser(request.headers.authorization);
  assertRole(user, STAFF);
  const body = productSchema.parse(request.body);
  try {
    const id = crypto.randomUUID();
    await pool.query(
      "INSERT INTO products (id, sku, name, unit) VALUES ($1, $2, $3, $4)",
      [id, body.sku, body.name, body.unit],
    );
    return { id, ...body };
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new HttpError(409, "Такой артикул уже есть");
    throw error;
  }
});

app.get("/locations", async (request) => {
  readUser(request.headers.authorization);
  const rows = await pool.query(
    `SELECT l.id, l.code, l.zone, w.code AS warehouse_code
     FROM locations l JOIN warehouses w ON w.id = l.warehouse_id
     ORDER BY l.code`,
  );
  return { locations: rows.rows };
});

app.get("/stock", async (request) => {
  readUser(request.headers.authorization);
  const rows = await pool.query(
    `SELECT p.sku, p.name AS product_name, l.code AS location_code, l.zone,
            sb.on_hand, sb.reserved, (sb.on_hand - sb.reserved) AS available
     FROM stock_balances sb
     JOIN products p ON p.id = sb.product_id
     JOIN locations l ON l.id = sb.location_id
     ORDER BY p.sku, l.code`,
  );
  return { stock: rows.rows };
});

app.get("/movements", async (request) => {
  readUser(request.headers.authorization);
  const rows = await pool.query(
    `SELECT m.id, m.type, p.sku, l.code AS location_code, m.qty, m.created_at
     FROM movements m
     JOIN products p ON p.id = m.product_id
     JOIN locations l ON l.id = m.location_id
     ORDER BY m.created_at DESC
     LIMIT 50`,
  );
  return { movements: rows.rows };
});

app.post("/receipts", async (request) => {
  const user = readUser(request.headers.authorization);
  assertRole(user, STAFF);
  const body = receiptSchema.parse(request.body);
  return tx(async (client) => {
    const warehouse = await client.query<{ id: string }>("SELECT id FROM warehouses WHERE code = 'WH-1'");
    const warehouseId = warehouse.rows[0]?.id;
    if (!warehouseId) throw new HttpError(500, "Склад стенда не подготовлен");
    const receiptId = crypto.randomUUID();
    await client.query(
      "INSERT INTO receipts (id, warehouse_id, supplier) VALUES ($1, $2, $3)",
      [receiptId, warehouseId, body.supplier],
    );
    for (const line of body.lines) {
      const pid = await productId(client, line.sku);
      const location = await client.query<{ id: string }>(
        "SELECT id FROM locations WHERE code = $1 AND warehouse_id = $2",
        [line.locationCode, warehouseId],
      );
      if (!location.rowCount) throw new HttpError(404, `Ячейка ${line.locationCode} не найдена`);
      const locationId = location.rows[0].id;
      await client.query(
        "INSERT INTO receipt_lines (id, receipt_id, product_id, location_id, qty) VALUES ($1, $2, $3, $4, $5)",
        [crypto.randomUUID(), receiptId, pid, locationId, line.qty],
      );
      await client.query(
        `INSERT INTO stock_balances (product_id, location_id, on_hand, reserved)
         VALUES ($1, $2, $3, 0)
         ON CONFLICT (product_id, location_id)
         DO UPDATE SET on_hand = stock_balances.on_hand + EXCLUDED.on_hand`,
        [pid, locationId, line.qty],
      );
      await writeMovement(client, "RECEIPT", pid, locationId, line.qty, "receipt", receiptId);
    }
    return { id: receiptId };
  });
});

app.post("/reservations", async (request) => {
  const user = readUser(request.headers.authorization);
  assertRole(user, STAFF);
  const body = reserveSchema.parse(request.body);
  return tx(async (client) => {
    const existing = await client.query<{ id: string; status: string }>(
      "SELECT id, status FROM reservations WHERE order_id = $1",
      [body.orderId],
    );
    if (existing.rowCount) {
      if (existing.rows[0].status !== "ACTIVE") throw new HttpError(409, "Резерв по заказу уже закрыт");
      return { allocations: await allocationsOf(client, existing.rows[0].id) };
    }
    const reservationId = crypto.randomUUID();
    await client.query(
      "INSERT INTO reservations (id, order_id, status) VALUES ($1, $2, 'ACTIVE')",
      [reservationId, body.orderId],
    );
    const response: Array<{ sku: string; locationCode: string; qty: number }> = [];
    for (const line of body.lines) {
      const pid = await productId(client, line.sku);
      const balances = await client.query<{ location_id: string; location_code: string; available: number }>(
        `SELECT sb.location_id, l.code AS location_code, (sb.on_hand - sb.reserved) AS available
         FROM stock_balances sb
         JOIN locations l ON l.id = sb.location_id
         WHERE sb.product_id = $1 AND (sb.on_hand - sb.reserved) > 0
         ORDER BY l.code
         FOR UPDATE OF sb`,
        [pid],
      );
      const plan: Allocation[] | null = allocate(
        balances.rows.map((row) => ({
          locationId: row.location_id,
          locationCode: row.location_code,
          available: Number(row.available),
        })),
        line.qty,
      );
      if (!plan) throw new HttpError(409, `Недостаточно свободного остатка по ${line.sku}`);
      for (const piece of plan) {
        const updated = await client.query(
          `UPDATE stock_balances
           SET reserved = reserved + $3
           WHERE product_id = $1 AND location_id = $2 AND reserved + $3 <= on_hand`,
          [pid, piece.locationId, piece.qty],
        );
        if (!updated.rowCount) throw new HttpError(409, `Остаток по ${line.sku} изменился во время резерва`);
        await client.query(
          `INSERT INTO reservation_lines (id, reservation_id, product_id, location_id, qty)
           VALUES ($1, $2, $3, $4, $5)`,
          [crypto.randomUUID(), reservationId, pid, piece.locationId, piece.qty],
        );
        await writeMovement(client, "RESERVE", pid, piece.locationId, piece.qty, "order", body.orderId);
        response.push({ sku: line.sku, locationCode: piece.locationCode, qty: piece.qty });
      }
    }
    return { allocations: response };
  });
});

app.post<{ Params: { orderId: string } }>("/reservations/:orderId/commit", async (request) => {
  const user = readUser(request.headers.authorization);
  assertRole(user, PICK_STAFF);
  const orderId = request.params.orderId;
  return tx(async (client) => {
    const found = await client.query<{ id: string; status: string }>(
      "SELECT id, status FROM reservations WHERE order_id = $1 FOR UPDATE",
      [orderId],
    );
    if (!found.rowCount) throw new HttpError(404, "Резерв не найден");
    if (found.rows[0].status === "COMMITTED") return { status: "COMMITTED" };
    if (found.rows[0].status !== "ACTIVE") throw new HttpError(409, "Резерв нельзя провести");
    const lines = await client.query<{ product_id: string; location_id: string; qty: number }>(
      "SELECT product_id, location_id, qty FROM reservation_lines WHERE reservation_id = $1",
      [found.rows[0].id],
    );
    for (const line of lines.rows) {
      const updated = await client.query(
        `UPDATE stock_balances
         SET on_hand = on_hand - $3, reserved = reserved - $3
         WHERE product_id = $1 AND location_id = $2 AND reserved >= $3 AND on_hand >= $3`,
        [line.product_id, line.location_id, line.qty],
      );
      if (!updated.rowCount) throw new HttpError(409, "Не удалось списать резерв");
      await writeMovement(client, "PICK", line.product_id, line.location_id, line.qty, "order", orderId);
    }
    await client.query("UPDATE reservations SET status = 'COMMITTED' WHERE id = $1", [found.rows[0].id]);
    return { status: "COMMITTED" };
  });
});

app.post<{ Params: { orderId: string } }>("/reservations/:orderId/release", async (request) => {
  const user = readUser(request.headers.authorization);
  assertRole(user, STAFF);
  const orderId = request.params.orderId;
  return tx(async (client) => {
    const found = await client.query<{ id: string; status: string }>(
      "SELECT id, status FROM reservations WHERE order_id = $1 FOR UPDATE",
      [orderId],
    );
    if (!found.rowCount) throw new HttpError(404, "Резерв не найден");
    if (found.rows[0].status === "RELEASED") return { status: "RELEASED" };
    if (found.rows[0].status !== "ACTIVE") throw new HttpError(409, "Проведённый резерв нельзя снять");
    const lines = await client.query<{ product_id: string; location_id: string; qty: number }>(
      "SELECT product_id, location_id, qty FROM reservation_lines WHERE reservation_id = $1",
      [found.rows[0].id],
    );
    for (const line of lines.rows) {
      const updated = await client.query(
        `UPDATE stock_balances SET reserved = reserved - $3
         WHERE product_id = $1 AND location_id = $2 AND reserved >= $3`,
        [line.product_id, line.location_id, line.qty],
      );
      if (!updated.rowCount) throw new HttpError(409, "Не удалось снять резерв");
      await writeMovement(client, "RELEASE", line.product_id, line.location_id, line.qty, "order", orderId);
    }
    await client.query("UPDATE reservations SET status = 'RELEASED' WHERE id = $1", [found.rows[0].id]);
    return { status: "RELEASED" };
  });
});

seed().then(() => listen(app, 3002)).catch((error) => {
  console.error(error);
  process.exit(1);
});
