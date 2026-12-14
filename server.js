import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as storage from './storage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IS_VERCEL = Boolean(process.env.VERCEL);
const PUBLIC_DIR = path.join(__dirname, 'public');

const PORT = Number(process.env.PORT || 3000);
const ROLE_PINS = {
  OWNER: process.env.ADMIN_PIN || 'amerta2026',
  FINANCE: process.env.ADMIN_PIN_FINANCE || 'cfo2026',
  OPS: process.env.ADMIN_PIN_OPS || 'ops2026',
  MARKETING: process.env.ADMIN_PIN_MARKETING || 'mkt2026'
};
const ROLE_META = {
  OWNER: {
    label: 'Owner (Akses Penuh)',
    tabs: ['orders', 'products', 'finance', 'crm'],
    perms: ['orders:read', 'orders:write', 'products:read', 'products:write', 'products:delete', 'finance:read', 'finance:write', 'crm:read', 'crm:write', 'settings:write']
  },
  FINANCE: {
    label: 'CFO / Keuangan',
    tabs: ['finance', 'orders'],
    perms: ['orders:read', 'finance:read', 'finance:write']
  },
  OPS: {
    label: 'Operasional & Gudang',
    tabs: ['orders', 'products'],
    perms: ['orders:read', 'orders:write', 'products:read', 'products:write']
  },
  MARKETING: {
    label: 'Marketing & CRM',
    tabs: ['crm', 'orders', 'products'],
    perms: ['crm:read', 'crm:write', 'orders:read', 'products:read']
  }
};
const MIDTRANS_SERVER_KEY = process.env.MIDTRANS_SERVER_KEY || '';
const MIDTRANS_IS_PROD = process.env.MIDTRANS_IS_PRODUCTION === 'true';
const ENV_SHEETS_WEBHOOK_URL = process.env.SHEETS_WEBHOOK_URL || '';

// Tarif ongkir realistis dari Kota Bengkulu (per kg) untuk mode lokal/sandbox
const CITY_ZONES = {
  'Kota Bengkulu': { zone: 'LOCAL', base: 0, etd: 'Hari ini / 1 hari' },
  'Kabupaten Bengkulu Tengah / Utara / Selatan': { zone: 'PROV', base: 14000, etd: '1–2 hari' },
  'Palembang': { zone: 'SUMATRA', base: 18000, etd: '2–3 hari' },
  'Padang': { zone: 'SUMATRA', base: 19000, etd: '2–3 hari' },
  'Bandar Lampung': { zone: 'SUMATRA', base: 20000, etd: '2–3 hari' },
  'Jambi': { zone: 'SUMATRA', base: 19000, etd: '2–3 hari' },
  'Pekanbaru': { zone: 'SUMATRA', base: 23000, etd: '3–4 hari' },
  'Medan': { zone: 'SUMATRA', base: 26000, etd: '3–4 hari' },
  'Jakarta': { zone: 'JAVA', base: 24000, etd: '2–4 hari' },
  'Bandung': { zone: 'JAVA', base: 26000, etd: '3–4 hari' },
  'Yogyakarta': { zone: 'JAVA', base: 28000, etd: '3–5 hari' },
  'Semarang': { zone: 'JAVA', base: 28000, etd: '3–5 hari' },
  'Surabaya': { zone: 'JAVA', base: 30000, etd: '3–5 hari' },
  'Denpasar / Bali': { zone: 'EAST', base: 34000, etd: '4–6 hari' },
  'Makassar': { zone: 'EAST', base: 38000, etd: '4–6 hari' },
  'Balikpapan / Samarinda': { zone: 'EAST', base: 37000, etd: '4–6 hari' }
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

async function parseBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new Error('Payload terlalu besar');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function resolveAdminRole(req, url) {
  const pin = String(req.headers['x-admin-pin'] || url?.searchParams.get('pin') || '').trim();
  if (!pin) return null;
  for (const [role, expectedPin] of Object.entries(ROLE_PINS)) {
    if (expectedPin && pin === expectedPin) {
      return { role, ...ROLE_META[role] };
    }
  }
  return null;
}

function requirePermission(req, res, url, perm) {
  const auth = resolveAdminRole(req, url);
  if (!auth) {
    sendJson(res, 401, { error: 'PIN Admin salah atau belum diisi.' });
    return null;
  }
  if (perm && !auth.perms.includes(perm)) {
    sendJson(res, 403, { error: `Akses ditolak: Role ${auth.label} tidak memiliki izin untuk aksi ini.` });
    return null;
  }
  return auth;
}

function normalizePhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('8')) return '62' + digits;
  return digits;
}

function inferSegment(text) {
  const s = String(text || '');
  if (/\b(smp|sma|smk|sd|mts|ma|sekolah|guru|pembina|ekskul|yayasan|dinas)\b/i.test(s)) return 'SEKOLAH';
  if (/\b(unib|universitas|kampus|mahasiswa|prodi|fakultas|teknik|dosen|himatro)\b/i.test(s)) return 'MAHASISWA';
  return 'UMUM';
}

