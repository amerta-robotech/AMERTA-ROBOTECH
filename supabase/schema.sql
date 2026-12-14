-- Skema PostgreSQL Supabase Lengkap untuk AMERTA ROBOTECH Store & CRM
-- Jalankan di Supabase Dashboard -> SQL Editor -> Run

create extension if not exists pgcrypto;

-- 1. Tabel Produk & Stok
create table if not exists public.products (
  id integer primary key,
  name text not null,
  category text not null default 'Kit Robotika',
  level_code text not null default 'PRD',
  badge text,
  price integer not null,
  original_price integer,
  cost_price integer,
  weight_grams integer not null default 350,
  stock integer not null default 0,
  image_url text,
  images jsonb not null default '[]'::jsonb,
  short_desc text,
  specs jsonb not null default '[]'::jsonb,
  projects jsonb not null default '[]'::jsonb,
  accent_bg text,
  stock_label text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.products add column if not exists cost_price integer;
alter table public.products add column if not exists images jsonb not null default '[]'::jsonb;
alter table public.products add column if not exists accent_bg text;
alter table public.products add column if not exists stock_label text;
alter table public.products add column if not exists updated_at timestamptz not null default now();

-- 2. Tabel Pesanan
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  invoice text unique not null,
  customer_name text not null,
  customer_phone text not null,
  customer_address text not null,
  destination_city text not null default 'Kota Bengkulu',
  shipping_courier text not null,
  shipping_service text not null,
  shipping_cost integer not null default 0,
  payment_method text not null default 'QRIS',
  payment_label text,
  payment_code text,
  items jsonb not null default '[]'::jsonb,
  subtotal integer not null default 0,
  total integer not null default 0,
  status text not null default 'MENUNGGU_BAYAR'
    check (status in ('MENUNGGU_BAYAR', 'DIKEMAS', 'DIKIRIM', 'SELESAI', 'DIBATALKAN')),
  tracking_number text default '',
  privacy_consent boolean not null default true,
  opt_in_promo boolean not null default false,
  midtrans_redirect_url text,
  midtrans_token text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.orders add column if not exists payment_label text;
alter table public.orders add column if not exists items jsonb not null default '[]'::jsonb;
alter table public.orders add column if not exists privacy_consent boolean not null default true;
alter table public.orders add column if not exists opt_in_promo boolean not null default false;
alter table public.orders add column if not exists midtrans_redirect_url text;
alter table public.orders add column if not exists midtrans_token text;

create table if not exists public.order_items (
  id bigserial primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id integer not null,
  product_name text not null,
  unit_price integer not null,
  qty integer not null check (qty > 0),
  line_total integer not null
);

-- 3. Tabel Catatan Keuangan Manual (Pemasukan Offline & Pengeluaran)
create table if not exists public.finance_entries (
  id text primary key,
  date text not null,
  type text not null check (type in ('INCOME', 'EXPENSE')),
  category text not null default 'Operasional',
  description text not null,
  amount integer not null check (amount >= 0),
  payment_method text default 'Transfer / Kas',
  notes text default '',
  created_at timestamptz not null default now()
);

-- 4. Tabel Direktori Pelanggan & Prospek (CRM)
create table if not exists public.customers_crm (
  id text primary key,
  name text not null,
  phone text default '',
  email text default '',
  institution text default '',
  city text default 'Kota Bengkulu',
  segment text not null default 'UMUM' check (segment in ('SEKOLAH', 'MAHASISWA', 'UMUM')),
  source text not null default 'MANUAL',
  opt_in_promo boolean not null default false,
  privacy_consent boolean not null default true,
  notes text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. Tabel Pengaturan Aplikasi (Google Sheets Webhook URL, dll.)
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Indeks Pencarian
create index if not exists idx_orders_invoice on public.orders(invoice);
create index if not exists idx_orders_status on public.orders(status);
create index if not exists idx_orders_created_at on public.orders(created_at desc);
create index if not exists idx_finance_date on public.finance_entries(date desc);
create index if not exists idx_crm_phone on public.customers_crm(phone);
create index if not exists idx_crm_segment on public.customers_crm(segment);

-- Keamanan Row Level Security (RLS): hanya backend server (service_role) yang boleh akses
alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.finance_entries enable row level security;
alter table public.customers_crm enable row level security;
alter table public.app_settings enable row level security;
