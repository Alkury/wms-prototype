import { useEffect, useState, type FormEvent } from "react";
import { gql, type Location, type Movement, type Order, type StockRow, type User } from "./api";

const STATUS: Record<string, string> = {
  RESERVED: "Зарезервирован",
  PICKED: "Собран",
  HANDED_TO_CARRIER: "Передан перевозчику",
  IN_TRANSIT: "В пути",
  DELIVERED: "Доставлен",
  CANCELLED: "Отменён",
};

const MOVE: Record<string, string> = {
  RECEIPT: "Приёмка",
  RESERVE: "Резерв",
  RELEASE: "Снятие резерва",
  PICK: "Списание",
};

const ROLE: Record<string, string> = {
  ADMIN: "Администратор",
  WAREHOUSE_MANAGER: "Менеджер склада",
  PICKER: "Комплектовщик",
};

function statusClass(status: string): string {
  if (status === "DELIVERED") return "chip done";
  if (status === "RESERVED" || status === "CANCELLED") return "chip warn";
  return "chip";
}

export function App() {
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem("token"));
  const [user, setUser] = useState<User | null>(null);
  const [tab, setTab] = useState<"stock" | "receipt" | "orders">("stock");

  useEffect(() => {
    if (!token) return;
    gql<{ me: User }>("query { me { id email fullName role } }", undefined, token)
      .then((data) => setUser(data.me))
      .catch(() => {
        sessionStorage.removeItem("token");
        setToken(null);
      });
  }, [token]);

  if (!token || !user) {
    return <Login onSuccess={(next, person) => { sessionStorage.setItem("token", next); setToken(next); setUser(person); }} />;
  }

  const staff = user.role !== "PICKER";

  return (
    <div className="shell">
      <aside className="rail">
        <div className="eyebrow">Склад WH-1</div>
        <h2>Отгрузка заказов</h2>
        <button className={tab === "stock" ? "active" : ""} onClick={() => setTab("stock")}>Остатки</button>
        {staff && <button className={tab === "receipt" ? "active" : ""} onClick={() => setTab("receipt")}>Приёмка</button>}
        <button className={tab === "orders" ? "active" : ""} onClick={() => setTab("orders")}>Заказы</button>
        <div className="who">
          <div>{ROLE[user.role] ?? user.role}</div>
          <div>{user.email}</div>
          <button onClick={() => { sessionStorage.removeItem("token"); setToken(null); setUser(null); }}>Выйти</button>
        </div>
      </aside>
      <main className="main">
        {tab === "stock" && <Stock token={token} />}
        {tab === "receipt" && staff && <Receipt token={token} />}
        {tab === "orders" && <Orders token={token} staff={staff} />}
      </main>
    </div>
  );
}

function Login({ onSuccess }: { onSuccess: (token: string, user: User) => void }) {
  const [email, setEmail] = useState("manager@wms.local");
  const [password, setPassword] = useState("Manager12345");
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      const data = await gql<{ login: { token: string; user: User } }>(
        "mutation($email: String!, $password: String!) { login(email: $email, password: $password) { token user { id email fullName role } } }",
        { email, password },
      );
      onSuccess(data.login.token, data.login.user);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Вход не выполнен");
    }
  }

  return (
    <div className="login-wrap">
      <section className="login-hero">
        <div className="eyebrow">Учебный стенд</div>
        <h1>Склад интернет-магазина</h1>
        <p>Приёмка в ячейку, резерв под заказ, сборка и три статуса передачи в доставку. Остаток не уходит в минус.</p>
      </section>
      <section className="login-panel">
        <form className="card" onSubmit={submit}>
          <h2>Вход</h2>
          <p className="note">Менеджер: manager@wms.local / Manager12345. Комплектовщик: picker@wms.local / Picker12345.</p>
          <label>Почта<input value={email} onChange={(event) => setEmail(event.target.value)} /></label>
          <label>Пароль<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          <div className="error">{error}</div>
          <button className="primary" type="submit">Войти</button>
        </form>
      </section>
    </div>
  );
}