async function upsertCustomerRecord(payload) {
  const customers = await storage.getCustomers();
  const normPhone = normalizePhone(payload.phone);
  const cleanName = String(payload.name || '').trim();
  if (!cleanName && !normPhone) return null;

  const now = new Date().toISOString();
  let existing = normPhone
    ? customers.find(c => normalizePhone(c.phone) === normPhone)
    : customers.find(c => c.name.toLowerCase() === cleanName.toLowerCase());

  const detectedSeg = payload.segment || inferSegment(`${cleanName} ${payload.institution || ''} ${payload.notes || ''}`);

  if (existing) {
    if (cleanName) existing.name = cleanName;
    if (payload.phone) existing.phone = String(payload.phone).trim();
    if (payload.email) existing.email = String(payload.email).trim();
    if (payload.institution) existing.institution = String(payload.institution).trim();
    if (payload.city) existing.city = String(payload.city).trim();
    if (payload.segment) existing.segment = payload.segment;
    if (typeof payload.optInPromo === 'boolean') existing.optInPromo = payload.optInPromo;
    if (typeof payload.privacyConsent === 'boolean') existing.privacyConsent = payload.privacyConsent;
    if (payload.notes) {
      const note = String(payload.notes).trim();
      if (note && !(existing.notes || '').includes(note)) {
        existing.notes = existing.notes ? `${existing.notes} | ${note}` : note;
      }
    }
    existing.updatedAt = now;
    return storage.saveCustomer(existing);
  }

  const record = {
    id: `CRM-${Date.now().toString(36).toUpperCase()}`,
    name: cleanName || 'Tanpa Nama',
    phone: String(payload.phone || '').trim(),
    email: String(payload.email || '').trim(),
    institution: String(payload.institution || '').trim(),
    city: String(payload.city || 'Kota Bengkulu').trim(),
    segment: ['SEKOLAH', 'MAHASISWA', 'UMUM'].includes(detectedSeg) ? detectedSeg : 'UMUM',
    source: String(payload.source || 'MANUAL').toUpperCase(),
    optInPromo: Boolean(payload.optInPromo),
    privacyConsent: payload.privacyConsent !== false,
    notes: String(payload.notes || '').trim(),
    createdAt: now,
    updatedAt: now
  };
  return storage.saveCustomer(record);
}

function buildCrmDirectory(customers, orders) {
  const byKey = new Map();
  for (const c of customers) {
    const key = normalizePhone(c.phone) || `name:${(c.name || '').toLowerCase()}`;
    byKey.set(key, {
      ...c,
      waPhone: normalizePhone(c.phone),
      orderCount: 0,
      paidOrderCount: 0,
      totalSpent: 0,
      lastOrderAt: null,
      lastInvoice: ''
    });
  }

  const paidStatuses = ['DIKEMAS', 'DIKIRIM', 'SELESAI'];
  for (const o of orders) {
    const waPhone = normalizePhone(o.customerPhone);
    const key = waPhone || `name:${(o.customerName || '').toLowerCase()}`;
    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        id: `ORD-${waPhone || o.invoice}`,
        name: o.customerName || 'Pembeli',
        phone: o.customerPhone || '',
        waPhone,
        email: '',
        institution: '',
        city: o.destinationCity || 'Kota Bengkulu',
        segment: inferSegment(`${o.customerName} ${o.customerAddress}`),
        source: 'CHECKOUT',
        optInPromo: Boolean(o.optInPromo),
        privacyConsent: o.privacyConsent !== false,
        notes: o.customerAddress || '',
        createdAt: o.createdAt,
        updatedAt: o.updatedAt || o.createdAt,
        orderCount: 0,
        paidOrderCount: 0,
        totalSpent: 0,
        lastOrderAt: null,
        lastInvoice: '',
        fromOrderOnly: true
      };
      byKey.set(key, entry);
    }
    entry.orderCount += 1;
    if (paidStatuses.includes(o.status)) {
      entry.paidOrderCount += 1;
      entry.totalSpent += Number(o.total || 0);
    }
    if (!entry.lastOrderAt || String(o.createdAt) > String(entry.lastOrderAt)) {
      entry.lastOrderAt = o.createdAt;
      entry.lastInvoice = o.invoice;
    }
  }

  const list = Array.from(byKey.values()).sort((a, b) =>
    String(b.lastOrderAt || b.updatedAt || '').localeCompare(String(a.lastOrderAt || a.updatedAt || ''))
  );

  const summary = {
    totalContacts: list.length,
    buyersCount: list.filter(c => c.orderCount > 0).length,
    leadsCount: list.filter(c => c.orderCount === 0).length,
    schoolCount: list.filter(c => c.segment === 'SEKOLAH').length,
    studentCount: list.filter(c => c.segment === 'MAHASISWA').length,
    optInCount: list.filter(c => c.optInPromo).length
  };
  return { summary, customers: list };
}

async function getSheetsConfig() {
  const saved = await storage.getSettings();
  const webhookUrl = (saved.sheetsWebhookUrl ?? ENV_SHEETS_WEBHOOK_URL ?? '').trim();
  const autoSync = saved.sheetsAutoSync !== false;
  return {
    webhookUrl,
    autoSync,
    lastSyncedAt: saved.lastSyncedAt || null,
    configured: Boolean(webhookUrl)
  };
}

async function pushToGoogleSheets(payload, { force = false } = {}) {
  const cfg = await getSheetsConfig();
  if (!cfg.webhookUrl) {
    return { synced: false, skipped: true, reason: 'URL Webhook Google Sheets belum diatur' };
  }
  if (!force && !cfg.autoSync) {
    return { synced: false, skipped: true, reason: 'Auto-sync dinonaktifkan' };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const res = await fetch(cfg.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'follow',
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timer);
    const text = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* plain text response */ }
    if (!res.ok) {
      return { synced: false, error: `HTTP ${res.status}: ${text.slice(0, 180)}` };
    }
    const saved = await storage.getSettings();
    saved.lastSyncedAt = new Date().toISOString();
    await storage.saveSettings(saved);
    return { synced: true, response: parsed || text.slice(0, 180), syncedAt: saved.lastSyncedAt };
  } catch (err) {
    return { synced: false, error: err.message || 'Gagal menghubungi Google Sheets' };
  }
}

function buildFinanceSummary(orders, manualEntries) {
  const paidStatuses = ['DIKEMAS', 'DIKIRIM', 'SELESAI'];
  const paidOrders = orders.filter(o => paidStatuses.includes(o.status));
  const pendingOrders = orders.filter(o => o.status === 'MENUNGGU_BAYAR');
  const cancelledOrders = orders.filter(o => o.status === 'DIBATALKAN');

  const paidRevenue = paidOrders.reduce((s, o) => s + Number(o.total || 0), 0);
  const paidSubtotal = paidOrders.reduce((s, o) => s + Number(o.subtotal || 0), 0);
  const totalShipping = paidOrders.reduce((s, o) => s + Number(o.shippingCost || 0), 0);
  const pendingRevenue = pendingOrders.reduce((s, o) => s + Number(o.total || 0), 0);

  const manualIncome = manualEntries
    .filter(e => e.type === 'INCOME')
    .reduce((s, e) => s + Number(e.amount || 0), 0);
  const totalExpense = manualEntries
    .filter(e => e.type === 'EXPENSE')
    .reduce((s, e) => s + Number(e.amount || 0), 0);

  const totalIncome = paidRevenue + manualIncome;
  const netCashflow = totalIncome - totalExpense;

  return {
    paidRevenue,
    paidSubtotal,
    totalShipping,
    pendingRevenue,
    manualIncome,
    totalIncome,
    totalExpense,
    netCashflow,
    paidOrdersCount: paidOrders.length,
    pendingOrdersCount: pendingOrders.length,
    cancelledOrdersCount: cancelledOrders.length
  };
}

