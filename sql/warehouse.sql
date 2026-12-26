CREATE TABLE products (
  id UUID PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'шт',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE warehouses (
  id UUID PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE locations (
  id UUID PRIMARY KEY,
  warehouse_id UUID NOT NULL REFERENCES warehouses (id),
  code TEXT NOT NULL,
  zone TEXT NOT NULL,
  UNIQUE (warehouse_id, code)
);

CREATE TABLE stock_balances (
  product_id UUID NOT NULL REFERENCES products (id),
  location_id UUID NOT NULL REFERENCES locations (id),
  on_hand INTEGER NOT NULL CHECK (on_hand >= 0),
  reserved INTEGER NOT NULL CHECK (reserved >= 0),
  PRIMARY KEY (product_id, location_id),
  CHECK (reserved <= on_hand)
);

CREATE TABLE movements (
  id UUID PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('RECEIPT', 'RESERVE', 'RELEASE', 'PICK')),
  product_id UUID NOT NULL REFERENCES products (id),
  location_id UUID NOT NULL REFERENCES locations (id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  ref_type TEXT,
  ref_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX movements_created_idx ON movements (created_at DESC);

CREATE TABLE receipts (
  id UUID PRIMARY KEY,
  warehouse_id UUID NOT NULL REFERENCES warehouses (id),
  supplier TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE receipt_lines (
  id UUID PRIMARY KEY,
  receipt_id UUID NOT NULL REFERENCES receipts (id),
  product_id UUID NOT NULL REFERENCES products (id),
  location_id UUID NOT NULL REFERENCES locations (id),
  qty INTEGER NOT NULL CHECK (qty > 0)
);

CREATE TABLE reservations (
  id UUID PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'COMMITTED', 'RELEASED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE reservation_lines (
  id UUID PRIMARY KEY,
  reservation_id UUID NOT NULL REFERENCES reservations (id),
  product_id UUID NOT NULL REFERENCES products (id),
  location_id UUID NOT NULL REFERENCES locations (id),
  qty INTEGER NOT NULL CHECK (qty > 0)
);
