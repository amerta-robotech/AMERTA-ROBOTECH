import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IS_VERCEL = Boolean(process.env.VERCEL);
const SEED_DATA_DIR = path.join(__dirname, 'data');
const DATA_DIR = IS_VERCEL ? path.join(os.tmpdir(), 'amerta-data') : SEED_DATA_DIR;

const FILES = {
  products: path.join(DATA_DIR, 'products.json'),
  orders: path.join(DATA_DIR, 'orders.json'),
  finance: path.join(DATA_DIR, 'finance.json'),
  customers: path.join(DATA_DIR, 'customers.json'),
  settings: path.join(DATA_DIR, 'settings.json')
};

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const SUPABASE_CONFIGURED = Boolean(SUPABASE_URL && SUPABASE_KEY);

let lastSupabaseError = null;

async function readJsonFile(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    if (IS_VERCEL && filePath.startsWith(DATA_DIR)) {
      try {
        const seedPath = path.join(SEED_DATA_DIR, path.basename(filePath));
        const rawSeed = await fs.readFile(seedPath, 'utf8');
        return JSON.parse(rawSeed);
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

async function writeJsonFile(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf8');
}

async function sbRequest(table, { method = 'GET', query = '', body = undefined, prefer = 'return=representation' } = {}) {
  if (!SUPABASE_CONFIGURED) throw new Error('Supabase belum dikonfigurasi');
  const url = `${SUPABASE_URL}/rest/v1/${table}${query ? `?${query}` : ''}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, {
      method,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: prefer
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* ignore non-json */ }
    if (!res.ok) {
      const msg = parsed?.message || parsed?.hint || text || `HTTP ${res.status}`;
      lastSupabaseError = msg;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    lastSupabaseError = null;
    return parsed;
  } catch (err) {
    lastSupabaseError = err.message || String(err);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// ==================== MAPPERS (SQL snake_case <-> JS camelCase) ====================
function toProductModel(r) {
  const images = Array.isArray(r.images) && r.images.length
    ? r.images
    : (r.image_url ? [r.image_url] : []);
  const model = {
    id: Number(r.id),
    name: r.name,
    category: r.category,
    badge: r.badge || '',
    levelCode: r.level_code,
    price: Number(r.price),
    weightGrams: Number(r.weight_grams || 350),
    stock: Number(r.stock ?? 0),
    image: r.image_url || images[0] || '',
    images,
    shortDesc: r.short_desc || '',
    specs: Array.isArray(r.specs) ? r.specs : [],
    projects: Array.isArray(r.projects) ? r.projects : [],
    accentBg: r.accent_bg || 'bg-blue-50 text-pcb-600 border-blue-200',
    stockLabel: r.stock_label || ((r.stock ?? 0) > 0 ? `Stok: ${r.stock} • Ready` : 'Stok Habis')
  };
  if (r.original_price) model.originalPrice = Number(r.original_price);
  if (r.cost_price !== null && r.cost_price !== undefined) model.costPrice = Number(r.cost_price);
  return model;
}

function toProductRow(p) {
  return {
    id: Number(p.id),
    name: p.name,
    category: p.category || 'Kit Robotika',
    level_code: p.levelCode || `PRD ${p.id}`,
    badge: p.badge || '',
    price: Math.round(Number(p.price || 0)),
    original_price: p.originalPrice ? Math.round(Number(p.originalPrice)) : null,
    cost_price: p.costPrice !== undefined && p.costPrice !== null && p.costPrice !== '' ? Math.round(Number(p.costPrice)) : null,
    weight_grams: Math.max(50, Math.round(Number(p.weightGrams || 350))),
    stock: Math.max(0, Math.floor(Number(p.stock ?? 0))),
    image_url: p.image || (Array.isArray(p.images) ? p.images[0] : '') || '',
    images: Array.isArray(p.images) && p.images.length ? p.images : (p.image ? [p.image] : []),
    short_desc: p.shortDesc || '',
    specs: Array.isArray(p.specs) ? p.specs : [],
    projects: Array.isArray(p.projects) ? p.projects : [],
    accent_bg: p.accentBg || null,
    stock_label: p.stockLabel || null,
    updated_at: new Date().toISOString()
  };
}

function toOrderModel(r) {
  const model = {
    invoice: r.invoice,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    customerAddress: r.customer_address,
    destinationCity: r.destination_city,
    shippingCourier: r.shipping_courier,
    shippingService: r.shipping_service,
    shippingCost: Number(r.shipping_cost || 0),
    paymentMethod: r.payment_method,
    paymentLabel: r.payment_label || r.payment_method,
    paymentCode: r.payment_code || '',
    items: Array.isArray(r.items) ? r.items : [],
    subtotal: Number(r.subtotal || 0),
    total: Number(r.total || 0),
    status: r.status,
    trackingNumber: r.tracking_number || '',
    privacyConsent: r.privacy_consent !== false,
    optInPromo: Boolean(r.opt_in_promo),
    createdAt: r.created_at,
    paidAt: r.paid_at || null,
    updatedAt: r.updated_at || r.created_at
  };
  if (r.midtrans_redirect_url) model.midtransRedirectUrl = r.midtrans_redirect_url;
  if (r.midtrans_token) model.midtransToken = r.midtrans_token;
  return model;
}

function toOrderRow(o) {
  return {
    invoice: o.invoice,
    customer_name: o.customerName,
    customer_phone: o.customerPhone,
    customer_address: o.customerAddress,
    destination_city: o.destinationCity || 'Kota Bengkulu',
    shipping_courier: o.shippingCourier,
    shipping_service: o.shippingService,
    shipping_cost: Number(o.shippingCost || 0),
    payment_method: o.paymentMethod || 'QRIS',
    payment_label: o.paymentLabel || o.paymentMethod || 'QRIS',
    payment_code: o.paymentCode || '',
    items: Array.isArray(o.items) ? o.items : [],
    subtotal: Number(o.subtotal || 0),
    total: Number(o.total || 0),
    status: o.status || 'MENUNGGU_BAYAR',
    tracking_number: o.trackingNumber || '',
    privacy_consent: o.privacyConsent !== false,
    opt_in_promo: Boolean(o.optInPromo),
    midtrans_redirect_url: o.midtransRedirectUrl || null,
    midtrans_token: o.midtransToken || null,
    paid_at: o.paidAt || null,
    created_at: o.createdAt || new Date().toISOString(),
    updated_at: o.updatedAt || new Date().toISOString()
  };
}

function toFinanceModel(r) {
  return {
    id: r.id,
    date: r.date,
    type: r.type,
    category: r.category,
    description: r.description,
    amount: Number(r.amount || 0),
    paymentMethod: r.payment_method || 'Transfer / Kas',
    notes: r.notes || '',
    createdAt: r.created_at
  };
}

function toFinanceRow(e) {
  return {
    id: e.id,
    date: e.date,
    type: e.type,
    category: e.category || 'Operasional',
    description: e.description,
    amount: Number(e.amount || 0),
    payment_method: e.paymentMethod || 'Transfer / Kas',
    notes: e.notes || '',
    created_at: e.createdAt || new Date().toISOString()
  };
}

function toCustomerModel(r) {
  return {
    id: r.id,
    name: r.name,
    phone: r.phone || '',
    email: r.email || '',
    institution: r.institution || '',
    city: r.city || 'Kota Bengkulu',
    segment: r.segment || 'UMUM',
    source: r.source || 'MANUAL',
    optInPromo: Boolean(r.opt_in_promo),
    privacyConsent: r.privacy_consent !== false,
    notes: r.notes || '',
    createdAt: r.created_at,
    updatedAt: r.updated_at || r.created_at
  };
}

function toCustomerRow(c) {
  return {
    id: c.id,
    name: c.name,
    phone: c.phone || '',
    email: c.email || '',
    institution: c.institution || '',
    city: c.city || 'Kota Bengkulu',
    segment: c.segment || 'UMUM',
    source: c.source || 'MANUAL',
    opt_in_promo: Boolean(c.optInPromo),
    privacy_consent: c.privacyConsent !== false,
    notes: c.notes || '',
    created_at: c.createdAt || new Date().toISOString(),
    updated_at: c.updatedAt || new Date().toISOString()
  };
}

// ==================== PUBLIC STORAGE API ====================
export async function getStorageStatus() {
  if (!SUPABASE_CONFIGURED) {
    return {
      mode: IS_VERCEL ? 'vercel-tmp' : 'json-local',
      label: IS_VERCEL ? 'Vercel /tmp (Sementara)' : 'JSON Lokal (data/*.json)',
      persistent: !IS_VERCEL,
      supabaseConfigured: false,
      supabaseReady: false,
      lastError: null
    };
  }
  try {
    await sbRequest('products', { method: 'GET', query: 'select=id&limit=1' });
    return {
      mode: 'supabase',
      label: 'Supabase Cloud PostgreSQL (Permanen)',
      persistent: true,
      supabaseConfigured: true,
      supabaseReady: true,
      lastError: null
    };
  } catch (err) {
    return {
      mode: 'supabase-error',
      label: 'Supabase Perlu Setup Tabel',
      persistent: false,
      supabaseConfigured: true,
      supabaseReady: false,
      lastError: err.message
    };
  }
}

export async function getProducts() {
  if (SUPABASE_CONFIGURED) {
    try {
      const rows = await sbRequest('products', { query: 'select=*&order=id.asc' });
      if (Array.isArray(rows) && rows.length > 0) {
        return rows.map(toProductModel);
      }
      const seed = await readJsonFile(path.join(SEED_DATA_DIR, 'products.json'), []);
      if (seed.length > 0) {
        await sbRequest('products', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=representation',
          body: seed.map(toProductRow)
        });
      }
      return seed;
    } catch {
      // Fallback safely to bundled JSON so storefront stays online
    }
  }
  return readJsonFile(FILES.products, []);
}

export async function saveProduct(product, isNew = false) {
  if (SUPABASE_CONFIGURED) {
    try {
      const row = toProductRow(product);
      if (isNew) {
        const res = await sbRequest('products', { method: 'POST', body: row });
        return toProductModel(res[0]);
      }
      const res = await sbRequest('products', {
        method: 'PATCH',
        query: `id=eq.${Number(product.id)}`,
        body: row
      });
      return res[0] ? toProductModel(res[0]) : product;
    } catch (err) {
      if (!err.status) throw err;
    }
  }
  const list = await readJsonFile(FILES.products, []);
  const idx = list.findIndex(p => Number(p.id) === Number(product.id));
  if (idx >= 0) list[idx] = product;
  else list.push(product);
  await writeJsonFile(FILES.products, list);
  return product;
}

export async function deleteProductById(prodId) {
  if (SUPABASE_CONFIGURED) {
    try {
      const res = await sbRequest('products', {
        method: 'DELETE',
        query: `id=eq.${Number(prodId)}`
      });
      return res[0] ? toProductModel(res[0]) : null;
    } catch {
      // Fallback below
    }
  }
  const list = await readJsonFile(FILES.products, []);
  const idx = list.findIndex(p => Number(p.id) === Number(prodId));
  if (idx === -1) return null;
  const [removed] = list.splice(idx, 1);
  await writeJsonFile(FILES.products, list);
  return removed;
}

export async function decrementProductStocks(orderItems) {
  const products = await getProducts();
  for (const it of orderItems) {
    const prod = products.find(p => p.id === Number(it.productId));
    if (prod) {
      prod.stock = Math.max(0, Number(prod.stock || 0) - Number(it.qty || 1));
      if (SUPABASE_CONFIGURED) {
        await saveProduct(prod, false).catch(() => {});
      }
    }
  }
  if (!SUPABASE_CONFIGURED) {
    await writeJsonFile(FILES.products, products);
  }
  return products;
}

export async function getOrders() {
  if (SUPABASE_CONFIGURED) {
    try {
      const rows = await sbRequest('orders', { query: 'select=*&order=created_at.desc' });
      return Array.isArray(rows) ? rows.map(toOrderModel) : [];
    } catch {
      // Fallback
    }
  }
  return readJsonFile(FILES.orders, []);
}

export async function getOrderByInvoice(invoice) {
  if (SUPABASE_CONFIGURED) {
    try {
      const rows = await sbRequest('orders', {
        query: `select=*&invoice=eq.${encodeURIComponent(invoice)}&limit=1`
      });
      return rows[0] ? toOrderModel(rows[0]) : null;
    } catch {
      // Fallback
    }
  }
  const orders = await readJsonFile(FILES.orders, []);
  return orders.find(o => o.invoice === invoice) || null;
}

export async function createOrder(newOrder) {
  if (SUPABASE_CONFIGURED) {
    try {
      const inserted = await sbRequest('orders', {
        method: 'POST',
        body: toOrderRow(newOrder)
      });
      const orderRow = inserted[0];
      if (orderRow?.id && Array.isArray(newOrder.items) && newOrder.items.length > 0) {
        await sbRequest('order_items', {
          method: 'POST',
          prefer: 'return=minimal',
          body: newOrder.items.map(it => ({
            order_id: orderRow.id,
            product_id: Number(it.productId),
            product_name: it.name,
            unit_price: Number(it.unitPrice),
            qty: Number(it.qty),
            line_total: Number(it.lineTotal)
          }))
        }).catch(() => {});
      }
      return orderRow ? toOrderModel(orderRow) : newOrder;
    } catch {
      // Fallback
    }
  }
  const orders = await readJsonFile(FILES.orders, []);
  orders.unshift(newOrder);
  await writeJsonFile(FILES.orders, orders);
  return newOrder;
}

export async function updateOrderByInvoice(invoice, patch) {
  if (SUPABASE_CONFIGURED) {
    try {
      const sqlPatch = { updated_at: patch.updatedAt || new Date().toISOString() };
      if (patch.status !== undefined) sqlPatch.status = patch.status;
      if (patch.trackingNumber !== undefined) sqlPatch.tracking_number = patch.trackingNumber;
      if (patch.paidAt !== undefined) sqlPatch.paid_at = patch.paidAt;
      const rows = await sbRequest('orders', {
        method: 'PATCH',
        query: `invoice=eq.${encodeURIComponent(invoice)}`,
        body: sqlPatch
      });
      return rows[0] ? toOrderModel(rows[0]) : null;
    } catch {
      // Fallback
    }
  }
  const orders = await readJsonFile(FILES.orders, []);
  const order = orders.find(o => o.invoice === invoice);
  if (!order) return null;
  Object.assign(order, patch);
  await writeJsonFile(FILES.orders, orders);
  return order;
}

export async function getFinanceEntries() {
  if (SUPABASE_CONFIGURED) {
    try {
      const rows = await sbRequest('finance_entries', { query: 'select=*&order=created_at.desc' });
      return Array.isArray(rows) ? rows.map(toFinanceModel) : [];
    } catch {
      // Fallback
    }
  }
  return readJsonFile(FILES.finance, []);
}

export async function createFinanceEntry(entry) {
  if (SUPABASE_CONFIGURED) {
    try {
      const rows = await sbRequest('finance_entries', {
        method: 'POST',
        body: toFinanceRow(entry)
      });
      return rows[0] ? toFinanceModel(rows[0]) : entry;
    } catch {
      // Fallback
    }
  }
  const entries = await readJsonFile(FILES.finance, []);
  entries.unshift(entry);
  await writeJsonFile(FILES.finance, entries);
  return entry;
}

export async function deleteFinanceEntryById(id) {
  if (SUPABASE_CONFIGURED) {
    try {
      const rows = await sbRequest('finance_entries', {
        method: 'DELETE',
        query: `id=eq.${encodeURIComponent(id)}`
      });
      return rows[0] ? toFinanceModel(rows[0]) : null;
    } catch {
      // Fallback
    }
  }
  const entries = await readJsonFile(FILES.finance, []);
  const idx = entries.findIndex(e => e.id === id);
  if (idx === -1) return null;
  const [removed] = entries.splice(idx, 1);
  await writeJsonFile(FILES.finance, entries);
  return removed;
}

export async function getCustomers() {
  if (SUPABASE_CONFIGURED) {
    try {
      const rows = await sbRequest('customers_crm', { query: 'select=*&order=updated_at.desc' });
      return Array.isArray(rows) ? rows.map(toCustomerModel) : [];
    } catch {
      // Fallback
    }
  }
  return readJsonFile(FILES.customers, []);
}

export async function saveCustomer(customer) {
  if (SUPABASE_CONFIGURED) {
    try {
      const rows = await sbRequest('customers_crm', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=representation',
        body: toCustomerRow(customer)
      });
      return rows[0] ? toCustomerModel(rows[0]) : customer;
    } catch {
      // Fallback
    }
  }
  const customers = await readJsonFile(FILES.customers, []);
  const idx = customers.findIndex(c => c.id === customer.id);
  if (idx >= 0) customers[idx] = customer;
  else customers.unshift(customer);
  await writeJsonFile(FILES.customers, customers);
  return customer;
}

export async function deleteCustomerById(id) {
  if (SUPABASE_CONFIGURED) {
    try {
      const rows = await sbRequest('customers_crm', {
        method: 'DELETE',
        query: `id=eq.${encodeURIComponent(id)}`
      });
      return rows[0] ? toCustomerModel(rows[0]) : null;
    } catch {
      // Fallback
    }
  }
  const customers = await readJsonFile(FILES.customers, []);
  const idx = customers.findIndex(c => c.id === id);
  if (idx === -1) return null;
  const [removed] = customers.splice(idx, 1);
  await writeJsonFile(FILES.customers, customers);
  return removed;
}

export async function getSettings() {
  if (SUPABASE_CONFIGURED) {
    try {
      const rows = await sbRequest('app_settings', { query: 'select=*&key=eq.main&limit=1' });
      if (rows[0]?.value && typeof rows[0].value === 'object') {
        return rows[0].value;
      }
    } catch {
      // Fallback
    }
  }
  return readJsonFile(FILES.settings, {});
}

export async function saveSettings(settings) {
  if (SUPABASE_CONFIGURED) {
    try {
      await sbRequest('app_settings', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=representation',
        body: { key: 'main', value: settings, updated_at: new Date().toISOString() }
      });
      return settings;
    } catch {
      // Fallback
    }
  }
  await writeJsonFile(FILES.settings, settings);
  return settings;
}

export async function migrateSeedToSupabase() {
  if (!SUPABASE_CONFIGURED) {
    throw new Error('SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY belum diisi di Environment Variables.');
  }
  const [products, orders, finance, customers, settings] = await Promise.all([
    readJsonFile(FILES.products, []),
    readJsonFile(FILES.orders, []),
    readJsonFile(FILES.finance, []),
    readJsonFile(FILES.customers, []),
    readJsonFile(FILES.settings, {})
  ]);

  const counts = { products: 0, orders: 0, finance: 0, customers: 0 };

  if (products.length > 0) {
    await sbRequest('products', {
      method: 'POST',
      query: 'on_conflict=id',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: products.map(toProductRow)
    });
    counts.products = products.length;
  }
  if (orders.length > 0) {
    await sbRequest('orders', {
      method: 'POST',
      query: 'on_conflict=invoice',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: orders.map(toOrderRow)
    });
    counts.orders = orders.length;
  }
  if (finance.length > 0) {
    await sbRequest('finance_entries', {
      method: 'POST',
      query: 'on_conflict=id',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: finance.map(toFinanceRow)
    });
    counts.finance = finance.length;
  }
  if (customers.length > 0) {
    await sbRequest('customers_crm', {
      method: 'POST',
      query: 'on_conflict=id',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: customers.map(toCustomerRow)
    });
    counts.customers = customers.length;
  }
  if (settings && Object.keys(settings).length > 0) {
    await saveSettings(settings);
  }
  return counts;
}

export function getLastStorageError() {
  return lastSupabaseError;
}