function csvEscape(val) {
  const str = String(val == null ? '' : val);
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function toCsv(headers, rows) {
  const lines = [headers.map(csvEscape).join(',')];
  for (const row of rows) {
    lines.push(row.map(csvEscape).join(','));
  }
  // UTF-8 BOM so Microsoft Excel & Google Sheets decode Indonesian characters cleanly
  return '\uFEFF' + lines.join('\r\n');
}

function calculateShippingOptions(destinationCity, totalWeightGrams) {
  const kg = Math.max(1, Math.ceil((totalWeightGrams || 500) / 1000));
  const city = CITY_ZONES[destinationCity] || { zone: 'OTHER', base: 32000, etd: '4–6 hari' };
  const options = [];

  if (city.zone === 'LOCAL') {
    options.push({
      id: 'amerta-cod',
      courier: 'AMERTA',
      service: 'COD / Ambil di Workshop FT UNIB Bengkulu',
      cost: 0,
      etd: 'Hari ini / 1 hari'
    });
    options.push({
      id: 'amerta-kurir',
      courier: 'Kurir Lokal',
      service: 'Antar Kurir Kota Bengkulu (Same Day)',
      cost: 10000,
      etd: 'Hari ini'
    });
  } else {
    options.push(
      {
        id: 'jne-reg',
        courier: 'JNE',
        service: 'JNE REG (Reguler)',
        cost: city.base * kg,
        etd: city.etd
      },
      {
        id: 'jnt-ez',
        courier: 'J&T Express',
        service: 'J&T EZ (Reguler)',
        cost: Math.round((city.base + 2000) * kg),
        etd: city.etd
      },
      {
        id: 'sicepat-reg',
        courier: 'SiCepat',
        service: 'SiCepat REG',
        cost: Math.max(12000, Math.round((city.base - 1500) * kg)),
        etd: city.etd
      },
      {
        id: 'jne-yes',
        courier: 'JNE',
        service: 'JNE YES (Yakin Esok Sampai)',
        cost: Math.round((city.base + 18000) * kg),
        etd: '1–2 hari'
      }
    );
  }
  return { kg, destinationCity, options };
}

function generatePaymentPayload(method, invoice) {
  const numSuffix = invoice.replace(/\D/g, '').slice(-8).padStart(8, '0');
  const map = {
    QRIS: { label: 'QRIS (Semua E-Wallet & M-Banking)', code: `00020101021226580014ID.CO.AMERTA.WWW0215${invoice}5802ID5915AMERTA ROBOTECH6008BENGKULU` },
    VA_BRI: { label: 'BRI Virtual Account', code: `88810${numSuffix}` },
    VA_BNI: { label: 'BNI Virtual Account', code: `82770${numSuffix}` },
    VA_MANDIRI: { label: 'Mandiri Virtual Account', code: `89508${numSuffix}` },
    VA_BCA: { label: 'BCA Virtual Account', code: `39010${numSuffix}` },
    EWALLET: { label: 'GoPay / DANA / ShopeePay', code: `0823-0673-4008 (Ref: ${invoice})` }
  };
  return map[method] || map.QRIS;
}

async function maybeCreateMidtransSnap(order) {
  if (!MIDTRANS_SERVER_KEY) return null;
  const endpoint = MIDTRANS_IS_PROD
    ? 'https://app.midtrans.com/snap/v1/transactions'
    : 'https://app.sandbox.midtrans.com/snap/v1/transactions';
  const auth = Buffer.from(`${MIDTRANS_SERVER_KEY}:`).toString('base64');
  const itemDetails = (order.items || []).map(it => ({
    id: String(it.productId),
    price: Number(it.unitPrice),
    quantity: Number(it.qty),
    name: String(it.name || 'Produk').slice(0, 50)
  }));
  if (Number(order.shippingCost) > 0) {
    itemDetails.push({
      id: 'SHIPPING',
      price: Number(order.shippingCost),
      quantity: 1,
      name: `Ongkir (${String(order.shippingCourier || 'Kurir').slice(0, 35)})`
    });
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      transaction_details: { order_id: order.invoice, gross_amount: order.total },
      item_details: itemDetails,
      customer_details: {
        first_name: order.customerName,
        phone: order.customerPhone,
        shipping_address: {
          first_name: order.customerName,
          phone: order.customerPhone,
          address: order.customerAddress,
          city: order.destinationCity
        }
      }
    })
  });
  if (!res.ok) return null;
  return res.json();
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp'
};