function Stock({ token }: { token: string }) {
  const [rows, setRows] = useState<StockRow[]>([]);
  const [moves, setMoves] = useState<Movement[]>([]);
  const [error, setError] = useState("");

  async function load() {
    try {
      const data = await gql<{ stock: StockRow[]; movements: Movement[] }>(
        "query { stock { sku productName locationCode zone onHand reserved available } movements { id type sku locationCode qty createdAt } }",
        undefined,
        token,
      );
      setRows(data.stock);
      setMoves(data.movements);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось загрузить остатки");
    }
  }

  useEffect(() => { void load(); }, [token]);

  return (
    <>
      <header className="row">
        <h1>Остатки по ячейкам</h1>
        <button className="ghost" onClick={() => void load()}>Обновить</button>
      </header>
      <div className="error">{error}</div>
      <section className="panel">
        <table>
          <thead>
            <tr><th>Артикул</th><th>Товар</th><th>Ячейка</th><th>Зона</th><th>Наличие</th><th>Резерв</th><th>Доступно</th></tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.sku}-${row.locationCode}`}>
                <td>{row.sku}</td><td>{row.productName}</td><td>{row.locationCode}</td><td>{row.zone}</td>
                <td>{row.onHand}</td><td>{row.reserved}</td><td>{row.available}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={7}>Приёмки ещё не было.</td></tr>}
          </tbody>
        </table>
      </section>
      <section className="panel">
        <h3>Последние движения</h3>
        <table>
          <thead><tr><th>Тип</th><th>Артикул</th><th>Ячейка</th><th>Количество</th></tr></thead>
          <tbody>
            {moves.map((move) => (
              <tr key={move.id}><td>{MOVE[move.type] ?? move.type}</td><td>{move.sku}</td><td>{move.locationCode}</td><td>{move.qty}</td></tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function Receipt({ token }: { token: string }) {
  const [locations, setLocations] = useState<Location[]>([]);
  const [sku, setSku] = useState("SKU-100");
  const [name, setName] = useState("Футболка базовая");
  const [supplier, setSupplier] = useState("Поставщик «Север»");
  const [locationCode, setLocationCode] = useState("A-01");
  const [qty, setQty] = useState(10);
  const [message, setMessage] = useState("");

  useEffect(() => {
    gql<{ locations: Location[] }>("query { locations { id code zone warehouseCode } }", undefined, token)
      .then((data) => {
        setLocations(data.locations);
        if (data.locations[0]) setLocationCode(data.locations[0].code);
      })
      .catch((reason) => setMessage(reason instanceof Error ? reason.message : "Ячейки не загрузились"));
  }, [token]);

  async function createProduct(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    try {
      await gql("mutation($sku: String!, $name: String!) { createProduct(sku: $sku, name: $name) { id } }", { sku, name }, token);
      setMessage(`Товар ${sku} записан в справочник.`);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Товар не создан");
    }
  }

  async function postReceipt(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    try {
      await gql(
        "mutation($supplier: String!, $lines: [ReceiptLineInput!]!) { postReceipt(supplier: $supplier, lines: $lines) { id } }",
        { supplier, lines: [{ sku, locationCode, qty }] },
        token,
      );
      setMessage(`Принято ${qty} шт. артикула ${sku} в ячейку ${locationCode}.`);
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Приёмка не проведена");
    }
  }

  return (
    <>
      <h1>Приёмка</h1>
      <div className="grid-2">
        <form className="panel" onSubmit={createProduct}>
          <h3>Новый товар</h3>
          <label>Артикул<input value={sku} onChange={(event) => setSku(event.target.value)} /></label>
          <label>Название<input value={name} onChange={(event) => setName(event.target.value)} /></label>
          <button className="primary" type="submit">Добавить в справочник</button>
        </form>
        <form className="panel" onSubmit={postReceipt}>
          <h3>Документ приёмки</h3>
          <label>Поставщик<input value={supplier} onChange={(event) => setSupplier(event.target.value)} /></label>
          <label>Ячейка
            <select value={locationCode} onChange={(event) => setLocationCode(event.target.value)}>
              {locations.map((location) => <option key={location.id} value={location.code}>{location.code} · {location.zone}</option>)}
            </select>
          </label>
          <label>Количество<input type="number" min={1} value={qty} onChange={(event) => setQty(Number(event.target.value))} /></label>
          <button className="primary" type="submit">Провести приёмку</button>
        </form>
      </div>
      <div className="note">{message}</div>
    </>
  );
}

function Orders({ token, staff }: { token: string; staff: boolean }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [sku, setSku] = useState("SKU-100");
  const [qty, setQty] = useState(2);
  const [message, setMessage] = useState("");

  async function load() {
    const data = await gql<{ orders: Order[] }>(
      "query { orders { id number status lines { sku qty } pickLines { sku locationCode qty } events { status createdAt } } }",
      undefined,
      token,
    );
    setOrders(data.orders);
  }

  useEffect(() => { void load().catch((reason) => setMessage(reason instanceof Error ? reason.message : "Заказы не загрузились")); }, [token]);

  async function act(mutation: string, orderId?: string) {
    setMessage("");
    try {
      if (mutation === "create") {
        await gql(
          "mutation($lines: [OrderLineInput!]!) { createOrder(lines: $lines) { id } }",
          { lines: [{ sku, qty }] },
          token,
        );
      } else {
        await gql(`mutation($orderId: ID!) { ${mutation}(orderId: $orderId) { id } }`, { orderId }, token);
      }
      await load();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : "Операция отклонена");
    }
  }

  return (
    <>
      <h1>Заказы и отгрузка</h1>
      {staff && (
        <form className="panel row" onSubmit={(event) => { event.preventDefault(); void act("create"); }}>
          <label>Артикул<input value={sku} onChange={(event) => setSku(event.target.value)} /></label>
          <label>Количество<input type="number" min={1} value={qty} onChange={(event) => setQty(Number(event.target.value))} /></label>
          <button className="primary" type="submit">Создать и зарезервировать</button>
        </form>
      )}
      <div className="error">{message}</div>
      <div className="orders">
        {orders.map((order) => (
          <article className="panel order" key={order.id}>
            <div className="row">
              <h3>{order.number}</h3>
              <span className={statusClass(order.status)}>{STATUS[order.status] ?? order.status}</span>
            </div>
            <p className="muted">Строки: {order.lines.map((line) => `${line.sku} × ${line.qty}`).join(", ") || "—"}</p>
            <p className="muted">Сборка: {order.pickLines.map((line) => `${line.locationCode} · ${line.sku} × ${line.qty}`).join("; ") || "—"}</p>
            <div className="row">
              {order.status === "RESERVED" && <button className="primary" onClick={() => void act("confirmPick", order.id)}>Подтвердить сборку</button>}
              {staff && ["PICKED", "HANDED_TO_CARRIER", "IN_TRANSIT"].includes(order.status) && (
                <button className="primary" onClick={() => void act("advanceShipment", order.id)}>Следующий статус доставки</button>
              )}
              {staff && order.status === "RESERVED" && <button className="danger" onClick={() => void act("cancelOrder", order.id)}>Отменить</button>}
            </div>
          </article>
        ))}
        {orders.length === 0 && <p className="note">Заказов пока нет.</p>}
      </div>
    </>
  );
}
