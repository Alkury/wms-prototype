export {};

const url = process.env.GRAPHQL_URL ?? "http://127.0.0.1:4000/graphql";

const login = await fetch(url, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    query: "mutation { login(email: \"manager@wms.local\", password: \"Manager12345\") { token } }",
  }),
});
const token = ((await login.json()) as { data?: { login?: { token?: string } } }).data?.login?.token;
if (!token) throw new Error("login failed");

async function once(): Promise<number> {
  const started = performance.now();
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ query: "{ stock { sku available } }" }),
  });
  if (!response.ok) throw new Error(String(response.status));
  const payload = await response.json() as { errors?: unknown[] };
  if (payload.errors?.length) throw new Error("graphql error");
  return performance.now() - started;
}

const samples = await Promise.all(Array.from({ length: 20 }, () => once()));
samples.sort((a, b) => a - b);
const p95 = samples[Math.min(samples.length - 1, Math.ceil(samples.length * 0.95) - 1)];
console.log(JSON.stringify({
  operation: "stock query",
  parallel: 20,
  minMs: Number(samples[0].toFixed(1)),
  p95Ms: Number(p95.toFixed(1)),
  maxMs: Number(samples[samples.length - 1].toFixed(1)),
}, null, 2));