async function handleRequest(req, res) {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method || 'GET';

    // 1. GET /api/products
    if (method === 'GET' && pathname === '/api/products') {
      const products = await storage.getProducts();
      return sendJson(res, 200, {
        mode: MIDTRANS_SERVER_KEY ? 'midtrans' : 'sandbox-local',
        midtransIsProd: MIDTRANS_IS_PROD,
        cities: Object.keys(CITY_ZONES),
        products
      });
    }

    // 2. POST /api/shipping
    if (method === 'POST' && pathname === '/api/shipping') {
      const body = await parseBody(req);
      const products = await storage.getProducts();
      const items = Array.isArray(body.items) ? body.items : [];
      let totalWeightGrams = 0;
      for (const it of items) {
        const p = products.find(x => x.id === Number(it.productId));
        if (p) totalWeightGrams += (p.weightGrams || 450) * Math.max(1, Number(it.qty) || 1);
      }
      const result = calculateShippingOptions(body.destinationCity || 'Kota Bengkulu', totalWeightGrams);
      return sendJson(res, 200, { totalWeightGrams, ...result });
    }

    // 3. GET /api/orders
    if (method === 'GET' && pathname === '/api/orders') {
      const orders = await storage.getOrders();
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      const filtered = q
        ? orders.filter(o =>
            o.invoice.toLowerCase().includes(q) ||
            (o.trackingNumber || '').toLowerCase().includes(q) ||
            o.customerName.toLowerCase().includes(q) ||
            o.customerPhone.includes(q)
          )
        : orders;
      return sendJson(res, 200, { orders: filtered });
    }

    // 4. GET /api/orders/:invoice
    const orderMatch = pathname.match(/^\/api\/orders\/([A-Z0-9-]+)$/);
    if (method === 'GET' && orderMatch) {
      const order = await storage.getOrderByInvoice(orderMatch[1]);
      if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan' });
      return sendJson(res, 200, { order });
    }

    // 5. POST /api/orders (validasi harga & stok di SERVER)
    if (method === 'POST' && pathname === '/api/orders') {
      const body = await parseBody(req);
      const { customerName, customerPhone, customerAddress, destinationCity, shippingId, paymentMethod, items, privacyConsent, optInPromo } = body;

      if (!customerName || !customerPhone || !customerAddress || !Array.isArray(items) || items.length === 0) {
        return sendJson(res, 400, { error: 'Lengkapi nama, nomor WA, alamat, dan minimal 1 produk.' });
      }
      if (privacyConsent === false) {
        return sendJson(res, 400, { error: 'Harap setujui Kebijakan Privasi terlebih dahulu.' });
      }

      const products = await storage.getProducts();
      const orderItems = [];
      let subtotal = 0;
      let totalWeightGrams = 0;

      for (const reqItem of items) {
        const prod = products.find(p => p.id === Number(reqItem.productId));
        const qty = Math.max(1, Math.floor(Number(reqItem.qty) || 1));
        if (!prod) return sendJson(res, 400, { error: `Produk ID ${reqItem.productId} tidak valid.` });
        if (prod.stock < qty) return sendJson(res, 400, { error: `Stok ${prod.name} tidak mencukupi (tersisa ${prod.stock}).` });
        const lineTotal = prod.price * qty;
        subtotal += lineTotal;
        totalWeightGrams += (prod.weightGrams || 450) * qty;
        orderItems.push({
          productId: prod.id,
          name: prod.name,
          unitPrice: prod.price,
          qty,
          lineTotal
        });
      }

      const shipCalc = calculateShippingOptions(destinationCity || 'Kota Bengkulu', totalWeightGrams);
      const chosenShip = shipCalc.options.find(o => o.id === shippingId) || shipCalc.options[0];
      const total = subtotal + chosenShip.cost;

      // Kurangi stok
      const updatedProducts = await storage.decrementProductStocks(orderItems);

      const orders = await storage.getOrders();
      const maxSeq = orders.reduce((m, o) => Math.max(m, Number(String(o.invoice).split('-').pop()) || 1000), 1000);
      const invoice = `AMR-${new Date().getFullYear()}-${maxSeq + 1}`;
      const payInfo = generatePaymentPayload(paymentMethod || 'QRIS', invoice);
      const now = new Date().toISOString();

      const newOrder = {
        invoice,
        customerName: String(customerName).trim(),
        customerPhone: String(customerPhone).trim(),
        customerAddress: String(customerAddress).trim(),
        destinationCity: destinationCity || 'Kota Bengkulu',
        shippingCourier: chosenShip.courier,
        shippingService: chosenShip.service,
        shippingCost: chosenShip.cost,
        paymentMethod: paymentMethod || 'QRIS',
        paymentLabel: payInfo.label,
        paymentCode: payInfo.code,
        items: orderItems,
        subtotal,
        total,
        status: 'MENUNGGU_BAYAR',
        trackingNumber: '',
        privacyConsent: privacyConsent !== false,
        optInPromo: Boolean(optInPromo),
        createdAt: now,
        paidAt: null,
        updatedAt: now
      };

      // Opsional: jika MIDTRANS_SERVER_KEY diisi, buat Snap token asli
      const midtrans = await maybeCreateMidtransSnap(newOrder);
      if (midtrans?.redirect_url) {
        newOrder.midtransRedirectUrl = midtrans.redirect_url;
        newOrder.midtransToken = midtrans.token;
      }

      const savedOrder = await storage.createOrder(newOrder);
      // Otomatis simpan ke database CRM pelanggan
      await upsertCustomerRecord({
        name: savedOrder.customerName,
        phone: savedOrder.customerPhone,
        city: savedOrder.destinationCity,
        source: 'CHECKOUT',
        optInPromo: savedOrder.optInPromo,
        privacyConsent: savedOrder.privacyConsent,
        notes: savedOrder.customerAddress
      });
      // Auto-sync ke Google Sheets (fire-and-forget agar checkout tetap cepat)
      pushToGoogleSheets({ action: 'upsert_order', order: savedOrder, products: updatedProducts }).catch(() => {});
      return sendJson(res, 201, { order: savedOrder });
    }

    // 5b. POST /api/leads (Form Kontak / Kemitraan Sekolah masuk otomatis ke CRM)
    if (method === 'POST' && pathname === '/api/leads') {
      const body = await parseBody(req);
      const name = String(body.name || '').trim();
      const phone = String(body.phone || '').trim();
      if (!name || !phone) {
        return sendJson(res, 400, { error: 'Nama dan nomor WhatsApp wajib diisi.' });
      }
      const customer = await upsertCustomerRecord({
        name,
        phone,
        email: body.email || '',
        institution: body.institution || '',
        city: body.city || 'Kota Bengkulu',
        segment: body.segment || undefined,
        source: 'KONTAK',
        optInPromo: body.optInPromo !== false,
        privacyConsent: body.privacyConsent !== false,
        notes: body.notes || body.message || ''
      });
      return sendJson(res, 201, { customer });
    }

    // 5c. GET /api/admin/whoami (Cek PIN & Role Aktif RBAC)
    if (method === 'GET' && pathname === '/api/admin/whoami') {
      const auth = resolveAdminRole(req, url);
      if (!auth) return sendJson(res, 401, { error: 'PIN Admin tidak dikenali.' });
      return sendJson(res, 200, auth);
    }

    // 6. POST /api/orders/:invoice/simulate-pay (Mode Sandbox — diblokir otomatis saat Midtrans aktif)
    const simPayMatch = pathname.match(/^\/api\/orders\/([A-Z0-9-]+)\/simulate-pay$/);
    if (method === 'POST' && simPayMatch) {
      if (MIDTRANS_SERVER_KEY) {
        return sendJson(res, 403, { error: 'Mode Midtrans aktif: silakan selesaikan pembayaran melalui Midtrans.' });
      }
      const order = await storage.getOrderByInvoice(simPayMatch[1]);
      if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan' });
      if (order.status !== 'MENUNGGU_BAYAR') {
        return sendJson(res, 400, { error: 'Pesanan ini sudah tidak dalam status Menunggu Pembayaran.' });
      }
      const now = new Date().toISOString();
      const updated = await storage.updateOrderByInvoice(order.invoice, {
        status: 'DIKEMAS',
        paidAt: now,
        updatedAt: now
      });
      pushToGoogleSheets({ action: 'upsert_order', order: updated }).catch(() => {});
      return sendJson(res, 200, { order: updated });
    }

    // 6b. POST /api/orders/:invoice/midtrans-token (Buat ulang / ambil link pembayaran Midtrans Snap)
    const midTokenMatch = pathname.match(/^\/api\/orders\/([A-Z0-9-]+)\/midtrans-token$/);
    if (method === 'POST' && midTokenMatch) {
      if (!MIDTRANS_SERVER_KEY) {
        return sendJson(res, 400, { error: 'MIDTRANS_SERVER_KEY belum dikonfigurasi di server.' });
      }
      const order = await storage.getOrderByInvoice(midTokenMatch[1]);
      if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan' });
      if (order.status !== 'MENUNGGU_BAYAR') {
        return sendJson(res, 400, { error: 'Pesanan ini sudah tidak dalam status Menunggu Pembayaran.' });
      }
      if (order.midtransRedirectUrl) {
        return sendJson(res, 200, { redirect_url: order.midtransRedirectUrl, token: order.midtransToken || '' });
      }
      const snap = await maybeCreateMidtransSnap(order);
      if (!snap?.redirect_url) {
        return sendJson(res, 502, { error: 'Gagal membuat transaksi Midtrans. Periksa MIDTRANS_SERVER_KEY & mode Sandbox/Production.' });
      }
      return sendJson(res, 200, { redirect_url: snap.redirect_url, token: snap.token || '' });
    }

    // 7. POST /api/orders/:invoice/confirm (Pembeli klik "Pesanan Diterima")
    const confirmMatch = pathname.match(/^\/api\/orders\/([A-Z0-9-]+)\/confirm$/);
    if (method === 'POST' && confirmMatch) {
      const order = await storage.getOrderByInvoice(confirmMatch[1]);
      if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan' });
      if (order.status !== 'DIKIRIM') {
        return sendJson(res, 400, { error: 'Pesanan hanya bisa dikonfirmasi setelah status Dikirim.' });
      }
      const updated = await storage.updateOrderByInvoice(order.invoice, {
        status: 'SELESAI',
        updatedAt: new Date().toISOString()
      });
      pushToGoogleSheets({ action: 'upsert_order', order: updated }).catch(() => {});
      return sendJson(res, 200, { order: updated });
    }

    // 8. POST /api/webhooks/midtrans (Webhook resmi Midtrans dengan verifikasi SHA-512)
    if (method === 'POST' && pathname === '/api/webhooks/midtrans') {
      const body = await parseBody(req);
      if (MIDTRANS_SERVER_KEY) {
        const expected = crypto
          .createHash('sha512')
          .update(`${body.order_id}${body.status_code}${body.gross_amount}${MIDTRANS_SERVER_KEY}`)
          .digest('hex');
        if (expected !== body.signature_key) {
          return sendJson(res, 403, { error: 'Invalid signature' });
        }
      }
      const order = await storage.getOrderByInvoice(body.order_id);
      if (order) {
        const patch = { updatedAt: new Date().toISOString() };
        if (body.transaction_status === 'settlement' || body.transaction_status === 'capture') {
          patch.status = 'DIKEMAS';
          patch.paidAt = new Date().toISOString();
        } else if (['cancel', 'deny', 'expire'].includes(body.transaction_status)) {
          patch.status = 'DIBATALKAN';
        }
        const updated = await storage.updateOrderByInvoice(order.invoice, patch);
        pushToGoogleSheets({ action: 'upsert_order', order: updated }).catch(() => {});
      }
      return sendJson(res, 200, { ok: true });
    }

    // 9. PATCH /api/admin/orders/:invoice (Admin ubah status & input resi)
    const adminOrderMatch = pathname.match(/^\/api\/admin\/orders\/([A-Z0-9-]+)$/);
    if (method === 'PATCH' && adminOrderMatch) {
      if (!requirePermission(req, res, url, 'orders:write')) return;
      const body = await parseBody(req);
      const allowed = ['MENUNGGU_BAYAR', 'DIKEMAS', 'DIKIRIM', 'SELESAI', 'DIBATALKAN'];
      if (body.status && !allowed.includes(body.status)) {
        return sendJson(res, 400, { error: 'Status tidak valid' });
      }
      const order = await storage.getOrderByInvoice(adminOrderMatch[1]);
      if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan' });
      const patch = { updatedAt: new Date().toISOString() };
      if (body.status) patch.status = body.status;
      if (typeof body.trackingNumber === 'string') patch.trackingNumber = body.trackingNumber.trim();
      if ((body.status || order.status) === 'DIKEMAS' && !order.paidAt) patch.paidAt = new Date().toISOString();
      const updated = await storage.updateOrderByInvoice(order.invoice, patch);
      pushToGoogleSheets({ action: 'upsert_order', order: updated }).catch(() => {});
      return sendJson(res, 200, { order: updated });
    }

    // 10. POST /api/admin/products (Tambah produk baru dari Dashboard Admin)
    if (method === 'POST' && pathname === '/api/admin/products') {
      if (!requirePermission(req, res, url, 'products:write')) return;
      const body = await parseBody(req);
      const name = String(body.name || '').trim();
      const price = Number(body.price);
      if (!name || !Number.isFinite(price) || price < 0) {
        return sendJson(res, 400, { error: 'Nama produk dan harga valid wajib diisi.' });
      }
      const products = await storage.getProducts();
      const nextId = products.reduce((max, p) => Math.max(max, Number(p.id) || 0), 0) + 1;
      const specsRaw = Array.isArray(body.specs)
        ? body.specs
        : String(body.specs || '').split('\n').map(s => s.trim()).filter(Boolean);

      const imgUrl = String(body.image || 'https://drive.google.com/thumbnail?id=1e6gVOFnuY-hFWUS4-oMvuezGnH90fRBb&sz=w900').trim();
      const newProduct = {
        id: nextId,
        name,
        category: String(body.category || 'Kit Robotika').trim(),
        badge: String(body.badge || 'Produk Baru').trim(),
        levelCode: String(body.levelCode || `PRD ${String(nextId).padStart(2, '0')}`).trim(),
        price: Math.round(price),
        ...(body.originalPrice && Number(body.originalPrice) > 0 ? { originalPrice: Math.round(Number(body.originalPrice)) } : {}),
        ...(body.costPrice !== undefined && body.costPrice !== '' && Number(body.costPrice) >= 0 ? { costPrice: Math.round(Number(body.costPrice)) } : {}),
        weightGrams: Math.max(50, Math.round(Number(body.weightGrams) || 350)),
        stock: Math.max(0, Math.floor(Number(body.stock) || 0)),
        image: imgUrl,
        images: [imgUrl],
        shortDesc: String(body.shortDesc || 'Produk resmi AMERTA ROBOTECH.').trim(),
        specs: specsRaw
      };
      const saved = await storage.saveProduct(newProduct, true);
      const updatedList = await storage.getProducts();
      pushToGoogleSheets({ action: 'sync_products', products: updatedList }).catch(() => {});
      return sendJson(res, 201, { product: saved, products: updatedList });
    }

    // 11. PATCH /api/admin/products/:id (Update harga, stok, atau detail produk)
    const adminProdMatch = pathname.match(/^\/api\/admin\/products\/(\d+)$/);
    if (method === 'PATCH' && adminProdMatch) {
      if (!requirePermission(req, res, url, 'products:write')) return;
      const prodId = Number(adminProdMatch[1]);
      const body = await parseBody(req);
      const products = await storage.getProducts();
      const product = products.find(p => p.id === prodId);
      if (!product) return sendJson(res, 404, { error: 'Produk tidak ditemukan' });

      if (typeof body.name === 'string' && body.name.trim()) product.name = body.name.trim();
      if (typeof body.category === 'string' && body.category.trim()) product.category = body.category.trim();
      if (typeof body.badge === 'string') product.badge = body.badge.trim();
      if (typeof body.levelCode === 'string' && body.levelCode.trim()) product.levelCode = body.levelCode.trim();
      if (typeof body.shortDesc === 'string') product.shortDesc = body.shortDesc.trim();
      if (typeof body.image === 'string' && body.image.trim()) {
        product.image = body.image.trim();
        if (!Array.isArray(product.images) || !product.images.length) product.images = [product.image];
        else product.images[0] = product.image;
      }

      if (body.price !== undefined) {
        const p = Number(body.price);
        if (!Number.isFinite(p) || p < 0) return sendJson(res, 400, { error: 'Harga tidak valid' });
        product.price = Math.round(p);
      }
      if (body.originalPrice !== undefined) {
        const op = Number(body.originalPrice);
        if (!op || op <= 0) delete product.originalPrice;
        else if (Number.isFinite(op)) product.originalPrice = Math.round(op);
      }
      if (body.costPrice !== undefined) {
        const cp = Number(body.costPrice);
        if (body.costPrice === '' || body.costPrice === null || cp < 0) delete product.costPrice;
        else if (Number.isFinite(cp)) product.costPrice = Math.round(cp);
      }
      if (body.stock !== undefined) {
        const st = Number(body.stock);
        if (!Number.isFinite(st) || st < 0) return sendJson(res, 400, { error: 'Stok tidak valid' });
        product.stock = Math.floor(st);
      }
      if (body.weightGrams !== undefined) {
        const w = Number(body.weightGrams);
        if (Number.isFinite(w) && w > 0) product.weightGrams = Math.round(w);
      }
      if (body.specs !== undefined) {
        product.specs = Array.isArray(body.specs)
          ? body.specs.map(s => String(s).trim()).filter(Boolean)
          : String(body.specs || '').split('\n').map(s => s.trim()).filter(Boolean);
      }

      const saved = await storage.saveProduct(product, false);
      const updatedList = await storage.getProducts();
      pushToGoogleSheets({ action: 'sync_products', products: updatedList }).catch(() => {});
      return sendJson(res, 200, { product: saved, products: updatedList });
    }

    // 12. DELETE /api/admin/products/:id (Hapus produk)
    if (method === 'DELETE' && adminProdMatch) {
      if (!requirePermission(req, res, url, 'products:delete')) return;
      const prodId = Number(adminProdMatch[1]);
      const removed = await storage.deleteProductById(prodId);
      if (!removed) return sendJson(res, 404, { error: 'Produk tidak ditemukan' });
      const updatedList = await storage.getProducts();
      pushToGoogleSheets({ action: 'sync_products', products: updatedList }).catch(() => {});
      return sendJson(res, 200, { removed, products: updatedList });
    }

    // 13. GET /api/admin/finance (Ringkasan keuangan, buku kas & status Google Sheets + Storage)
    if (method === 'GET' && pathname === '/api/admin/finance') {
      if (!requirePermission(req, res, url, 'finance:read')) return;
      const [orders, manualEntries, sheets, storageInfo] = await Promise.all([
        storage.getOrders(),
        storage.getFinanceEntries(),
        getSheetsConfig(),
        storage.getStorageStatus()
      ]);
      const summary = buildFinanceSummary(orders, manualEntries);
      return sendJson(res, 200, { summary, manualEntries, orders, sheets, storage: storageInfo });
    }

    // 13b. GET /api/admin/storage (Status database & migrasi Supabase)
    if (method === 'GET' && pathname === '/api/admin/storage') {
      if (!requirePermission(req, res, url, 'orders:read')) return;
      const status = await storage.getStorageStatus();
      return sendJson(res, 200, status);
    }

    // 13c. POST /api/admin/storage/migrate (Migrasi semua data JSON ke Supabase Cloud)
    if (method === 'POST' && pathname === '/api/admin/storage/migrate') {
      if (!requirePermission(req, res, url, 'settings:write')) return;
      const counts = await storage.migrateSeedToSupabase();
      const status = await storage.getStorageStatus();
      return sendJson(res, 200, { ok: true, counts, storage: status });
    }

    // 14. POST /api/admin/finance (Catat pemasukan/pengeluaran manual)
    if (method === 'POST' && pathname === '/api/admin/finance') {
      if (!requirePermission(req, res, url, 'finance:write')) return;
      const body = await parseBody(req);
      const type = body.type === 'INCOME' ? 'INCOME' : 'EXPENSE';
      const amount = Number(body.amount);
      const description = String(body.description || '').trim();
      if (!description || !Number.isFinite(amount) || amount <= 0) {
        return sendJson(res, 400, { error: 'Keterangan dan nominal (> 0) wajib diisi.' });
      }
      const now = new Date().toISOString();
      const entry = {
        id: `FIN-${Date.now().toString(36).toUpperCase()}`,
        date: String(body.date || now.slice(0, 10)),
        type,
        category: String(body.category || (type === 'INCOME' ? 'Penjualan Offline' : 'Belanja Komponen')).trim(),
        description,
        amount: Math.round(amount),
        paymentMethod: String(body.paymentMethod || 'Transfer / Kas').trim(),
        notes: String(body.notes || '').trim(),
        createdAt: now
      };
      const saved = await storage.createFinanceEntry(entry);
      const syncResult = await pushToGoogleSheets({ action: 'upsert_finance', entry: saved });
      return sendJson(res, 201, { entry: saved, syncResult });
    }

    // 15. DELETE /api/admin/finance/:id (Hapus catatan keuangan manual)
    const finDelMatch = pathname.match(/^\/api\/admin\/finance\/([A-Z0-9-]+)$/);
    if (method === 'DELETE' && finDelMatch) {
      if (!requirePermission(req, res, url, 'finance:write')) return;
      const removed = await storage.deleteFinanceEntryById(finDelMatch[1]);
      if (!removed) return sendJson(res, 404, { error: 'Catatan keuangan tidak ditemukan' });
      return sendJson(res, 200, { removed });
    }

    // 16. PATCH /api/admin/settings (Simpan URL Webhook Google Sheets & toggle Auto-Sync)
    if (method === 'PATCH' && pathname === '/api/admin/settings') {
      if (!requirePermission(req, res, url, 'settings:write')) return;
      const body = await parseBody(req);
      const saved = await storage.getSettings();
      if (typeof body.sheetsWebhookUrl === 'string') {
        const trimmed = body.sheetsWebhookUrl.trim();
        if (trimmed && !/^https:\/\/script\.google\.com\//.test(trimmed) && !/^https?:\/\//.test(trimmed)) {
          return sendJson(res, 400, { error: 'URL Webhook harus diawali https://' });
        }
        saved.sheetsWebhookUrl = trimmed;
      }
      if (typeof body.sheetsAutoSync === 'boolean') {
        saved.sheetsAutoSync = body.sheetsAutoSync;
      }
      await storage.saveSettings(saved);
      const sheets = await getSheetsConfig();
      return sendJson(res, 200, { sheets });
    }

    // 17. POST /api/admin/sheets/sync-all (Sinkronisasi penuh Pesanan + Keuangan + Produk + CRM ke Google Sheets)
    if (method === 'POST' && pathname === '/api/admin/sheets/sync-all') {
      if (!requirePermission(req, res, url, 'finance:write')) return;
      const [orders, manualEntries, products, rawCustomers] = await Promise.all([
        storage.getOrders(),
        storage.getFinanceEntries(),
        storage.getProducts(),
        storage.getCustomers()
      ]);
      const summary = buildFinanceSummary(orders, manualEntries);
      const crm = buildCrmDirectory(rawCustomers, orders);
      const result = await pushToGoogleSheets(
        { action: 'sync_all', orders, manualEntries, products, customers: crm.customers, summary },
        { force: true }
      );
      if (!result.synced) {
        return sendJson(res, 400, { error: result.error || result.reason || 'Sinkronisasi gagal', result });
      }
      return sendJson(res, 200, { ok: true, result });
    }

    // 17b. GET /api/admin/crm (Direktori Pelanggan & Segmentasi)
    if (method === 'GET' && pathname === '/api/admin/crm') {
      if (!requirePermission(req, res, url, 'crm:read')) return;
      const [rawCustomers, orders] = await Promise.all([
        storage.getCustomers(),
        storage.getOrders()
      ]);
      const crm = buildCrmDirectory(rawCustomers, orders);
      return sendJson(res, 200, crm);
    }

    // 17c. POST /api/admin/crm (Tambah kontak / prospek manual ke CRM)
    if (method === 'POST' && pathname === '/api/admin/crm') {
      if (!requirePermission(req, res, url, 'crm:write')) return;
      const body = await parseBody(req);
      if (!String(body.name || '').trim() || !String(body.phone || '').trim()) {
        return sendJson(res, 400, { error: 'Nama dan nomor WA wajib diisi.' });
      }
      const customer = await upsertCustomerRecord({ ...body, source: body.source || 'MANUAL' });
      return sendJson(res, 201, { customer });
    }

    // 17d. PATCH /api/admin/crm/:id (Update segmen, instansi, catatan, atau opt-in promo)
    const crmMatch = pathname.match(/^\/api\/admin\/crm\/([A-Za-z0-9-]+)$/);
    if (method === 'PATCH' && crmMatch) {
      if (!requirePermission(req, res, url, 'crm:write')) return;
      const id = crmMatch[1];
      const body = await parseBody(req);
      const customers = await storage.getCustomers();
      let target = customers.find(c => c.id === id);
      if (!target && body.phone) {
        target = await upsertCustomerRecord({
          name: body.name || 'Pelanggan',
          phone: body.phone,
          city: body.city || 'Kota Bengkulu',
          segment: body.segment,
          institution: body.institution,
          optInPromo: body.optInPromo,
          notes: body.notes,
          source: 'CHECKOUT'
        });
        return sendJson(res, 200, { customer: target });
      }
      if (!target) return sendJson(res, 404, { error: 'Kontak CRM tidak ditemukan' });
      if (typeof body.name === 'string' && body.name.trim()) target.name = body.name.trim();
      if (typeof body.institution === 'string') target.institution = body.institution.trim();
      if (typeof body.city === 'string' && body.city.trim()) target.city = body.city.trim();
      if (['SEKOLAH', 'MAHASISWA', 'UMUM'].includes(body.segment)) target.segment = body.segment;
      if (typeof body.optInPromo === 'boolean') target.optInPromo = body.optInPromo;
      if (typeof body.notes === 'string') target.notes = body.notes.trim();
      target.updatedAt = new Date().toISOString();
      const saved = await storage.saveCustomer(target);
      return sendJson(res, 200, { customer: saved });
    }

    // 17e. DELETE /api/admin/crm/:id (Hapus kontak CRM)
    if (method === 'DELETE' && crmMatch) {
      if (!requirePermission(req, res, url, 'crm:write')) return;
      const removed = await storage.deleteCustomerById(crmMatch[1]);
      if (!removed) return sendJson(res, 404, { error: 'Kontak tidak ditemukan (kontak dari histori order tidak bisa dihapus permanen).' });
      return sendJson(res, 200, { removed });
    }

    // 18. GET /api/admin/export.csv (Export CSV untuk Excel / Google Sheets: ?type=finance|products|crm)
    if (method === 'GET' && pathname === '/api/admin/export.csv') {
      const type = url.searchParams.get('type') || 'finance';
      const permMap = { finance: 'finance:read', products: 'products:read', crm: 'crm:read' };
      if (!requirePermission(req, res, url, permMap[type] || 'finance:read')) return;
      const today = new Date().toISOString().slice(0, 10);

      if (type === 'crm') {
        const [rawCustomers, orders] = await Promise.all([
          storage.getCustomers(),
          storage.getOrders()
        ]);
        const crm = buildCrmDirectory(rawCustomers, orders);
        const csv = toCsv(
          ['ID', 'Nama', 'No WA', 'Instansi/Sekolah', 'Kota', 'Segmen', 'Sumber', 'Jumlah Order', 'Total Belanja (Rp)', 'Opt-in Promo', 'Catatan'],
          crm.customers.map(c => [c.id, c.name, c.phone, c.institution || '', c.city || '', c.segment, c.source, c.orderCount, c.totalSpent, c.optInPromo ? 'YA' : 'TIDAK', c.notes || ''])
        );
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="amerta-crm-pelanggan-${today}.csv"`
        });
        return res.end(csv);
      }

      if (type === 'products') {
        const products = await storage.getProducts();
        const csv = toCsv(
          ['ID', 'Kode', 'Nama Produk', 'Kategori', 'Harga Jual (Rp)', 'Harga Coret (Rp)', 'Modal/HPP (Rp)', 'Stok', 'Berat (g)'],
          products.map(p => [p.id, p.levelCode, p.name, p.category, p.price, p.originalPrice || '', p.costPrice || '', p.stock, p.weightGrams])
        );
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="amerta-produk-${today}.csv"`
        });
        return res.end(csv);
      }

      const [orders, manualEntries] = await Promise.all([
        storage.getOrders(),
        storage.getFinanceEntries()
      ]);
      const rows = [];
      for (const o of orders) {
        const itemSummary = (o.items || []).map(i => `${i.name} x${i.qty}`).join('; ');
        rows.push([
          (o.createdAt || '').slice(0, 10),
          o.invoice,
          'PEMASUKAN_ORDER',
          'Penjualan Web',
          `${o.customerName} (${o.destinationCity}) - ${itemSummary}`,
          o.paymentMethod || '',
          o.subtotal || 0,
          o.shippingCost || 0,
          o.total || 0,
          0,
          o.status
        ]);
      }
      for (const e of manualEntries) {
        rows.push([
          e.date,
          e.id,
          e.type === 'INCOME' ? 'PEMASUKAN_MANUAL' : 'PENGELUARAN',
          e.category,
          `${e.description}${e.notes ? ' — ' + e.notes : ''}`,
          e.paymentMethod,
          e.type === 'INCOME' ? e.amount : 0,
          0,
          e.type === 'INCOME' ? e.amount : 0,
          e.type === 'EXPENSE' ? e.amount : 0,
          'TERCATAT'
        ]);
      }
      rows.sort((a, b) => String(b[0]).localeCompare(String(a[0])));
      const csv = toCsv(
        ['Tanggal', 'Referensi', 'Tipe', 'Kategori', 'Keterangan', 'Metode', 'Subtotal (Rp)', 'Ongkir (Rp)', 'Pemasukan (Rp)', 'Pengeluaran (Rp)', 'Status'],
        rows
      );
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="amerta-keuangan-${today}.csv"`
      });
      return res.end(csv);
    }

    // Static files from public/
    const safePath = pathname === '/' ? '/index.html' : pathname;
    const filePath = path.join(PUBLIC_DIR, path.normalize(safePath).replace(/^(\.\.(\/|\\|$))+/, ''));
    try {
      const data = await fs.readFile(filePath);
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      return res.end(data);
    } catch {
      const html = await fs.readFile(path.join(PUBLIC_DIR, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Internal Server Error' });
  }
}

export default handleRequest;

if (!IS_VERCEL) {
  const server = http.createServer(handleRequest);
  const HOST = process.env.HOST || '0.0.0.0';
  server.listen(PORT, HOST, () => {
    console.log(`AMERTA ROBOTECH Store Server aktif di http://localhost:${PORT}`);
    console.log(`Mode Pembayaran: ${MIDTRANS_SERVER_KEY ? 'Midtrans API' : 'Sandbox Lokal (Simulasi 1-Klik)'}`);
  });
}
