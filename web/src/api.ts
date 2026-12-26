export type User = { id: string; email: string; fullName: string; role: string };
export type StockRow = {
  sku: string;
  productName: string;
  locationCode: string;
  zone: string;
  onHand: number;
  reserved: number;
  available: number;
};
export type Movement = { id: string; type: string; sku: string; locationCode: string; qty: number; createdAt: string };
export type Location = { id: string; code: string; zone: string; warehouseCode: string };
export type Product = { id: string; sku: string; name: string; unit: string };
export type Order = {
  id: string;
  number: string;
  status: string;
  lines: Array<{ sku: string; qty: number }>;
  pickLines: Array<{ sku: string; locationCode: string; qty: number }>;
  events: Array<{ status: string; createdAt: string }>;
};

export async function gql<T>(query: string, variables?: Record<string, unknown>, token?: string | null): Promise<T> {
  const response = await fetch("/graphql", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  });
  const payload = await response.json() as { data?: T; errors?: Array<{ message: string }> };
  if (payload.errors?.length) throw new Error(payload.errors[0].message);
  if (!payload.data) throw new Error("Пустой ответ сервера");
  return payload.data;
}
