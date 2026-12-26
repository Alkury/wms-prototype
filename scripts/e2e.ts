export {};

const url = process.env.GRAPHQL_URL ?? "http://127.0.0.1:4000/graphql";

type Gql<T> = { data?: T; errors?: Array<{ message: string }> };

async function gql<T>(query: string, variables?: Record<string, unknown>, token?: string): Promise<Gql<T>> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  });
  return response.json() as Promise<Gql<T>>;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const sku = `SKU-E2E-${Date.now()}`;

const managerLogin = await gql<{ login: { token: string } }>(
  "mutation($email: String!, $password: String!) { login(email: $email, password: $password) { token } }",
  { email: "manager@wms.local", password: "Manager12345" },
);
const token = managerLogin.data?.login.token;
assert(token, managerLogin.errors?.[0]?.message ?? "login failed");

const anon = await gql("{ products { sku } }");
assert(anon.errors?.length, "anonymous query should fail");

const product = await gql(
  "mutation($sku: String!, $name: String!) { createProduct(sku: $sku, name: $name) { sku } }",
  { sku, name: "Проверочный товар" },
  token,
);
assert(product.data, product.errors?.[0]?.message ?? "product failed");

const receipt = await gql(
  "mutation($supplier: String!, $lines: [ReceiptLineInput!]!) { postReceipt(supplier: $supplier, lines: $lines) { id } }",
  { supplier: "Стенд", lines: [{ sku, locationCode: "A-01", qty: 5 }] },
  token,
);
assert(receipt.data, receipt.errors?.[0]?.message ?? "receipt failed");

const order = await gql<{ createOrder: { id: string; status: string; number: string } }>(
  "mutation($lines: [OrderLineInput!]!) { createOrder(lines: $lines) { id status number } }",
  { lines: [{ sku, qty: 2 }] },
  token,
);
assert(order.data?.createOrder.status === "RESERVED", order.errors?.[0]?.message ?? "order was not reserved");

const stockReserved = await gql<{ stock: Array<{ available: number; reserved: number; onHand: number }> }>(
  "query($sku: String!) { stock { sku available reserved onHand } }",
  undefined,
  token,
);
void stockReserved;

const listed = await gql<{ stock: Array<{ sku: string; available: number; reserved: number; onHand: number }> }>(
  "{ stock { sku available reserved onHand } }",
  undefined,
  token,
);
const row = listed.data?.stock.find((item) => item.sku === sku);
assert(row?.onHand === 5 && row.reserved === 2 && row.available === 3, `unexpected stock ${JSON.stringify(row)}`);

const [first, second] = await Promise.all([
  gql<{ createOrder: { id: string } }>("mutation($lines: [OrderLineInput!]!) { createOrder(lines: $lines) { id } }", { lines: [{ sku, qty: 3 }] }, token),
  gql<{ createOrder: { id: string } }>("mutation($lines: [OrderLineInput!]!) { createOrder(lines: $lines) { id } }", { lines: [{ sku, qty: 3 }] }, token),
]);
const successes = [first, second].filter((item) => item.data?.createOrder?.id);
const failures = [first, second].filter((item) => item.errors?.length);
assert(successes.length === 1 && failures.length === 1, `race expected 1/1, got ${successes.length}/${failures.length}`);
const cancelled = await gql(
  "mutation($orderId: ID!) { cancelOrder(orderId: $orderId) { status } }",
  { orderId: successes[0].data?.createOrder.id },
  token,
);
assert(cancelled.data, cancelled.errors?.[0]?.message ?? "cancel failed");

const picked = await gql<{ confirmPick: { status: string } }>(
  "mutation($orderId: ID!) { confirmPick(orderId: $orderId) { status } }",
  { orderId: order.data.createOrder.id },
  token,
);
assert(picked.data?.confirmPick.status === "PICKED", picked.errors?.[0]?.message ?? "pick failed");

let current = "PICKED";
for (const expected of ["HANDED_TO_CARRIER", "IN_TRANSIT", "DELIVERED"]) {
  const step = await gql<{ advanceShipment: { status: string } }>(
    "mutation($orderId: ID!) { advanceShipment(orderId: $orderId) { status } }",
    { orderId: order.data.createOrder.id },
    token,
  );
  assert(step.data?.advanceShipment.status === expected, step.errors?.[0]?.message ?? `status ${current} did not advance`);
  current = expected;
}

const pickerLogin = await gql<{ login: { token: string } }>(
  "mutation($email: String!, $password: String!) { login(email: $email, password: $password) { token } }",
  { email: "picker@wms.local", password: "Picker12345" },
);
const picker = pickerLogin.data?.login.token;
assert(picker, "picker login failed");
const denied = await gql(
  "mutation($sku: String!, $name: String!) { createProduct(sku: $sku, name: $name) { id } }",
  { sku: `${sku}-X`, name: "Чужой товар" },
  picker,
);
assert(denied.errors?.some((item) => item.message.includes("прав")), "picker should be denied");

const after = await gql<{ stock: Array<{ sku: string; onHand: number; reserved: number }> }>("{ stock { sku onHand reserved } }", undefined, token);
const left = after.data?.stock.find((item) => item.sku === sku);
assert(left?.onHand === 3 && left.reserved === 0, `stock after pick ${JSON.stringify(left)}`);

console.log(JSON.stringify({
  sku,
  order: order.data.createOrder.number,
  finalStatus: current,
  race: "one of two parallel reserves rejected",
  anonymous: "rejected",
  pickerCreateProduct: "rejected",
  stockAfter: left,
}, null, 2));
