# AMERTA ROBOTECH — Company Profile, D2C Store & Admin CRM

Website terpadu **AMERTA ROBOTECH** (Fakultas Teknik, Universitas Bengkulu) yang menggabungkan halaman profil produk modular, katalog live, checkout online ala marketplace (hitung ongkir otomatis dari Kota Bengkulu & pembayaran QRIS/VA/Midtrans), pelacakan pesanan, dashboard admin multi-role (RBAC), pencatatan keuangan, CRM pelanggan, dan sinkronisasi Google Sheets.

## Fitur Utama

- **Profil & Landing Page**: Hero interaktif, cara kerja modular 3 langkah, katalog & paket bundling, perbandingan teknis Custom Blue PCB, profil tim FT UNIB, testimoni, garansi, FAQ, dan formulir kontak/kemitraan.
- **Katalog Live & Checkout Online**: Harga & stok tersinkronisasi dari `/api/products`, kalkulasi ongkos kirim berbasis berat dari Kota Bengkulu (termasuk COD Gratis di Workshop FT UNIB), serta pembayaran Sandbox 1-Klik atau Midtrans Snap (`POST /api/webhooks/midtrans`).
- **Lacak Pesanan & Resi**: Pencarian nomor invoice, stepper 4 tahap (*Belum Bayar → Dikemas → Dikirim → Selesai*), dan salin nomor resi.
- **Dashboard Admin Multi-Role (RBAC)**:
  - **Owner (`ADMIN_PIN`)**: Akses penuh ke semua modul.
  - **CFO / Keuangan (`ADMIN_PIN_FINANCE`)**: Akses keuangan, buku kas, export CSV, & lihat pesanan.
  - **Operasional & Gudang (`ADMIN_PIN_OPS`)**: Update status/resi pesanan & kelola produk/stok/harga.
  - **Marketing & CRM (`ADMIN_PIN_MARKETING`)**: Direktori pelanggan, segmentasi (*Sekolah/B2B*, *Mahasiswa*, *Umum*), dan 1-klik follow-up WhatsApp.
- **Keuangan, CRM & Google Sheets**: Buku kas pemasukan/pengeluaran, export CSV (Keuangan, Produk, CRM), dan auto-sync ke 4 tab Google Sheets (`Pesanan`, `Keuangan`, `Produk_Stok`, `Pelanggan_CRM`) lewat [scripts/google-apps-script.gs](scripts/google-apps-script.gs).
- **Kepatuhan Privasi**: Banner persetujuan privasi dan checkbox opt-in pada form Checkout & Kontak.

## Menjalankan Secara Lokal

Prasyarat: **Node.js >= 20**.

```bash
# 1. Salin konfigurasi environment (opsional, ada nilai default untuk mode lokal)
cp .env.example .env

# 2. Jalankan server
npm start
```

Buka `http://localhost:3000` di browser.

- Halaman Lacak Pesanan: `http://localhost:3000/orders`
- Dashboard Admin: `http://localhost:3000/admin` (PIN default tercantum di `.env.example` — **wajib ganti** sebelum deploy produksi)

## Setup Google Sheets Auto-Sync

1. Buat Google Spreadsheet baru → buka **Extensions → Apps Script**.
2. Tempel seluruh isi file [scripts/google-apps-script.gs](scripts/google-apps-script.gs) → **Save**.
3. Klik **Deploy → New deployment → Web app** (*Execute as: Me*, *Who has access: Anyone*), lalu salin **Web app URL**.
4. Buka `http://localhost:3000/admin` → tab **Keuangan & Spreadsheet** → tempel URL → **Simpan URL** → **Sync Semua ke Google Sheets**.

## Catatan Deploy (Cloud Hosting)

Aplikasi ini membutuhkan runtime **Node.js** (tidak bisa berjalan hanya sebagai static site di GitHub Pages karena memiliki REST API di `server.js`). Rekomendasi deploy:

1. Upload repository ini ke GitHub.
2. Hubungkan repository ke layanan hosting Node.js seperti **Render**, **Railway**, atau **VPS**.
3. Set Environment Variables di dashboard hosting:
   - `ADMIN_PIN`, `ADMIN_PIN_FINANCE`, `ADMIN_PIN_OPS`, `ADMIN_PIN_MARKETING` (ganti dengan PIN kuat)
   - `MIDTRANS_SERVER_KEY`, `MIDTRANS_CLIENT_KEY`, `MIDTRANS_IS_PRODUCTION` (jika memakai pembayaran Midtrans live)
   - `SHEETS_WEBHOOK_URL` (opsional, agar URL webhook Google Sheets persisten)
4. Start command: `npm start`
