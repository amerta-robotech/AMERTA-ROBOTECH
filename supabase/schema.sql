-- Skema PostgreSQL Supabase untuk AMERTA ROBOTECH Online Store (Fase 2 Produksi)
-- Jalankan di Supabase Dashboard -> SQL Editor

create table if not exists public.products (
  id integer primary key,
  name text not null,
  category text not null,
  level_code text not null,
  badge text,
  price integer not null,
  original_price integer,
  weight_grams integer not null default 450,
  stock integer not null default 10,
  image_url text,
  short_desc text,
  specs jsonb default '[]'::jsonb,
  projects jsonb default '[]'::jsonb,
  created_at timestamptz default now()
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  invoice text unique not null,
  customer_name text not null,
  customer_phone text not null,
  customer_address text not null,
  destination_city text not null,
  shipping_courier text not null,
  shipping_service text not null,
  shipping_cost integer not null default 0,
  payment_method text not null,
  payment_code text,
  subtotal integer not null,
  total integer not null,
  status text not null default 'MENUNGGU_BAYAR'
    check (status in ('MENUNGGU_BAYAR', 'DIKEMAS', 'DIKIRIM', 'SELESAI', 'DIBATALKAN')),
  tracking_number text,
  paid_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.order_items (
  id bigserial primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id integer not null,
  product_name text not null,
  unit_price integer not null,
  qty integer not null check (qty > 0),
  line_total integer not null
);

create index if not exists idx_orders_invoice on public.orders(invoice);
create index if not exists idx_orders_status on public.orders(status);
