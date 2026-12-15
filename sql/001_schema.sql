-- Locations, stock and the order -> allocation -> shipment -> tracking -> return chain.
create table locations (
  id text primary key,                         -- e.g. 'lon-wh', 'man-wh', 'nl-3pl'
  name text not null,
  kind text not null check (kind in ('own', '3pl')),
  country text not null,
  lat double precision not null,
  lon double precision not null,
  odoo_location_id integer
);

create table skus (
  sku text primary key,
  title text not null,
  weight_g integer not null check (weight_g > 0),
  odoo_product_id integer
);

-- The oversell guard: reserved can never exceed on_hand, enforced by the database, not by code paths.
create table stock_levels (
  location_id text not null references locations,
  sku text not null references skus,
  on_hand integer not null check (on_hand >= 0),
  reserved integer not null default 0 check (reserved >= 0),
  updated_at timestamptz not null default now(),
  primary key (location_id, sku),
  check (reserved <= on_hand)
);

-- Every inbound webhook once (Shopify, carriers): replays and retries are no-ops.
create table inbox (
  source text not null,
  event_id text not null,
  topic text not null,
  received_at timestamptz not null default now(),
  primary key (source, event_id)
);

create table orders (
  id bigserial primary key,
  shopify_order_id text not null unique,
  order_number text not null,
  email text not null,
  ship_name text not null,
  ship_country text not null,
  ship_postcode text not null,
  ship_lat double precision,
  ship_lon double precision,
  service_level text not null check (service_level in ('standard', 'express')),
  status text not null default 'new' check (status in ('new', 'allocated', 'partially_allocated', 'backordered', 'shipped', 'delivered', 'cancelled')),
  created_at timestamptz not null default now()
);

create table order_lines (
  order_id bigint not null references orders on delete cascade,
  line_no integer not null,
  sku text not null references skus,
  qty integer not null check (qty > 0),
  unit_price numeric(10,2) not null,
  primary key (order_id, line_no)
);

create table allocations (
  id bigserial primary key,
  order_id bigint not null references orders on delete cascade,
  location_id text not null references locations,
  sku text not null references skus,
  qty integer not null check (qty > 0),
  shipment_id bigint,
  released boolean not null default false
);

create table shipments (
  id bigserial primary key,
  order_id bigint not null references orders on delete cascade,
  location_id text not null references locations,
  status text not null default 'pending' check (status in ('pending', 'rated', 'labelled', 'sent_to_3pl', 'in_transit', 'out_for_delivery', 'delivered', 'exception')),
  carrier text, service text, rate_amount numeric(10,2), currency text, est_days integer,
  provider text, provider_shipment_id text, label_url text, tracking_code text unique,
  rates jsonb,                                  -- every quote considered, for audit
  weight_g integer not null,
  created_at timestamptz not null default now(),
  unique (order_id, location_id)
);

create table tracking_events (
  id bigserial primary key,
  shipment_id bigint not null references shipments on delete cascade,
  status text not null,
  detail text,
  occurred_at timestamptz not null,
  notified boolean not null default false,
  unique (shipment_id, status)                  -- one email per status per parcel
);

create table returns (
  id bigserial primary key,
  rma text not null unique,
  order_id bigint not null references orders,
  status text not null default 'requested' check (status in ('requested', 'label_sent', 'received', 'refunded', 'rejected')),
  reason text not null,
  label_url text, tracking_code text,
  location_id text references locations,
  created_at timestamptz not null default now()
);

create table return_lines (
  return_id bigint not null references returns on delete cascade,
  sku text not null references skus,
  qty integer not null check (qty > 0),
  primary key (return_id, sku)
);

-- Outbox: side effects (emails, 3PL orders, Odoo sync, Shopify fulfilments) committed with the state change, sent by workers.
create table outbox (
  id bigserial primary key,
  kind text not null,
  dedupe_key text not null unique,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'done', 'dead')),
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index outbox_pending on outbox (id) where status = 'pending';

create table stock_moves (
  id bigserial primary key,
  location_id text not null, sku text not null,
  delta_on_hand integer not null default 0, delta_reserved integer not null default 0,
  reason text not null, ref text,
  created_at timestamptz not null default now()
);
