CREATE SEQUENCE order_number_seq;

CREATE TABLE orders (
  id UUID PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN (
    'RESERVED', 'PICKED', 'HANDED_TO_CARRIER', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX orders_status_idx ON orders (status);

CREATE TABLE order_lines (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders (id),
  sku TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0)
);

CREATE TABLE pick_lines (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders (id),
  sku TEXT NOT NULL,
  location_code TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0)
);

CREATE TABLE shipment_events (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders (id),
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
