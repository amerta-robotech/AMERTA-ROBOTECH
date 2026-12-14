/**
 * AMERTA ROBOTECH Store — Google Sheets Auto-Sync Webhook
 *
 * Cara Pasang (2 menit):
 * 1. Buka Google Sheets baru (mis. "AMERTA ROBOTECH - Keuangan & Stok").
 * 2. Klik menu: Extensions (Ekstensi) -> Apps Script.
 * 3. Hapus kode bawaan, tempel seluruh kode ini, lalu tekan Ctrl+S (Save).
 * 4. Klik "Deploy" -> "New deployment" -> Type: "Web app".
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. Klik "Deploy" -> Authorize -> Salin "Web app URL".
 * 6. Tempel URL tersebut di Dashboard Admin Web -> tab "Keuangan & Spreadsheet" -> Simpan -> klik "Sync Semua".
 */

function doPost(e) {
  try {
    var payload = JSON.parse(e.postData.contents || '{}');
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var action = payload.action || '';

    if (action === 'upsert_order' && payload.order) {
      upsertOrderRow_(ss, payload.order);
      upsertOrderFinanceRow_(ss, payload.order);
      if (payload.products) syncProductsSheet_(ss, payload.products);
    } else if (action === 'upsert_finance' && payload.entry) {
      upsertManualFinanceRow_(ss, payload.entry);
    } else if (action === 'sync_products' && payload.products) {
      syncProductsSheet_(ss, payload.products);
    } else if (action === 'sync_all') {
      if (Array.isArray(payload.orders)) {
        payload.orders.forEach(function (o) {
          upsertOrderRow_(ss, o);
          upsertOrderFinanceRow_(ss, o);
        });
      }
      if (Array.isArray(payload.manualEntries)) {
        payload.manualEntries.forEach(function (entry) {
          upsertManualFinanceRow_(ss, entry);
        });
      }
      if (Array.isArray(payload.products)) {
        syncProductsSheet_(ss, payload.products);
      }
      if (Array.isArray(payload.customers)) {
        syncCrmSheet_(ss, payload.customers);
      }
    }

    return ContentService
      .createTextOutput(JSON.stringify({ ok: true, action: action, timestamp: new Date().toISOString() }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function getOrCreateSheet_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#0F172A').setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function upsertByKey_(sheet, keyColIndex, keyValue, rowValues) {
  var lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    var keys = sheet.getRange(2, keyColIndex, lastRow - 1, 1).getValues();
    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i][0]) === String(keyValue)) {
        sheet.getRange(i + 2, 1, 1, rowValues.length).setValues([rowValues]);
        return;
      }
    }
  }
  sheet.appendRow(rowValues);
}

function upsertOrderRow_(ss, o) {
  var headers = ['Tanggal', 'Invoice', 'Pembeli', 'No WA', 'Kota', 'Item', 'Subtotal', 'Ongkir', 'Total', 'Metode Bayar', 'Status', 'Resi', 'Update Terakhir'];
  var sheet = getOrCreateSheet_(ss, 'Pesanan', headers);
  var itemsText = (o.items || []).map(function (it) { return it.name + ' x' + it.qty; }).join('; ');
  var row = [
    String(o.createdAt || '').slice(0, 10),
    o.invoice,
    o.customerName,
    o.customerPhone,
    o.destinationCity,
    itemsText,
    Number(o.subtotal || 0),
    Number(o.shippingCost || 0),
    Number(o.total || 0),
    o.paymentMethod || '',
    o.status,
    o.trackingNumber || '',
    o.updatedAt || ''
  ];
  upsertByKey_(sheet, 2, o.invoice, row);
}

function upsertOrderFinanceRow_(ss, o) {
  var headers = ['Tanggal', 'Referensi', 'Jenis', 'Kategori', 'Keterangan', 'Metode', 'Pemasukan (Rp)', 'Pengeluaran (Rp)', 'Status'];
  var sheet = getOrCreateSheet_(ss, 'Keuangan', headers);
  var isPaid = ['DIKEMAS', 'DIKIRIM', 'SELESAI'].indexOf(o.status) !== -1;
  var itemsText = (o.items || []).map(function (it) { return it.name + ' x' + it.qty; }).join('; ');
  var row = [
    String(o.createdAt || '').slice(0, 10),
    o.invoice,
    'PEMASUKAN',
    'Penjualan Web',
    o.customerName + ' — ' + itemsText,
    o.paymentMethod || '',
    isPaid ? Number(o.total || 0) : 0,
    0,
    o.status
  ];
  upsertByKey_(sheet, 2, o.invoice, row);
}

function upsertManualFinanceRow_(ss, e) {
  var headers = ['Tanggal', 'Referensi', 'Jenis', 'Kategori', 'Keterangan', 'Metode', 'Pemasukan (Rp)', 'Pengeluaran (Rp)', 'Status'];
  var sheet = getOrCreateSheet_(ss, 'Keuangan', headers);
  var isIncome = e.type === 'INCOME';
  var row = [
    e.date || String(e.createdAt || '').slice(0, 10),
    e.id,
    isIncome ? 'PEMASUKAN' : 'PENGELUARAN',
    e.category || '',
    e.description + (e.notes ? ' (' + e.notes + ')' : ''),
    e.paymentMethod || '',
    isIncome ? Number(e.amount || 0) : 0,
    isIncome ? 0 : Number(e.amount || 0),
    'TERCATAT'
  ];
  upsertByKey_(sheet, 2, e.id, row);
}

function syncProductsSheet_(ss, products) {
  var headers = ['ID', 'Kode', 'Nama Produk', 'Kategori', 'Harga Jual (Rp)', 'Harga Coret (Rp)', 'Modal/HPP (Rp)', 'Stok', 'Berat (g)'];
  var sheet = getOrCreateSheet_(ss, 'Produk_Stok', headers);
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).clearContent();
  }
  if (!products.length) return;
  var rows = products.map(function (p) {
    return [
      p.id,
      p.levelCode || '',
      p.name,
      p.category || '',
      Number(p.price || 0),
      p.originalPrice ? Number(p.originalPrice) : '',
      p.costPrice ? Number(p.costPrice) : '',
      Number(p.stock || 0),
      Number(p.weightGrams || 0)
    ];
  });
  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
}

function syncCrmSheet_(ss, customers) {
  var headers = ['ID', 'Nama', 'No WA', 'Instansi/Sekolah', 'Kota', 'Segmen', 'Sumber', 'Jumlah Order', 'Total Belanja (Rp)', 'Opt-in Promo', 'Catatan'];
  var sheet = getOrCreateSheet_(ss, 'Pelanggan_CRM', headers);
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).clearContent();
  }
  if (!customers.length) return;
  var rows = customers.map(function (c) {
    return [
      c.id || '',
      c.name || '',
      c.phone || '',
      c.institution || '',
      c.city || '',
      c.segment || 'UMUM',
      c.source || '',
      Number(c.orderCount || 0),
      Number(c.totalSpent || 0),
      c.optInPromo ? 'YA' : 'TIDAK',
      c.notes || ''
    ];
  });
  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
}
