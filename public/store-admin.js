// AMERTA ROBOTECH — Unified Online Checkout, Order Tracking & Admin Dashboard (Produk + Keuangan + Google Sheets)
(() => {
    const PAYMENT_METHODS = [
        { id: 'QRIS', name: 'QRIS (Semua E-Wallet & Bank)', desc: 'Scan langsung instan' },
        { id: 'VA_BRI', name: 'BRI Virtual Account', desc: 'Verifikasi otomatis' },
        { id: 'VA_BNI', name: 'BNI Virtual Account', desc: 'Verifikasi otomatis' },
        { id: 'VA_MANDIRI', name: 'Mandiri Virtual Account', desc: 'Verifikasi otomatis' },
        { id: 'VA_BCA', name: 'BCA Virtual Account', desc: 'Verifikasi otomatis' },
        { id: 'EWALLET', name: 'GoPay / DANA / ShopeePay', desc: 'Bayar lewat HP' }
    ];

    const STATUS_META = {
        MENUNGGU_BAYAR: { label: 'Menunggu Pembayaran', cls: 'bg-amber-50 text-amber-700 border-amber-200', step: 0 },
        DIKEMAS: { label: 'Sedang Dikemas', cls: 'bg-blue-50 text-blue-700 border-blue-200', step: 1 },
        DIKIRIM: { label: 'Sedang Dikirim', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200', step: 2 },
        SELESAI: { label: 'Selesai', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', step: 3 },
        DIBATALKAN: { label: 'Dibatalkan', cls: 'bg-rose-50 text-rose-700 border-rose-200', step: -1 }
    };

    let shippingOptions = [];
    let selectedShippingId = '';
    let selectedPayment = 'QRIS';
    let activeInvoice = null;
    let activeAdminTab = 'orders';
    let currentAdminAuth = null;
    let financeFilter = 'ALL';
    let financeCache = { orders: [], manualEntries: [], summary: {}, sheets: {} };
    let crmFilter = 'ALL';
    let crmCache = { summary: {}, customers: [] };
    const ADMIN_PIN_SESSION_KEY = 'amerta_admin_pin_session_v1';
    const PRIVACY_CONSENT_KEY = 'amerta_privacy_consent_v1';

    const rp = (n) => 'Rp' + Number(n || 0).toLocaleString('id-ID');
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const notify = (msg) => (typeof window.showToast === 'function' ? window.showToast(msg) : alert(msg));

    function getAdminPin() {
        return document.getElementById('admin-pin')?.value.trim() || sessionStorage.getItem(ADMIN_PIN_SESSION_KEY) || '';
    }

    // ==================== PRIVACY BANNER & MODAL ====================
    window.togglePrivacyModal = function (open) {
        const modal = document.getElementById('privacy-modal');
        if (!modal) return;
        if (open) { modal.classList.remove('hidden'); modal.classList.add('flex'); }
        else { modal.classList.add('hidden'); modal.classList.remove('flex'); }
    };

    window.acceptPrivacyBanner = function () {
        try { localStorage.setItem(PRIVACY_CONSENT_KEY, 'accepted'); } catch {}
        document.getElementById('privacy-banner')?.classList.add('hidden');
    };

    function initPrivacyBanner() {
        try {
            if (!localStorage.getItem(PRIVACY_CONSENT_KEY)) {
                document.getElementById('privacy-banner')?.classList.remove('hidden');
            }
        } catch {}
    }

    function syncCitySelect() {
        const sel = document.getElementById('co-city');
        if (!sel) return;
        const list = window.storeCities && window.storeCities.length ? window.storeCities : ['Kota Bengkulu'];
        const current = sel.value;
        sel.innerHTML = list.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
        if (current && list.includes(current)) sel.value = current;
    }

    // ==================== CHECKOUT ONLINE ====================
    window.openOnlineCheckout = function () {
        if (typeof window.toggleCartDrawer === 'function') window.toggleCartDrawer(false);
        const drawerName = document.getElementById('checkout-name')?.value.trim();
        const drawerAddr = document.getElementById('checkout-address')?.value.trim();
        if (drawerName && !document.getElementById('co-name').value) document.getElementById('co-name').value = drawerName;
        if (drawerAddr && !document.getElementById('co-address').value) document.getElementById('co-address').value = drawerAddr;
        window.navigateTo('checkout');
    };

    window.renderOnlineCheckout = async function () {
        syncCitySelect();
        const empty = document.getElementById('checkout-empty');
        const content = document.getElementById('checkout-content');
        const items = window.cart || [];
        if (!empty || !content) return;

        if (items.length === 0) {
            empty.classList.remove('hidden');
            content.classList.add('hidden');
            return;
        }
        empty.classList.add('hidden');
        content.classList.remove('hidden');

        document.getElementById('checkout-items').innerHTML = items.map(it => {
            const p = (window.products || []).find(x => x.id === it.id) || it;
            return `
                <div class="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <img src="${esc(p.image || '')}" alt="${esc(p.name)}" class="w-14 h-14 rounded-lg object-contain bg-white border border-slate-200 p-1 shrink-0">
                    <div class="flex-1 min-w-0">
                        <p class="font-heading font-bold text-sm text-slate-900 truncate">${esc(p.name)}</p>
                        <p class="text-xs font-bold text-sig-600">${rp(p.price)} × ${it.qty} = ${rp(p.price * it.qty)}</p>
                    </div>
                    <div class="flex items-center gap-1.5">
                        <button onclick="checkoutChangeQty(${p.id}, -1)" class="w-7 h-7 rounded-lg bg-white border border-slate-300 font-bold text-xs">-</button>
                        <span class="w-6 text-center text-xs font-bold">${it.qty}</span>
                        <button onclick="checkoutChangeQty(${p.id}, 1)" class="w-7 h-7 rounded-lg bg-white border border-slate-300 font-bold text-xs">+</button>
                    </div>
                </div>
            `;
        }).join('');

        renderPaymentOptions();
        const payNote = document.getElementById('co-payment-note');
        if (payNote) {
            payNote.textContent = window.PAYMENT_MODE === 'midtrans'
                ? 'Midtrans Aktif: total pembayaran terkunci otomatis lewat QRIS / Virtual Account & terverifikasi instan.'
                : 'Mode Sandbox: pembayaran QRIS/VA bisa disimulasikan langsung setelah pesanan dibuat.';
        }
        await window.refreshShipping();
    };

    window.checkoutChangeQty = function (productId, delta) {
        if (typeof window.updateCartQty === 'function') window.updateCartQty(productId, delta);
        window.renderOnlineCheckout();
    };

    function renderPaymentOptions() {
        const el = document.getElementById('payment-options');
        if (!el) return;
        el.innerHTML = PAYMENT_METHODS.map(m => `
            <button type="button" onclick="selectPaymentMethod('${m.id}')" class="text-left p-3 rounded-xl border transition-all ${selectedPayment === m.id ? 'border-sig-500 bg-orange-50/70 ring-1 ring-sig-500' : 'border-slate-200 bg-slate-50 hover:bg-white'}">
                <p class="font-bold text-xs sm:text-sm text-slate-900">${esc(m.name)}</p>
                <p class="text-[11px] text-slate-500">${esc(m.desc)}</p>
            </button>
        `).join('');
    }

    window.selectPaymentMethod = function (id) {
        selectedPayment = id;
        renderPaymentOptions();
    };

    window.refreshShipping = async function () {
        const items = window.cart || [];
        if (items.length === 0) return;
        const city = document.getElementById('co-city')?.value || 'Kota Bengkulu';
        if (!window.IS_BACKEND_ACTIVE) {
            shippingOptions = [{ id: 'wa-confirm', courier: 'Admin AMERTA', service: 'COD Bengkulu (Gratis) / Konfirmasi Ongkir via WA', cost: 0, etd: 'Konfirmasi Admin' }];
            selectedShippingId = 'wa-confirm';
            const badge = document.getElementById('co-weight-badge');
            if (badge) badge.textContent = 'Mode Statis (GitHub Pages)';
            renderShippingOptions();
            updateCheckoutSummary();
            return;
        }
        const res = await fetch('/api/shipping', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                destinationCity: city,
                items: items.map(it => ({ productId: it.id, qty: it.qty }))
            })
        });
        const data = await res.json();
        shippingOptions = data.options || [];
        if (!shippingOptions.find(o => o.id === selectedShippingId)) {
            selectedShippingId = shippingOptions[0]?.id || '';
        }
        const badge = document.getElementById('co-weight-badge');
        if (badge) badge.textContent = `Berat: ${data.totalWeightGrams}g (${data.kg} kg)`;
        renderShippingOptions();
        updateCheckoutSummary();
    };

    function renderShippingOptions() {
        const el = document.getElementById('shipping-options');
        if (!el) return;
        el.innerHTML = shippingOptions.map(o => `
            <button type="button" onclick="selectShippingOption('${o.id}')" class="w-full text-left p-3.5 rounded-xl border flex items-center justify-between gap-3 transition-all ${selectedShippingId === o.id ? 'border-sig-500 bg-orange-50/70 ring-1 ring-sig-500' : 'border-slate-200 bg-slate-50 hover:bg-white'}">
                <div>
                    <p class="font-bold text-sm text-slate-900">${esc(o.service)}</p>
                    <p class="text-xs text-slate-500">Estimasi tiba: ${esc(o.etd)}</p>
                </div>
                <span class="font-heading font-bold text-sm ${o.cost === 0 ? 'text-emerald-600' : 'text-slate-900'}">${o.cost === 0 ? 'GRATIS' : rp(o.cost)}</span>
            </button>
        `).join('');
    }

    window.selectShippingOption = function (id) {
        selectedShippingId = id;
        renderShippingOptions();
        updateCheckoutSummary();
    };

    function updateCheckoutSummary() {
        const items = window.cart || [];
        const subtotal = items.reduce((s, it) => {
            const p = (window.products || []).find(x => x.id === it.id) || it;
            return s + (Number(p.price || 0) * it.qty);
        }, 0);
        const ship = shippingOptions.find(o => o.id === selectedShippingId);
        const shipCost = ship ? ship.cost : 0;
        document.getElementById('sum-subtotal').textContent = rp(subtotal);
        document.getElementById('sum-shipping').textContent = shipCost === 0 ? 'GRATIS' : rp(shipCost);
        document.getElementById('sum-total').textContent = rp(subtotal + shipCost);
    }

    window.submitOnlineOrder = async function () {
        const customerName = document.getElementById('co-name').value.trim();
        const customerPhone = document.getElementById('co-phone').value.trim();
        const customerAddress = document.getElementById('co-address').value.trim();
        const destinationCity = document.getElementById('co-city').value;
        const privacyConsent = document.getElementById('co-privacy')?.checked !== false;
        const optInPromo = Boolean(document.getElementById('co-optin')?.checked);
        const items = (window.cart || []).map(it => ({ productId: it.id, qty: it.qty }));

        if (!customerName || !customerPhone || !customerAddress) {
            return notify('Lengkapi Nama, No. WhatsApp, dan Alamat lengkap dulu');
        }
        if (!privacyConsent) {
            return notify('Harap centang persetujuan Kebijakan Privasi terlebih dahulu');
        }
        if (items.length === 0) return notify('Keranjang belanja masih kosong');
        if (!window.IS_BACKEND_ACTIVE) {
            const msg = `Halo AMERTA ROBOTECH, saya ingin memesan:\n${items.map((it, i) => {
                const p = (window.products || []).find(x => x.id === it.productId) || {};
                return `${i + 1}. ${p.name || 'Produk'} x${it.qty}`;
            }).join('\n')}\n\n*Nama:* ${customerName}\n*No WA:* ${customerPhone}\n*Kota:* ${destinationCity}\n*Alamat:* ${customerAddress}`;
            if (typeof window.openDirectWhatsApp === 'function') window.openDirectWhatsApp(msg);
            return;
        }

        const btn = document.getElementById('place-order-btn');
        btn.disabled = true;
        try {
            const res = await fetch('/api/orders', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    customerName, customerPhone, customerAddress, destinationCity,
                    shippingId: selectedShippingId, paymentMethod: selectedPayment, items,
                    privacyConsent, optInPromo
                })
            });
            const data = await res.json();
            if (!res.ok) return notify(data.error || 'Gagal membuat pesanan');

            window.cart.length = 0;
            if (typeof window.updateCartUI === 'function') window.updateCartUI();
            activeInvoice = data.order.invoice;
            if (typeof window.refreshLiveCatalog === 'function') await window.refreshLiveCatalog();
            notify(`Pesanan ${data.order.invoice} berhasil dibuat!`);
            window.navigateTo('orders');
        } finally {
            btn.disabled = false;
        }
    };

    // ==================== PESANAN SAYA & LACAK RESI ====================
    window.searchOrderByInvoice = function () {
        const q = document.getElementById('order-search')?.value.trim() || '';
        if (!q) {
            activeInvoice = null;
        }
        window.loadOrders();
    };

    window.resetOrderSearch = function () {
        activeInvoice = null;
        const input = document.getElementById('order-search');
        if (input) input.value = '';
        window.loadOrders();
    };

    window.loadOrders = async function () {
        const detailEl = document.getElementById('active-order-detail');
        const listEl = document.getElementById('orders-list');
        if (!window.IS_BACKEND_ACTIVE) {
            detailEl?.classList.add('hidden');
            if (listEl) {
                listEl.innerHTML = `<div class="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center space-y-2"><p class="font-heading font-bold text-slate-900">Fitur Lacak Pesanan Memerlukan Server Node.js</p><p class="text-xs text-slate-600">Anda sedang membuka versi statis GitHub Pages. Untuk fitur transaksi online &amp; pelacakan resi otomatis, deploy repo ini ke Render/Railway atau jalankan <code>npm start</code> secara lokal.</p></div>`;
            }
            return;
        }

        const q = document.getElementById('order-search')?.value.trim() || '';
        const queryKey = q || activeInvoice || '';

        if (!queryKey) {
            detailEl?.classList.add('hidden');
            if (listEl) {
                listEl.innerHTML = `
                    <div class="bg-white border border-slate-200 rounded-2xl p-8 sm:p-10 text-center space-y-3">
                        <div class="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                            <i data-lucide="package-search" class="w-6 h-6"></i>
                        </div>
                        <div class="space-y-1 max-w-md mx-auto">
                            <p class="font-heading font-bold text-base sm:text-lg text-slate-900">Masukkan Nomor Invoice untuk Melacak Pesanan</p>
                            <p class="text-xs sm:text-sm text-slate-500 leading-relaxed">
                                Ketik <strong>Nomor Invoice</strong> (contoh: <code class="font-mono-tech bg-slate-100 px-1.5 py-0.5 rounded text-slate-800">AMR-2026-1001</code>) atau <strong>Nomor Resi</strong> pada kolom di atas, lalu tekan tombol <strong>Lacak</strong> untuk menampilkan detail pembayaran, status pengemasan, dan pengiriman Anda.
                            </p>
                        </div>
                    </div>
                `;
            }
            if (window.lucide) lucide.createIcons();
            return;
        }

        const res = await fetch(`/api/orders?q=${encodeURIComponent(queryKey)}`);
        const data = await res.json();
        const orders = data.orders || [];
        const qUpper = queryKey.toUpperCase();
        const found = orders.find(o => o.invoice.toUpperCase() === qUpper)
            || orders.find(o => (o.trackingNumber || '').toUpperCase() === qUpper)
            || orders[0];

        if (!found) {
            detailEl?.classList.add('hidden');
            if (listEl) {
                listEl.innerHTML = `
                    <div class="bg-white border border-rose-200 rounded-2xl p-8 text-center space-y-2.5">
                        <p class="font-heading font-bold text-base text-slate-900">Pesanan "${esc(queryKey)}" Tidak Ditemukan</p>
                        <p class="text-xs sm:text-sm text-slate-500">Pastikan Nomor Invoice (mis. <code class="font-mono-tech">AMR-2026-1001</code>) atau Nomor Resi yang Anda masukkan sudah benar.</p>
                        <button onclick="resetOrderSearch()" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Bersihkan Pencarian</button>
                    </div>
                `;
            }
            return;
        }

        renderOrderDetail(found);
        if (listEl) {
            listEl.innerHTML = `
                <div class="flex justify-end">
                    <button onclick="resetOrderSearch()" class="text-xs font-bold text-slate-500 hover:text-sig-600">← Lacak Invoice Lain</button>
                </div>
            `;
        }
        if (window.lucide) lucide.createIcons();
    };

    window.openOrderDetail = async function (invoice) {
        activeInvoice = invoice;
        const res = await fetch(`/api/orders/${invoice}`);
        const data = await res.json();
        if (data.order) renderOrderDetail(data.order);
        window.loadOrders();
    };

    function renderOrderDetail(o) {
        activeInvoice = o.invoice;
        const meta = STATUS_META[o.status] || STATUS_META.MENUNGGU_BAYAR;
        const steps = ['Belum Bayar', 'Dikemas', 'Dikirim', 'Selesai'];
        const wrap = document.getElementById('active-order-detail');
        if (!wrap) return;
        wrap.classList.remove('hidden');

        wrap.innerHTML = `
            <div class="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-md">
                <div class="hero-futuristic text-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                        <span class="font-mono-tech text-[11px] text-sky-300 uppercase">Detail Pesanan</span>
                        <h2 class="font-heading font-bold text-xl sm:text-2xl">${esc(o.invoice)}</h2>
                    </div>
                    <span class="self-start sm:self-auto px-3 py-1 rounded-full text-xs font-bold border ${meta.cls}">${meta.label}</span>
                </div>

                <div class="px-5 sm:px-6 py-5 border-b border-slate-100 bg-slate-50/70">
                    <div class="grid grid-cols-4 gap-2 text-center">
                        ${steps.map((st, idx) => {
                            const done = meta.step >= idx;
                            return `
                                <div class="flex flex-col items-center gap-1.5">
                                    <div class="w-8 h-8 rounded-full font-mono-tech text-xs font-bold flex items-center justify-center ${done ? 'bg-sig-500 text-white shadow-sm' : 'bg-slate-200 text-slate-500'}">${done ? '✓' : idx + 1}</div>
                                    <span class="text-[11px] font-bold ${done ? 'text-slate-900' : 'text-slate-400'}">${st}</span>
                                </div>
                            `;
                        }).join('')}
                    </div>
                </div>

                <div class="p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <div class="lg:col-span-6 space-y-4">
                        ${o.status === 'MENUNGGU_BAYAR' ? (o.midtransRedirectUrl || window.PAYMENT_MODE === 'midtrans' ? `
                            <div class="rounded-2xl bg-blue-50/90 border border-blue-200 p-4 space-y-3">
                                <div class="flex items-center justify-between gap-2">
                                    <p class="font-heading font-bold text-sm text-slate-900">Pembayaran Otomatis — Midtrans</p>
                                    <span class="font-mono-tech text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">Nominal Terkunci</span>
                                </div>
                                <p class="text-xs text-slate-600 leading-relaxed">
                                    Total tagihan <strong class="text-slate-900">${rp(o.total)}</strong> sudah terisi otomatis di halaman pembayaran Midtrans (QRIS, Virtual Account BRI/BNI/Mandiri/BCA, atau E-Wallet). Status pesanan berubah otomatis menjadi <em>Sedang Dikemas</em> setelah Anda membayar.
                                </p>
                                <button onclick="payWithMidtrans('${o.invoice}', '${esc(o.midtransRedirectUrl || '')}')" class="btn-orange w-full py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2">
                                    <i data-lucide="credit-card" class="w-4 h-4"></i>
                                    <span>Bayar Sekarang (${rp(o.total)})</span>
                                </button>
                            </div>
                        ` : `
                            <div class="rounded-2xl bg-amber-50/80 border border-amber-200 p-4 space-y-3">
                                <p class="font-heading font-bold text-sm text-amber-900">Selesaikan Pembayaran — ${esc(o.paymentLabel || o.paymentMethod)}</p>
                                ${o.paymentMethod === 'QRIS' ? `
                                    <div class="bg-white p-4 rounded-xl border border-amber-200 flex flex-col items-center gap-2">
                                        <svg viewBox="0 0 100 100" class="w-36 h-36 text-obsidian-950" aria-label="QRIS Sandbox">
                                            <rect width="100" height="100" fill="#fff"/>
                                            <rect x="6" y="6" width="24" height="24" fill="none" stroke="currentColor" stroke-width="6"/><rect x="14" y="14" width="8" height="8" fill="currentColor"/>
                                            <rect x="70" y="6" width="24" height="24" fill="none" stroke="currentColor" stroke-width="6"/><rect x="78" y="14" width="8" height="8" fill="currentColor"/>
                                            <rect x="6" y="70" width="24" height="24" fill="none" stroke="currentColor" stroke-width="6"/><rect x="14" y="78" width="8" height="8" fill="currentColor"/>
                                            <path d="M40 10h8v8h-8zm14 0h8v14h-8zM40 28h18v8H40zm-28 14h16v8H12zm24 0h10v16H36zm18 0h16v8H54zm22 0h16v14H76zM42 66h16v10H42zm22 4h12v18H64zm18 6h10v16H82zM40 82h16v10H40z" fill="currentColor"/>
                                        </svg>
                                        <span class="font-mono-tech text-[11px] text-slate-500">QRIS Sandbox AMERTA ROBOTECH</span>
                                    </div>
                                ` : `
                                    <div class="bg-white p-3.5 rounded-xl border border-amber-200 flex items-center justify-between gap-2">
                                        <span class="font-mono-tech font-bold text-base text-slate-900">${esc(o.paymentCode)}</span>
                                        <button onclick="navigator.clipboard?.writeText('${esc(o.paymentCode)}'); showToast('Kode disalin!')" class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold">Salin</button>
                                    </div>
                                `}
                                <button onclick="simulatePayOrder('${o.invoice}')" class="btn-orange w-full py-3 rounded-xl font-bold text-sm">
                                    ✓ Simulasikan Bayar Berhasil (Mode Sandbox)
                                </button>
                            </div>
                        `) : ''}

                        ${o.trackingNumber ? `
                            <div class="rounded-2xl bg-indigo-50 border border-indigo-200 p-4 flex items-center justify-between gap-3">
                                <div>
                                    <p class="font-mono-tech text-[11px] font-bold uppercase text-indigo-600">No. Resi Pengiriman (${esc(o.shippingCourier)})</p>
                                    <p class="font-mono-tech font-bold text-base text-slate-900 mt-0.5">${esc(o.trackingNumber)}</p>
                                </div>
                                <button onclick="navigator.clipboard?.writeText('${esc(o.trackingNumber)}'); showToast('Resi disalin!')" class="px-3 py-1.5 rounded-lg bg-white border border-indigo-200 text-xs font-bold text-indigo-700">Salin Resi</button>
                            </div>
                        ` : ''}

                        ${o.status === 'DIKIRIM' ? `
                            <button onclick="confirmReceivedOrder('${o.invoice}')" class="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm">
                                ✓ Pesanan Sudah Diterima
                            </button>
                        ` : ''}

                        <div class="text-xs text-slate-600 space-y-1 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                            <p><strong class="text-slate-900">Penerima:</strong> ${esc(o.customerName)} (${esc(o.customerPhone)})</p>
                            <p><strong class="text-slate-900">Alamat:</strong> ${esc(o.customerAddress)}, ${esc(o.destinationCity)}</p>
                            <p><strong class="text-slate-900">Pengiriman:</strong> ${esc(o.shippingService)}</p>
                        </div>
                    </div>

                    <div class="lg:col-span-6 space-y-3">
                        <p class="font-heading font-bold text-sm text-slate-900">Rincian Item</p>
                        <div class="space-y-2">
                            ${o.items.map(it => `
                                <div class="flex justify-between text-xs sm:text-sm py-2 border-b border-slate-100">
                                    <span>${esc(it.name)} <strong class="text-slate-500">× ${it.qty}</strong></span>
                                    <span class="font-bold text-slate-900">${rp(it.lineTotal)}</span>
                                </div>
                            `).join('')}
                        </div>
                        <div class="space-y-1 text-sm pt-2">
                            <div class="flex justify-between text-slate-600"><span>Subtotal</span><span>${rp(o.subtotal)}</span></div>
                            <div class="flex justify-between text-slate-600"><span>Ongkir</span><span>${o.shippingCost === 0 ? 'GRATIS' : rp(o.shippingCost)}</span></div>
                            <div class="flex justify-between font-heading font-extrabold text-lg text-sig-600 pt-2 border-t border-slate-200">
                                <span>Total</span><span>${rp(o.total)}</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }

    window.payWithMidtrans = async function (invoice, existingUrl) {
        if (existingUrl) {
            window.open(existingUrl, '_blank', 'noopener');
            return;
        }
        const res = await fetch(`/api/orders/${invoice}/midtrans-token`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok || !data.redirect_url) return notify(data.error || 'Gagal membuka pembayaran Midtrans');
        window.open(data.redirect_url, '_blank', 'noopener');
    };

    window.simulatePayOrder = async function (invoice) {
        const res = await fetch(`/api/orders/${invoice}/simulate-pay`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'Gagal simulasi bayar');
        notify('Pembayaran terverifikasi! Status berubah ke Sedang Dikemas.');
        renderOrderDetail(data.order);
        window.loadOrders();
    };

    window.confirmReceivedOrder = async function (invoice) {
        const res = await fetch(`/api/orders/${invoice}/confirm`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'Gagal konfirmasi');
        notify('Terima kasih! Pesanan selesai.');
        renderOrderDetail(data.order);
        window.loadOrders();
    };

    // ==================== DASHBOARD ADMIN & RBAC ====================
    function applyAdminRoleUI(auth) {
        currentAdminAuth = auth;
        const badge = document.getElementById('admin-role-badge');
        const gate = document.getElementById('admin-auth-gate');
        const ws = document.getElementById('admin-workspace');
        const logoutBtn = document.getElementById('admin-logout-btn');

        if (!auth) {
            if (badge) {
                badge.textContent = 'Belum Login';
                badge.className = 'font-mono-tech text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200';
            }
            gate?.classList.remove('hidden');
            ws?.classList.add('hidden');
            logoutBtn?.classList.add('hidden');
            return;
        }

        const roleStyles = {
            OWNER: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            FINANCE: 'bg-blue-50 text-blue-700 border-blue-200',
            OPS: 'bg-amber-50 text-amber-700 border-amber-200',
            MARKETING: 'bg-purple-50 text-purple-700 border-purple-200'
        };
        if (badge) {
            badge.textContent = `Role: ${auth.label}`;
            badge.className = `font-mono-tech text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${roleStyles[auth.role] || 'bg-slate-100 text-slate-700'}`;
        }
        gate?.classList.add('hidden');
        ws?.classList.remove('hidden');
        logoutBtn?.classList.remove('hidden');

        // Tampilkan hanya tab yang diizinkan oleh role
        document.querySelectorAll('.admin-tab-btn').forEach(b => {
            const allowed = auth.tabs.includes(b.dataset.admintab);
            b.classList.toggle('hidden', !allowed);
        });

        if (!auth.tabs.includes(activeAdminTab)) {
            activeAdminTab = auth.tabs[0] || 'orders';
        }
        window.refreshStorageStatus();
        window.showAdminTab(activeAdminTab);
    }

    window.refreshStorageStatus = async function () {
        if (!currentAdminAuth) return;
        try {
            const res = await fetch('/api/admin/storage', { headers: { 'x-admin-pin': getAdminPin() } });
            if (!res.ok) return;
            const st = await res.json();
            applyStorageStatusUI(st);
        } catch {}
    };

    function applyStorageStatusUI(st) {
        if (!st) return;
        const headerBadge = document.getElementById('admin-storage-badge');
        const modeBadge = document.getElementById('storage-mode-badge');
        const desc = document.getElementById('storage-mode-desc');
        const migBtn = document.getElementById('migrate-supabase-btn');

        const isPerm = Boolean(st.persistent);
        const cls = st.mode === 'supabase'
            ? 'font-mono-tech text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200'
            : st.mode === 'supabase-error'
                ? 'font-mono-tech text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200'
                : 'font-mono-tech text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200';

        if (headerBadge) {
            headerBadge.textContent = st.label || st.mode;
            headerBadge.className = cls;
            headerBadge.classList.remove('hidden');
        }
        if (modeBadge) {
            modeBadge.textContent = st.label || st.mode;
            modeBadge.className = cls;
        }
        if (desc) {
            if (st.mode === 'supabase') {
                desc.textContent = 'Database PostgreSQL Supabase aktif. Seluruh produk, stok, pesanan, keuangan, dan CRM tersimpan permanen di cloud.';
            } else if (st.mode === 'supabase-error') {
                desc.textContent = `Environment Supabase terdeteksi, tetapi tabel belum siap (${st.lastError || 'jalankan supabase/schema.sql di SQL Editor Supabase'}).`;
            } else if (st.mode === 'vercel-tmp') {
                desc.textContent = 'Mode sementara (/tmp Vercel). Tambahkan SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY di Vercel agar data tersimpan permanen 100%.';
            } else {
                desc.textContent = 'Mode JSON Lokal (data/*.json). Untuk cloud permanen, isi SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY.';
            }
        }
        if (migBtn) {
            const canMigrate = Boolean(st.supabaseReady && currentAdminAuth?.perms?.includes('settings:write'));
            migBtn.classList.toggle('hidden', !canMigrate);
        }
        void isPerm;
    }

    window.migrateToSupabase = async function () {
        const btn = document.getElementById('migrate-supabase-btn');
        if (btn) { btn.disabled = true; btn.textContent = 'Memigrasi...'; }
        try {
            const res = await fetch('/api/admin/storage/migrate', {
                method: 'POST',
                headers: { 'x-admin-pin': getAdminPin() }
            });
            const data = await res.json();
            if (!res.ok) return notify(data.error || 'Migrasi gagal');
            const c = data.counts || {};
            notify(`Migrasi ke Supabase sukses! (${c.products || 0} produk, ${c.orders || 0} order, ${c.finance || 0} kas, ${c.customers || 0} CRM)`);
            if (data.storage) applyStorageStatusUI(data.storage);
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = 'Migrasi Data Awal ke Supabase'; }
        }
    };

    window.loginAdminRole = async function (silent = false) {
        if (!window.IS_BACKEND_ACTIVE) {
            applyAdminRoleUI(null);
            const gate = document.getElementById('admin-auth-gate');
            if (gate) {
                gate.innerHTML = `<div class="p-4 space-y-2"><p class="font-heading font-bold text-lg text-slate-900">Dashboard Admin Memerlukan Server Node.js</p><p class="text-xs sm:text-sm text-slate-600">GitHub Pages hanya menjalankan file statis, sehingga API Admin (Update Produk/Stok, Keuangan &amp; CRM) tidak aktif di <code>github.io</code>. Jalankan <code>npm start</code> secara lokal atau deploy repository ini ke Render / Railway untuk mengaktifkan panel Admin penuh.</p></div>`;
            }
            if (!silent) notify('Panel Admin memerlukan server Node.js (npm start / Render)');
            return;
        }
        const input = document.getElementById('admin-pin');
        const pin = (input?.value.trim() || sessionStorage.getItem(ADMIN_PIN_SESSION_KEY) || '');
        if (!pin) {
            applyAdminRoleUI(null);
            if (!silent) notify('Masukkan PIN Role terlebih dahulu');
            return;
        }
        const res = await fetch('/api/admin/whoami', { headers: { 'x-admin-pin': pin } });
        const data = await res.json();
        if (!res.ok) {
            sessionStorage.removeItem(ADMIN_PIN_SESSION_KEY);
            applyAdminRoleUI(null);
            if (!silent) notify(data.error || 'PIN Admin tidak valid');
            return;
        }
        sessionStorage.setItem(ADMIN_PIN_SESSION_KEY, pin);
        if (input && !input.value) input.value = pin;
        if (!silent) notify(`Berhasil masuk sebagai ${data.label}`);
        applyAdminRoleUI(data);
    };

    window.logoutAdminRole = function () {
        sessionStorage.removeItem(ADMIN_PIN_SESSION_KEY);
        const input = document.getElementById('admin-pin');
        if (input) input.value = '';
        applyAdminRoleUI(null);
        notify('Keluar dari sesi role admin');
    };

    window.showAdminTab = function (tab) {
        if (currentAdminAuth && !currentAdminAuth.tabs.includes(tab)) {
            return notify(`Role ${currentAdminAuth.label} tidak memiliki akses ke tab ini`);
        }
        activeAdminTab = tab;
        document.querySelectorAll('.admin-panel').forEach(p => p.classList.add('hidden'));
        document.getElementById(`admin-panel-${tab}`)?.classList.remove('hidden');
        document.querySelectorAll('.admin-tab-btn').forEach(b => {
            const hidden = b.classList.contains('hidden');
            const active = b.dataset.admintab === tab;
            b.className = (active
                ? 'admin-tab-btn px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-obsidian-900 text-white'
                : 'admin-tab-btn px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50')
                + (hidden ? ' hidden' : '');
        });
        window.refreshActiveAdminTab();
    };

    window.refreshActiveAdminTab = function () {
        if (!currentAdminAuth) return window.loginAdminRole(true);
        if (activeAdminTab === 'orders') loadAdminOrders();
        if (activeAdminTab === 'products') loadAdminProducts();
        if (activeAdminTab === 'finance') loadAdminFinance();
        if (activeAdminTab === 'crm') loadAdminCrm();
    };

    async function loadAdminOrders() {
        const res = await fetch('/api/orders');
        const data = await res.json();
        const orders = data.orders || [];

        const paid = orders.filter(o => ['DIKEMAS', 'DIKIRIM', 'SELESAI'].includes(o.status));
        const omzet = paid.reduce((s, o) => s + o.total, 0);
        const toPack = orders.filter(o => o.status === 'DIKEMAS').length;
        const shipped = orders.filter(o => o.status === 'DIKIRIM').length;

        document.getElementById('admin-stats').innerHTML = `
            <div class="bg-white border border-slate-200 rounded-2xl p-4"><p class="text-xs text-slate-500">Total Pesanan</p><p class="font-heading font-bold text-2xl text-slate-900 mt-1">${orders.length}</p></div>
            <div class="bg-white border border-slate-200 rounded-2xl p-4"><p class="text-xs text-slate-500">Omzet Terbayar</p><p class="font-heading font-bold text-2xl text-emerald-600 mt-1">${rp(omzet)}</p></div>
            <div class="bg-white border border-slate-200 rounded-2xl p-4"><p class="text-xs text-slate-500">Perlu Dikemas</p><p class="font-heading font-bold text-2xl text-blue-600 mt-1">${toPack}</p></div>
            <div class="bg-white border border-slate-200 rounded-2xl p-4"><p class="text-xs text-slate-500">Sedang Dikirim</p><p class="font-heading font-bold text-2xl text-sig-600 mt-1">${shipped}</p></div>
        `;

        document.getElementById('admin-orders-list').innerHTML = orders.map(o => {
            const m = STATUS_META[o.status] || STATUS_META.MENUNGGU_BAYAR;
            return `
                <div class="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
                    <div class="flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div>
                            <div class="flex items-center gap-2">
                                <span class="font-mono-tech font-bold text-base text-slate-900">${esc(o.invoice)}</span>
                                <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${m.cls}">${m.label}</span>
                            </div>
                            <p class="text-xs text-slate-600 mt-1">${esc(o.customerName)} (${esc(o.customerPhone)}) — ${esc(o.customerAddress)}, ${esc(o.destinationCity)}</p>
                            <p class="text-xs text-slate-500 mt-0.5">${o.items.map(i => `${esc(i.name)} ×${i.qty}`).join(', ')} • <strong>${rp(o.total)}</strong></p>
                        </div>
                        <div class="flex flex-wrap items-center gap-2">
                            <input id="resi-${o.invoice}" type="text" value="${esc(o.trackingNumber || '')}" placeholder="No. Resi (mis. JNE12345)" class="field-light w-44 py-2 text-xs font-mono-tech bg-slate-50">
                            <button onclick="adminUpdateOrder('${o.invoice}', 'DIKEMAS')" class="px-3 py-2 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold">Dikemas</button>
                            <button onclick="adminUpdateOrder('${o.invoice}', 'DIKIRIM')" class="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold">Kirim + Resi</button>
                            <button onclick="adminUpdateOrder('${o.invoice}', 'SELESAI')" class="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Selesai</button>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    }

    window.adminUpdateOrder = async function (invoice, status) {
        const trackingNumber = document.getElementById(`resi-${invoice}`)?.value.trim() || '';
        const res = await fetch(`/api/admin/orders/${invoice}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'x-admin-pin': getAdminPin() },
            body: JSON.stringify({ status, trackingNumber })
        });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'Gagal update status');
        notify(`${invoice} → ${STATUS_META[status]?.label || status}`);
        loadAdminOrders();
    };

    // ==================== ADMIN: KELOLA PRODUK & STOK ====================
    async function loadAdminProducts() {
        if (typeof window.refreshLiveCatalog === 'function') await window.refreshLiveCatalog();
        const list = window.products || [];
        const wrap = document.getElementById('admin-products-list');
        if (!wrap) return;
        if (!list.length) {
            wrap.innerHTML = `<div class="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">Belum ada produk. Klik "+ Tambah Produk Baru".</div>`;
            return;
        }
        wrap.innerHTML = list.map(p => {
            const stockBadge = p.stock <= 0
                ? 'bg-rose-50 text-rose-700 border-rose-200'
                : p.stock <= 5
                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200';
            return `
                <div class="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div class="flex items-center gap-3.5 min-w-0">
                        <img src="${esc(p.image)}" alt="${esc(p.name)}" class="w-16 h-16 rounded-xl object-cover bg-slate-100 border border-slate-200 shrink-0">
                        <div class="min-w-0">
                            <div class="flex flex-wrap items-center gap-2">
                                <span class="font-mono-tech text-[10px] font-bold px-2 py-0.5 rounded bg-obsidian-900 text-white">${esc(p.levelCode)}</span>
                                <span class="font-mono-tech text-[10px] font-bold px-2 py-0.5 rounded-full border ${stockBadge}">Stok: ${p.stock ?? 0}</span>
                                <span class="text-[11px] text-slate-400">${esc(p.category)} • ${p.weightGrams || 350}g</span>
                            </div>
                            <p class="font-heading font-bold text-sm sm:text-base text-slate-900 truncate mt-1">${esc(p.name)}</p>
                            ${p.costPrice ? `<p class="text-[11px] text-slate-500">Modal/HPP: ${rp(p.costPrice)} • Estimasi Margin: <strong class="text-emerald-600">${rp(p.price - p.costPrice)}</strong></p>` : ''}
                        </div>
                    </div>
                    <div class="flex flex-wrap items-end gap-2">
                        <div>
                            <label class="block text-[10px] font-bold text-slate-500 mb-0.5">Harga Jual (Rp)</label>
                            <input id="qp-price-${p.id}" type="number" min="0" value="${p.price}" class="field-light w-32 py-1.5 text-xs font-mono-tech bg-slate-50">
                        </div>
                        <div>
                            <label class="block text-[10px] font-bold text-slate-500 mb-0.5">Harga Coret</label>
                            <input id="qp-orig-${p.id}" type="number" min="0" value="${p.originalPrice || ''}" placeholder="-" class="field-light w-28 py-1.5 text-xs font-mono-tech bg-slate-50">
                        </div>
                        <div>
                            <label class="block text-[10px] font-bold text-slate-500 mb-0.5">Stok</label>
                            <input id="qp-stock-${p.id}" type="number" min="0" value="${p.stock ?? 0}" class="field-light w-20 py-1.5 text-xs font-mono-tech bg-slate-50">
                        </div>
                        <button onclick="quickSaveProduct(${p.id})" class="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold">Simpan</button>
                        <button onclick="openAdminProductModal(${p.id})" class="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">Edit</button>
                        <button onclick="deleteAdminProduct(${p.id})" class="px-3 py-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold">Hapus</button>
                    </div>
                </div>
            `;
        }).join('');
    }

    window.quickSaveProduct = async function (id) {
        const price = Number(document.getElementById(`qp-price-${id}`).value);
        const origVal = document.getElementById(`qp-orig-${id}`).value.trim();
        const stock = Number(document.getElementById(`qp-stock-${id}`).value);
        const res = await fetch(`/api/admin/products/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'x-admin-pin': getAdminPin() },
            body: JSON.stringify({ price, originalPrice: origVal === '' ? 0 : Number(origVal), stock })
        });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'Gagal memperbarui produk');
        notify(`Produk "${data.product.name}" diperbarui!`);
        await loadAdminProducts();
    };

    window.openAdminProductModal = function (id = null) {
        const modal = document.getElementById('admin-product-modal');
        const prod = id ? (window.products || []).find(p => p.id === id) : null;
        document.getElementById('apm-title').textContent = prod ? `Edit Produk: ${prod.name}` : 'Tambah Produk Baru';
        document.getElementById('apm-id').value = prod ? prod.id : '';
        document.getElementById('apm-name').value = prod ? prod.name : '';
        document.getElementById('apm-category').value = prod ? prod.category : 'Expansion Pack';
        document.getElementById('apm-level').value = prod ? prod.levelCode : '';
        document.getElementById('apm-price').value = prod ? prod.price : '';
        document.getElementById('apm-orig-price').value = prod?.originalPrice || '';
        document.getElementById('apm-cost-price').value = prod?.costPrice || '';
        document.getElementById('apm-stock').value = prod ? (prod.stock ?? 0) : 10;
        document.getElementById('apm-weight').value = prod ? (prod.weightGrams || 350) : 350;
        document.getElementById('apm-image').value = prod ? prod.image : '';
        document.getElementById('apm-desc').value = prod ? prod.shortDesc : '';
        document.getElementById('apm-specs').value = prod?.specs ? prod.specs.join('\n') : '';
        modal.classList.remove('hidden');
        modal.classList.add('flex');
    };

    window.closeAdminProductModal = function () {
        const modal = document.getElementById('admin-product-modal');
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    };

    window.saveAdminProductModal = async function () {
        const id = document.getElementById('apm-id').value.trim();
        const payload = {
            name: document.getElementById('apm-name').value.trim(),
            category: document.getElementById('apm-category').value.trim(),
            levelCode: document.getElementById('apm-level').value.trim(),
            price: Number(document.getElementById('apm-price').value),
            originalPrice: document.getElementById('apm-orig-price').value.trim() ? Number(document.getElementById('apm-orig-price').value) : 0,
            costPrice: document.getElementById('apm-cost-price').value.trim() ? Number(document.getElementById('apm-cost-price').value) : '',
            stock: Number(document.getElementById('apm-stock').value),
            weightGrams: Number(document.getElementById('apm-weight').value),
            image: document.getElementById('apm-image').value.trim(),
            shortDesc: document.getElementById('apm-desc').value.trim(),
            specs: document.getElementById('apm-specs').value
        };
        if (!payload.name || !Number.isFinite(payload.price)) return notify('Nama produk dan harga wajib diisi');
        const res = await fetch(id ? `/api/admin/products/${id}` : '/api/admin/products', {
            method: id ? 'PATCH' : 'POST',
            headers: { 'Content-Type': 'application/json', 'x-admin-pin': getAdminPin() },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'Gagal menyimpan produk');
        window.closeAdminProductModal();
        notify(id ? 'Detail produk berhasil diperbarui!' : 'Produk baru berhasil ditambahkan!');
        await loadAdminProducts();
    };

    window.deleteAdminProduct = async function (id) {
        const prod = (window.products || []).find(p => p.id === id);
        if (!confirm(`Hapus produk "${prod?.name || id}" dari katalog toko?`)) return;
        const res = await fetch(`/api/admin/products/${id}`, {
            method: 'DELETE',
            headers: { 'x-admin-pin': getAdminPin() }
        });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'Gagal menghapus produk');
        notify('Produk berhasil dihapus');
        await loadAdminProducts();
    };

    // ==================== ADMIN: KEUANGAN & GOOGLE SHEETS ====================
    async function loadAdminFinance() {
        const dateInput = document.getElementById('fin-date');
        if (dateInput && !dateInput.value) dateInput.value = new Date().toISOString().slice(0, 10);

        const res = await fetch('/api/admin/finance', { headers: { 'x-admin-pin': getAdminPin() } });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'PIN Admin salah — gagal memuat keuangan');
        financeCache = data;
        const s = data.summary || {};

        document.getElementById('finance-stats').innerHTML = `
            <div class="bg-white border border-slate-200 rounded-2xl p-4">
                <p class="text-xs text-slate-500">Pemasukan Pesanan (Lunas)</p>
                <p class="font-heading font-bold text-2xl text-emerald-600 mt-1">${rp(s.paidRevenue)}</p>
                <p class="text-[11px] text-slate-400 mt-0.5">${s.paidOrdersCount || 0} order • Pending: ${rp(s.pendingRevenue)}</p>
            </div>
            <div class="bg-white border border-slate-200 rounded-2xl p-4">
                <p class="text-xs text-slate-500">Pemasukan Manual / Offline</p>
                <p class="font-heading font-bold text-2xl text-blue-600 mt-1">${rp(s.manualIncome)}</p>
                <p class="text-[11px] text-slate-400 mt-0.5">Total Ongkir Terbayar: ${rp(s.totalShipping)}</p>
            </div>
            <div class="bg-white border border-slate-200 rounded-2xl p-4">
                <p class="text-xs text-slate-500">Total Pengeluaran</p>
                <p class="font-heading font-bold text-2xl text-rose-600 mt-1">${rp(s.totalExpense)}</p>
                <p class="text-[11px] text-slate-400 mt-0.5">Komponen, PCB, operasional</p>
            </div>
            <div class="bg-white border border-slate-200 rounded-2xl p-4">
                <p class="text-xs text-slate-500">Arus Kas Bersih (Saldo)</p>
                <p class="font-heading font-bold text-2xl ${(s.netCashflow || 0) >= 0 ? 'text-obsidian-900' : 'text-rose-600'} mt-1">${rp(s.netCashflow)}</p>
                <p class="text-[11px] text-slate-400 mt-0.5">Total Masuk − Pengeluaran</p>
            </div>
        `;

        const sh = data.sheets || {};
        document.getElementById('sheets-webhook-url').value = sh.webhookUrl || '';
        document.getElementById('sheets-autosync').checked = sh.autoSync !== false;
        const badge = document.getElementById('sheets-status-badge');
        if (sh.configured) {
            badge.textContent = sh.autoSync ? 'Terhubung • Auto-Sync Aktif' : 'Terhubung • Manual';
            badge.className = 'font-mono-tech text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200';
        } else {
            badge.textContent = 'Belum terhubung';
            badge.className = 'font-mono-tech text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600';
        }
        document.getElementById('sheets-last-sync').textContent = sh.lastSyncedAt
            ? `Sinkronisasi terakhir: ${new Date(sh.lastSyncedAt).toLocaleString('id-ID')}`
            : 'Sinkronisasi terakhir: belum pernah';
        if (data.storage) applyStorageStatusUI(data.storage);

        renderFinanceLedger();
    }

    window.setFinanceFilter = function (f) {
        financeFilter = f;
        document.querySelectorAll('.fin-filter-btn').forEach(b => {
            const active = b.dataset.finfilter === f;
            b.className = active
                ? 'fin-filter-btn px-3 py-1.5 rounded-lg bg-obsidian-900 text-white'
                : 'fin-filter-btn px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700';
        });
        renderFinanceLedger();
    };

    function renderFinanceLedger() {
        const rows = [];
        for (const o of (financeCache.orders || [])) {
            const isPaid = ['DIKEMAS', 'DIKIRIM', 'SELESAI'].includes(o.status);
            rows.push({
                date: String(o.createdAt || '').slice(0, 10),
                ref: o.invoice,
                type: 'INCOME',
                category: 'Penjualan Web',
                desc: `${o.customerName} — ${(o.items || []).map(i => `${i.name} ×${i.qty}`).join(', ')}`,
                income: isPaid ? o.total : 0,
                expense: 0,
                statusLabel: STATUS_META[o.status]?.label || o.status,
                statusCls: STATUS_META[o.status]?.cls || 'bg-slate-50 text-slate-600 border-slate-200',
                manualId: null
            });
        }
        for (const e of (financeCache.manualEntries || [])) {
            rows.push({
                date: e.date,
                ref: e.id,
                type: e.type,
                category: e.category,
                desc: `${e.description}${e.notes ? ` (${e.notes})` : ''}`,
                income: e.type === 'INCOME' ? e.amount : 0,
                expense: e.type === 'EXPENSE' ? e.amount : 0,
                statusLabel: 'Tercatat',
                statusCls: 'bg-slate-100 text-slate-700 border-slate-200',
                manualId: e.id
            });
        }
        rows.sort((a, b) => String(b.date).localeCompare(String(a.date)));
        const filtered = financeFilter === 'ALL' ? rows : rows.filter(r => r.type === financeFilter);

        const tbody = document.getElementById('finance-ledger-body');
        if (!tbody) return;
        if (!filtered.length) {
            tbody.innerHTML = `<tr><td colspan="8" class="py-8 text-center text-slate-400">Belum ada catatan transaksi.</td></tr>`;
            return;
        }
        tbody.innerHTML = filtered.map(r => `
            <tr class="hover:bg-slate-50/70">
                <td class="py-2.5 pr-3 font-mono-tech text-slate-600 whitespace-nowrap">${esc(r.date)}</td>
                <td class="py-2.5 pr-3 font-mono-tech font-bold text-slate-900 whitespace-nowrap">${esc(r.ref)}</td>
                <td class="py-2.5 pr-3 text-slate-700 whitespace-nowrap">${esc(r.category)}</td>
                <td class="py-2.5 pr-3 text-slate-600 max-w-xs truncate" title="${esc(r.desc)}">${esc(r.desc)}</td>
                <td class="py-2.5 pr-3 text-right font-mono-tech font-bold ${r.income > 0 ? 'text-emerald-600' : 'text-slate-300'} whitespace-nowrap">${r.income > 0 ? rp(r.income) : '-'}</td>
                <td class="py-2.5 pr-3 text-right font-mono-tech font-bold ${r.expense > 0 ? 'text-rose-600' : 'text-slate-300'} whitespace-nowrap">${r.expense > 0 ? rp(r.expense) : '-'}</td>
                <td class="py-2.5 pr-3 whitespace-nowrap"><span class="px-2 py-0.5 rounded-full border text-[10px] font-bold ${r.statusCls}">${esc(r.statusLabel)}</span></td>
                <td class="py-2.5 text-right whitespace-nowrap">
                    ${r.manualId ? `<button onclick="deleteFinanceEntry('${r.manualId}')" class="text-rose-600 hover:underline font-bold">Hapus</button>` : '<span class="text-slate-300">—</span>'}
                </td>
            </tr>
        `).join('');
    }

    window.addFinanceEntry = async function () {
        const payload = {
            date: document.getElementById('fin-date').value,
            type: document.getElementById('fin-type').value,
            category: document.getElementById('fin-category').value.trim(),
            description: document.getElementById('fin-desc').value.trim(),
            amount: Number(document.getElementById('fin-amount').value),
            paymentMethod: document.getElementById('fin-method').value.trim(),
            notes: document.getElementById('fin-notes').value.trim()
        };
        if (!payload.description || !payload.amount || payload.amount <= 0) {
            return notify('Keterangan dan nominal (> 0) wajib diisi');
        }
        const res = await fetch('/api/admin/finance', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-admin-pin': getAdminPin() },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'Gagal menyimpan catatan kas');
        document.getElementById('fin-desc').value = '';
        document.getElementById('fin-amount').value = '';
        document.getElementById('fin-notes').value = '';
        notify(data.syncResult?.synced ? 'Tercatat & tersinkron ke Google Sheets!' : 'Catatan keuangan berhasil disimpan!');
        loadAdminFinance();
    };

    window.deleteFinanceEntry = async function (id) {
        if (!confirm('Hapus catatan keuangan manual ini?')) return;
        const res = await fetch(`/api/admin/finance/${id}`, {
            method: 'DELETE',
            headers: { 'x-admin-pin': getAdminPin() }
        });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'Gagal menghapus catatan');
        notify('Catatan dihapus');
        loadAdminFinance();
    };

    window.saveSheetsSettings = async function () {
        const sheetsWebhookUrl = document.getElementById('sheets-webhook-url').value.trim();
        const sheetsAutoSync = document.getElementById('sheets-autosync').checked;
        const res = await fetch('/api/admin/settings', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'x-admin-pin': getAdminPin() },
            body: JSON.stringify({ sheetsWebhookUrl, sheetsAutoSync })
        });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'Gagal menyimpan pengaturan');
        notify('Pengaturan Google Sheets disimpan!');
        loadAdminFinance();
    };

    window.syncAllToSheets = async function () {
        const btn = document.getElementById('sync-sheets-btn');
        btn.disabled = true;
        btn.textContent = 'Menyinkronkan...';
        try {
            const res = await fetch('/api/admin/sheets/sync-all', {
                method: 'POST',
                headers: { 'x-admin-pin': getAdminPin() }
            });
            const data = await res.json();
            if (!res.ok) return notify(data.error || 'Sinkronisasi gagal');
            notify('Berhasil sync Pesanan, Keuangan & Stok ke Google Sheets!');
            loadAdminFinance();
        } finally {
            btn.disabled = false;
            btn.textContent = 'Sync Semua ke Google Sheets';
        }
    };

    window.exportCsv = function (type) {
        const pin = encodeURIComponent(getAdminPin());
        window.location.href = `/api/admin/export.csv?type=${encodeURIComponent(type)}&pin=${pin}`;
    };

    window.toggleSheetsGuide = function () {
        document.getElementById('sheets-guide')?.classList.toggle('hidden');
    };

    const APPS_SCRIPT_SNIPPET = `function doPost(e) {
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
      (payload.orders || []).forEach(function (o) { upsertOrderRow_(ss, o); upsertOrderFinanceRow_(ss, o); });
      (payload.manualEntries || []).forEach(function (en) { upsertManualFinanceRow_(ss, en); });
      if (payload.products) syncProductsSheet_(ss, payload.products);
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) })).setMimeType(ContentService.MimeType.JSON);
  }
}
function getOrCreateSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(headers); sh.getRange(1,1,1,headers.length).setFontWeight('bold').setBackground('#0F172A').setFontColor('#FFFFFF'); sh.setFrozenRows(1); }
  return sh;
}
function upsertByKey_(sh, col, key, row) {
  var lr = sh.getLastRow();
  if (lr > 1) {
    var vals = sh.getRange(2, col, lr - 1, 1).getValues();
    for (var i = 0; i < vals.length; i++) { if (String(vals[i][0]) === String(key)) { sh.getRange(i + 2, 1, 1, row.length).setValues([row]); return; } }
  }
  sh.appendRow(row);
}
function upsertOrderRow_(ss, o) {
  var sh = getOrCreateSheet_(ss, 'Pesanan', ['Tanggal','Invoice','Pembeli','No WA','Kota','Item','Subtotal','Ongkir','Total','Metode Bayar','Status','Resi','Update Terakhir']);
  var items = (o.items || []).map(function(i){ return i.name + ' x' + i.qty; }).join('; ');
  upsertByKey_(sh, 2, o.invoice, [String(o.createdAt||'').slice(0,10), o.invoice, o.customerName, o.customerPhone, o.destinationCity, items, Number(o.subtotal||0), Number(o.shippingCost||0), Number(o.total||0), o.paymentMethod||'', o.status, o.trackingNumber||'', o.updatedAt||'']);
}
function upsertOrderFinanceRow_(ss, o) {
  var sh = getOrCreateSheet_(ss, 'Keuangan', ['Tanggal','Referensi','Jenis','Kategori','Keterangan','Metode','Pemasukan (Rp)','Pengeluaran (Rp)','Status']);
  var paid = ['DIKEMAS','DIKIRIM','SELESAI'].indexOf(o.status) !== -1;
  var items = (o.items || []).map(function(i){ return i.name + ' x' + i.qty; }).join('; ');
  upsertByKey_(sh, 2, o.invoice, [String(o.createdAt||'').slice(0,10), o.invoice, 'PEMASUKAN', 'Penjualan Web', o.customerName + ' — ' + items, o.paymentMethod||'', paid ? Number(o.total||0) : 0, 0, o.status]);
}
function upsertManualFinanceRow_(ss, e) {
  var sh = getOrCreateSheet_(ss, 'Keuangan', ['Tanggal','Referensi','Jenis','Kategori','Keterangan','Metode','Pemasukan (Rp)','Pengeluaran (Rp)','Status']);
  var inc = e.type === 'INCOME';
  upsertByKey_(sh, 2, e.id, [e.date||'', e.id, inc?'PEMASUKAN':'PENGELUARAN', e.category||'', e.description + (e.notes?' ('+e.notes+')':''), e.paymentMethod||'', inc?Number(e.amount||0):0, inc?0:Number(e.amount||0), 'TERCATAT']);
}
function syncProductsSheet_(ss, products) {
  var headers = ['ID','Kode','Nama Produk','Kategori','Harga Jual (Rp)','Harga Coret (Rp)','Modal/HPP (Rp)','Stok','Berat (g)'];
  var sh = getOrCreateSheet_(ss, 'Produk_Stok', headers);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, headers.length).clearContent();
  if (!products.length) return;
  sh.getRange(2, 1, products.length, headers.length).setValues(products.map(function(p){ return [p.id, p.levelCode||'', p.name, p.category||'', Number(p.price||0), p.originalPrice||'', p.costPrice||'', Number(p.stock||0), Number(p.weightGrams||0)]; }));
}`;

    window.copyAppsScript = function () {
        navigator.clipboard?.writeText(APPS_SCRIPT_SNIPPET);
        notify('Kode Google Apps Script disalin ke clipboard!');
    };

    // ==================== ADMIN: CRM PELANGGAN & SEGMENTASI ====================
    const SEGMENT_META = {
        SEKOLAH: { label: 'Sekolah / B2B', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
        MAHASISWA: { label: 'Mahasiswa / Kampus', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
        UMUM: { label: 'Umum / Pelajar', cls: 'bg-slate-100 text-slate-700 border-slate-200' }
    };

    async function loadAdminCrm() {
        const res = await fetch('/api/admin/crm', { headers: { 'x-admin-pin': getAdminPin() } });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'Gagal memuat data CRM');
        crmCache = data;
        const s = data.summary || {};

        document.getElementById('crm-stats').innerHTML = `
            <div class="bg-white border border-slate-200 rounded-2xl p-4"><p class="text-xs text-slate-500">Total Kontak CRM</p><p class="font-heading font-bold text-2xl text-slate-900 mt-1">${s.totalContacts || 0}</p><p class="text-[11px] text-slate-400 mt-0.5">${s.buyersCount || 0} pembeli • ${s.leadsCount || 0} prospek</p></div>
            <div class="bg-white border border-slate-200 rounded-2xl p-4"><p class="text-xs text-slate-500">Segmen Sekolah / B2B</p><p class="font-heading font-bold text-2xl text-blue-600 mt-1">${s.schoolCount || 0}</p><p class="text-[11px] text-slate-400 mt-0.5">Potensi kemitraan lab/ekskul</p></div>
            <div class="bg-white border border-slate-200 rounded-2xl p-4"><p class="text-xs text-slate-500">Segmen Mahasiswa</p><p class="font-heading font-bold text-2xl text-purple-600 mt-1">${s.studentCount || 0}</p><p class="text-[11px] text-slate-400 mt-0.5">Kampus &amp; riset teknik</p></div>
            <div class="bg-white border border-slate-200 rounded-2xl p-4"><p class="text-xs text-slate-500">Opt-in Promo WA</p><p class="font-heading font-bold text-2xl text-emerald-600 mt-1">${s.optInCount || 0}</p><p class="text-[11px] text-slate-400 mt-0.5">Bersedia terima katalog &amp; promo</p></div>
        `;
        window.renderCrmTable();
    }

    window.setCrmFilter = function (f) {
        crmFilter = f;
        document.querySelectorAll('.crm-filter-btn').forEach(b => {
            const active = b.dataset.crmfilter === f;
            b.className = active
                ? 'crm-filter-btn px-3 py-1.5 rounded-lg bg-obsidian-900 text-white'
                : 'crm-filter-btn px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700';
        });
        window.renderCrmTable();
    };

    window.renderCrmTable = function () {
        const q = (document.getElementById('crm-search')?.value || '').trim().toLowerCase();
        const list = (crmCache.customers || []).filter(c => {
            if (crmFilter === 'LEAD' && c.orderCount > 0) return false;
            if (['SEKOLAH', 'MAHASISWA', 'UMUM'].includes(crmFilter) && c.segment !== crmFilter) return false;
            if (q) {
                const hay = `${c.name} ${c.phone} ${c.institution || ''} ${c.city || ''} ${c.notes || ''}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        const tbody = document.getElementById('crm-table-body');
        if (!tbody) return;
        if (!list.length) {
            tbody.innerHTML = `<tr><td colspan="7" class="py-8 text-center text-slate-400">Belum ada kontak pada filter ini.</td></tr>`;
            return;
        }
        tbody.innerHTML = list.map(c => {
            const waText = encodeURIComponent(
                c.segment === 'SEKOLAH'
                    ? `Halo ${c.name}, kami dari tim AMERTA ROBOTECH FT UNIB ingin menindaklanjuti info paket Kit Robotika-IoT & kemitraan ekskul sekolah. Ada yang bisa kami bantu?`
                    : `Halo ${c.name}, terima kasih telah menghubungi AMERTA ROBOTECH! Ada promo paket kit robotika-IoT terbaru, boleh kami kirimkan katalognya?`
            );
            const waUrl = c.waPhone ? `https://wa.me/${c.waPhone}?text=${waText}` : '#';
            return `
                <tr class="hover:bg-slate-50/70">
                    <td class="py-2.5 pr-3">
                        <p class="font-bold text-slate-900">${esc(c.name)}</p>
                        <p class="text-[11px] text-slate-500 truncate max-w-[200px]" title="${esc(c.institution || c.notes || '')}">${esc(c.institution || c.notes || '-')}</p>
                    </td>
                    <td class="py-2.5 pr-3 whitespace-nowrap">
                        <p class="font-mono-tech text-slate-800">${esc(c.phone || '-')}</p>
                        <p class="text-[11px] text-slate-400">${esc(c.city || '-')}</p>
                    </td>
                    <td class="py-2.5 pr-3 whitespace-nowrap">
                        <select onchange="updateCrmSegment('${esc(c.id)}', this.value, '${esc(c.phone || '')}', '${esc(c.name)}')" class="text-[11px] font-bold rounded-lg border px-2 py-1 ${(SEGMENT_META[c.segment] || SEGMENT_META.UMUM).cls}">
                            <option value="SEKOLAH" ${c.segment === 'SEKOLAH' ? 'selected' : ''}>Sekolah / B2B</option>
                            <option value="MAHASISWA" ${c.segment === 'MAHASISWA' ? 'selected' : ''}>Mahasiswa</option>
                            <option value="UMUM" ${c.segment === 'UMUM' ? 'selected' : ''}>Umum</option>
                        </select>
                    </td>
                    <td class="py-2.5 pr-3 font-mono-tech text-[10px] text-slate-500 whitespace-nowrap">${esc(c.source || 'CHECKOUT')}</td>
                    <td class="py-2.5 pr-3 text-right whitespace-nowrap">
                        <p class="font-mono-tech font-bold text-slate-900">${c.orderCount || 0} order</p>
                        <p class="font-mono-tech text-[11px] text-emerald-600">${rp(c.totalSpent)}</p>
                    </td>
                    <td class="py-2.5 pr-3 whitespace-nowrap">
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${c.optInPromo ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-50 text-slate-500 border-slate-200'}">${c.optInPromo ? 'Opt-in' : 'Tidak'}</span>
                    </td>
                    <td class="py-2.5 text-right whitespace-nowrap space-x-1.5">
                        ${c.waPhone ? `<a href="${waUrl}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold">Follow-up WA</a>` : ''}
                        ${!c.fromOrderOnly ? `<button onclick="deleteCrmContact('${esc(c.id)}')" class="text-rose-600 hover:underline font-bold text-[11px]">Hapus</button>` : ''}
                    </td>
                </tr>
            `;
        }).join('');
    };

    window.addCrmContact = async function () {
        const payload = {
            name: document.getElementById('crm-name').value.trim(),
            phone: document.getElementById('crm-phone').value.trim(),
            institution: document.getElementById('crm-inst').value.trim(),
            segment: document.getElementById('crm-seg').value,
            city: document.getElementById('crm-city').value.trim(),
            optInPromo: true,
            source: 'MANUAL'
        };
        if (!payload.name || !payload.phone) return notify('Nama dan No. WhatsApp wajib diisi');
        const res = await fetch('/api/admin/crm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-admin-pin': getAdminPin() },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'Gagal menyimpan kontak');
        document.getElementById('crm-name').value = '';
        document.getElementById('crm-phone').value = '';
        document.getElementById('crm-inst').value = '';
        notify('Kontak berhasil ditambahkan ke CRM!');
        loadAdminCrm();
    };

    window.updateCrmSegment = async function (id, segment, phone, name) {
        const res = await fetch(`/api/admin/crm/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', 'x-admin-pin': getAdminPin() },
            body: JSON.stringify({ segment, phone, name })
        });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'Gagal ubah segmen');
        notify(`Segmen diperbarui ke ${segment}`);
        loadAdminCrm();
    };

    window.deleteCrmContact = async function (id) {
        if (!confirm('Hapus kontak ini dari CRM?')) return;
        const res = await fetch(`/api/admin/crm/${id}`, {
            method: 'DELETE',
            headers: { 'x-admin-pin': getAdminPin() }
        });
        const data = await res.json();
        if (!res.ok) return notify(data.error || 'Gagal menghapus kontak');
        notify('Kontak dihapus dari CRM');
        loadAdminCrm();
    };

    // Hook into unified SPA navigation
    window.onUnifiedPageChange = function (pageId) {
        if (pageId === 'checkout') window.renderOnlineCheckout();
        if (pageId === 'orders') window.loadOrders();
        if (pageId === 'admin') window.loginAdminRole(true);
    };

    window.addEventListener('keydown', (e) => {
        if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a') {
            e.preventDefault();
            if (typeof window.navigateTo === 'function') window.navigateTo('admin');
        }
    });

    window.addEventListener('DOMContentLoaded', initPrivacyBanner);
})();
