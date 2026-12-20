// Logic trang đặt vé: chọn sự kiện -> giữ chỗ 10 phút -> QR chuyển khoản -> vé điện tử.
// Cần: db (auth.js), BANK (supabase-config.js), qrcode (qrcode-generator).
(function () {
    'use strict';

    const app = document.getElementById('ticketApp');
    const BANK_READY = typeof BANK !== 'undefined' && !/YOUR/i.test(BANK.accountNo);
    const MAX_QTY = 5;

    let activeUserId;          // undefined = chưa xử lý lần nào
    let offset = 0;            // giờ máy chủ - giờ máy người dùng (ms)
    let events = [];
    let orders = [];
    let currentOrder = null;
    let selectedId = null;
    let qty = 1;
    let tickTimer = null;
    let pollTimer = null;

    /* ---------- tiện ích ---------- */
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const money = n => new Intl.NumberFormat('vi-VN').format(n) + ' đ';
    const when = s => s
        ? new Date(s).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
        : 'Date to be announced';
    const now = () => Date.now() + offset;
    const $ = id => document.getElementById(id);

    function friendly(error) {
        console.error('Ticket error:', error);
        const m = (error && error.message) || '';
        if (/not_allowed/.test(m)) return 'This account cannot buy tickets on this page.';
        if (/sold_out/.test(m)) return 'Not enough tickets left for that quantity.';
        if (/has_pending_order/.test(m)) return 'You already have an unpaid order. Finish or cancel it first.';
        if (/event_ended|event_not_found/.test(m)) return 'This event is no longer available.';
        if (/invalid_quantity/.test(m)) return 'Please choose between 1 and ' + MAX_QTY + ' tickets.';
        if (/not_authenticated/.test(m)) return 'Please log in again.';
        return 'Something went wrong. Please try again.';
    }

    function effStatus(o) {
        if (o.status === 'pending' && new Date(o.expires_at).getTime() <= now()) return 'expired';
        return o.status;
    }
    const isOpen = o => effStatus(o) === 'pending';
    const eventOf = o => o.events || events.find(e => e.id === o.event_id) || {};

    function stopTimers() {
        clearInterval(tickTimer);
        clearInterval(pollTimer);
        tickTimer = pollTimer = null;
    }

    /* ---------- các trạng thái "cổng" ---------- */
    function showCard(icon, title, text, actions) {
        stopTimers();
        app.innerHTML = `<div class="t-card t-center">
            <i class='bx ${icon}'></i><h3>${esc(title)}</h3><p class="t-muted">${esc(text)}</p>
            ${actions ? `<div class="t-actions">${actions}</div>` : ''}</div>`;
    }

    const showLogin = () => showCard('bx-lock-alt', 'Log in to book tickets',
        'Create an account or log in to reserve your tickets and get your payment QR code.',
        `<button class="ghost-btn" data-open="login">Đăng nhập</button>
         <button class="hire-btn" data-open="register">Đăng ký</button>`);

    const showMembers = () => showCard('bx-id-card', 'Tickets for SDEC members',
        'This page is for guests, parents, teachers and students who are not club members. ' +
        'Club members get their tickets through the club. Please contact the club team.');

    const showError = text => showCard('bx-error-circle', 'Something went wrong', text);

    /* ---------- đăng nhập / phân quyền ---------- */
    async function onAuth(user) {
        const id = user ? user.id : null;
        if (id === activeUserId) return;
        activeUserId = id;
        currentOrder = null;
        if (!user) { showLogin(); return; }

        showCard('bx-loader-alt', 'Loading...', 'Checking your account.');
        const { data: profile, error } = await db.from('profiles').select('role').eq('id', id).maybeSingle();
        if (activeUserId !== id) return; // người dùng đã đổi trong lúc chờ
        if (error || !profile) { showError('We could not load your profile. Please refresh the page.'); return; }
        if (profile.role === 'member-student') { showMembers(); return; }
        await startBooking();
    }

    document.addEventListener('auth-changed', e => onAuth(e.detail.user));
    if (window.authReady) onAuth(window.currentUser);

    /* ---------- tải dữ liệu ---------- */
    async function loadEvents() {
        const { data, error } = await db.rpc('list_events');
        if (!error) events = data || [];
    }

    async function loadOrders() {
        const { data, error } = await db.from('ticket_orders')
            .select('*, events(title, event_date, location)')
            .order('created_at', { ascending: false });
        if (!error) orders = data || [];
    }

    async function startBooking() {
        const t = await db.rpc('server_now');
        if (!t.error && t.data) offset = new Date(t.data).getTime() - Date.now();
        await Promise.all([loadEvents(), loadOrders()]);
        if (selectedId && !events.some(e => e.id === selectedId)) selectedId = null;
        renderLayout();
        const open = orders.find(isOpen);
        if (open) showOrder(open); else renderPay(idleHtml());
    }

    /* ---------- bố cục chính ---------- */
    function renderLayout() {
        app.innerHTML = `
            <div class="t-wrap">
                <section class="t-card" id="pickCard" aria-label="Choose tickets"></section>
                <section class="t-card" id="payCard" aria-label="Payment"></section>
            </div>
            <h5 class="seprator">My Orders</h5>
            <div class="t-orders" id="ordersList"></div>`;
        renderPick();
        renderOrders();
    }

    const renderPay = html => { const c = $('payCard'); if (c) c.innerHTML = html; };

    /* ---------- cột trái: chọn vé ---------- */
    function renderPick() {
        const card = $('pickCard');
        if (!card) return;
        if (!events.length) {
            card.innerHTML = `<h3>Choose your ticket</h3>
                <p class="t-muted">No events are open for booking right now. Please check back soon.</p>`;
            return;
        }
        const ev = events.find(e => e.id === selectedId);
        const limit = ev ? Math.min(MAX_QTY, ev.remaining) : MAX_QTY;
        qty = Math.max(1, Math.min(qty, limit || 1));
        const blocked = orders.some(isOpen);

        const list = events.map(e => {
            const out = e.remaining <= 0;
            return `<label class="t-event${out ? ' disabled' : ''}">
                <input type="radio" name="event" value="${esc(e.id)}" ${out ? 'disabled' : ''} ${e.id === selectedId ? 'checked' : ''}>
                <span class="t-event-body">
                    <strong>${esc(e.title)}</strong>
                    <small>${esc(when(e.event_date))}</small>
                    ${e.location ? `<small>${esc(e.location)}</small>` : ''}
                    <small>${out ? 'Sold out' : esc(e.remaining) + ' left, ' + money(e.price) + ' per ticket'}</small>
                </span></label>`;
        }).join('');

        card.innerHTML = `
            <h3>Choose your ticket</h3>
            <p class="t-muted">Your tickets are held for 10 minutes while you pay.</p>
            <div class="t-events">${list}</div>
            <div class="t-qty">
                <span>Quantity (max ${MAX_QTY})</span>
                <div class="t-stepper">
                    <button type="button" data-qty="-1" aria-label="Fewer tickets">&minus;</button>
                    <output id="qtyOut">${qty}</output>
                    <button type="button" data-qty="1" aria-label="More tickets">+</button>
                </div>
            </div>
            <div class="t-total"><span>Total</span><strong id="totalOut">${ev ? money(ev.price * qty) : '-'}</strong></div>
            <button class="hire-btn t-wide" id="reserveBtn" type="button" ${!ev || blocked ? 'disabled' : ''}>Reserve and get payment QR</button>
            <p class="t-msg" id="pickMsg" role="alert">${blocked ? 'You have an unpaid order. Finish or cancel it first.' : ''}</p>`;
    }

    function updateQty(delta) {
        const ev = events.find(e => e.id === selectedId);
        const limit = ev ? Math.min(MAX_QTY, ev.remaining) : MAX_QTY;
        qty = Math.max(1, Math.min(qty + delta, limit || 1));
        $('qtyOut').textContent = qty;
        $('totalOut').textContent = ev ? money(ev.price * qty) : '-';
    }

    async function reserve() {
        const btn = $('reserveBtn'), msg = $('pickMsg');
        msg.textContent = '';
        btn.disabled = true;
        const { data, error } = await db.rpc('create_ticket_order', { p_event_id: selectedId, p_quantity: qty });
        if (error) {
            await loadEvents();
            renderPick();
            $('pickMsg').textContent = friendly(error);
            return;
        }
        await Promise.all([loadEvents(), loadOrders()]);
        showOrder(orders.find(o => o.id === data.id) || data);
    }

    /* ---------- cột phải: thanh toán / vé ---------- */
    const idleHtml = () => `<h3>Payment</h3>
        <div class="t-empty"><i class='bx bx-qr-scan'></i>
        <p class="t-muted">Reserve your tickets and your payment QR code will appear here.</p></div>`;

    function row(label, value, copy) {
        return `<div class="t-row"><dt>${esc(label)}</dt><dd>${esc(value)}</dd>
            ${copy ? `<button type="button" class="t-copy" data-copy="${esc(copy)}">Copy</button>` : '<span></span>'}</div>`;
    }

    function payQrUrl(o) {
        const p = new URLSearchParams({ amount: o.amount, addInfo: o.code, accountName: BANK.accountName });
        return `https://img.vietqr.io/image/${encodeURIComponent(BANK.id)}-${encodeURIComponent(BANK.accountNo)}-qr_only.png?${p}`;
    }

    function pendingHtml(o) {
        const ev = eventOf(o);
        const qr = BANK_READY
            ? `<div class="t-qr"><img id="payQr" src="${esc(payQrUrl(o))}" alt="Payment QR code" width="240" height="240"></div>`
            : `<p class="t-warn">Bank details have not been set up yet. Please contact the club.</p>`;
        return `
            <h3>Scan to pay</h3>
            <p class="t-muted">${esc(o.quantity)} &times; ${esc(ev.title || 'Ticket')}</p>
            <div class="t-timer" role="timer" aria-label="Time left to pay">
                <span>Time left to pay</span><strong id="countdown">--:--</strong>
            </div>
            ${qr}
            <dl class="t-details">
                ${row('Bank', BANK_READY ? BANK.name : '-')}
                ${row('Account number', BANK_READY ? BANK.accountNo : '-', BANK_READY ? BANK.accountNo : '')}
                ${row('Account name', BANK_READY ? BANK.accountName : '-')}
                ${row('Amount', money(o.amount), String(o.amount))}
                ${row('Transfer content', o.code, o.code)}
            </dl>
            <p class="t-note">Enter the transfer content exactly as shown so the club can match your payment.
            Your ticket appears here once the club confirms it.</p>
            <div class="t-actions">
                <button type="button" class="ghost-btn" data-act="check">Check payment status</button>
                <button type="button" class="ghost-btn t-danger" data-act="cancel" data-id="${esc(o.id)}">Cancel order</button>
            </div>
            <p class="t-msg" id="payMsg" role="status"></p>`;
    }

    function ticketQr(text) {
        try {
            const qr = qrcode(0, 'M');
            qr.addData(text);
            qr.make();
            return qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true, alt: 'Ticket QR code' });
        } catch (err) {
            console.error(err);
            return '';
        }
    }

    function paidHtml(o) {
        const ev = eventOf(o);
        return `
            <h3>Payment confirmed</h3>
            <p class="t-muted">Show this QR code at the entrance.</p>
            <div class="t-ticket">
                <div class="t-qr t-ticket-qr">${ticketQr(o.code)}</div>
                <strong>${esc(ev.title || 'SDEC event')}</strong>
                <small>${esc(when(ev.event_date))}</small>
                ${ev.location ? `<small>${esc(ev.location)}</small>` : ''}
                <small>${esc(o.quantity)} ticket${o.quantity > 1 ? 's' : ''}</small>
                <code>${esc(o.code)}</code>
            </div>
            <div class="t-actions"><button type="button" class="ghost-btn" data-act="new">Book more tickets</button></div>`;
    }

    function endedHtml(o, st) {
        const title = st === 'cancelled' ? 'Order cancelled' : 'Order expired';
        return `
            <h3>${title}</h3>
            <p class="t-muted">Order ${esc(o.code)} is no longer active and its tickets were released.</p>
            <p class="t-note">If you already sent the money, please contact the club and give them this order code.</p>
            <div class="t-actions"><button type="button" class="hire-btn" data-act="new">Book again</button></div>`;
    }

    function showOrder(o) {
        stopTimers();
        currentOrder = o;
        const st = effStatus(o);
        if (st === 'pending') {
            renderPay(pendingHtml(o));
            const img = $('payQr');
            if (img) img.addEventListener('error', () => {
                img.replaceWith(Object.assign(document.createElement('p'), {
                    className: 't-warn',
                    textContent: 'The QR code could not be loaded. Please transfer manually using the details below.'
                }));
            });
            startTimer(o);
            pollTimer = setInterval(() => checkStatus(o.id), 8000);
        } else if (st === 'paid') {
            renderPay(paidHtml(o));
        } else {
            renderPay(endedHtml(o, st));
        }
        renderPick();
        renderOrders();
    }

    /* ---------- đếm ngược ---------- */
    function startTimer(o) {
        const end = new Date(o.expires_at).getTime();
        const el = $('countdown');
        const box = el.parentElement;
        const update = () => {
            const left = Math.max(0, Math.floor((end - now()) / 1000));
            el.textContent = String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0');
            box.classList.toggle('urgent', left <= 60);
            if (left === 0) { clearInterval(tickTimer); checkStatus(o.id).then(() => { if (currentOrder && currentOrder.id === o.id && effStatus(currentOrder) !== 'pending') showOrder(currentOrder); }); }
        };
        update();
        tickTimer = setInterval(update, 1000);
    }

    /* ---------- kiểm tra trạng thái ---------- */
    function setPayMsg(text) { const m = $('payMsg'); if (m) m.textContent = text; }

    async function checkStatus(id, manual) {
        const { data, error } = await db.from('ticket_orders')
            .select('*, events(title, event_date, location)').eq('id', id).maybeSingle();
        if (error || !data) { if (manual) setPayMsg('Could not check right now. Please try again.'); return; }
        const i = orders.findIndex(o => o.id === id);
        if (i >= 0) orders[i] = data; else orders.unshift(data);
        if (currentOrder && currentOrder.id === id) {
            currentOrder = data;
            if (effStatus(data) !== 'pending') { await loadEvents(); showOrder(data); }
            else if (manual) setPayMsg('Still waiting for the club to confirm your payment.');
        }
    }

    async function cancelOrder(id) {
        if (!confirm('Cancel this order and release your tickets?')) return;
        const { error } = await db.rpc('cancel_ticket_order', { p_order_id: id });
        if (error) { setPayMsg(friendly(error)); return; }
        await Promise.all([loadEvents(), loadOrders()]);
        const o = orders.find(x => x.id === id);
        if (o) showOrder(o);
    }

    /* ---------- danh sách đơn của tôi ---------- */
    const LABEL = { pending: 'Waiting for payment', paid: 'Paid', expired: 'Expired', cancelled: 'Cancelled' };

    function renderOrders() {
        const box = $('ordersList');
        if (!box) return;
        if (!orders.length) { box.innerHTML = '<p class="t-muted t-pad">You have no orders yet.</p>'; return; }
        box.innerHTML = orders.map(o => {
            const st = effStatus(o), ev = eventOf(o);
            const btn = st === 'pending' ? 'Continue payment' : st === 'paid' ? 'View ticket' : 'Details';
            return `<div class="t-order">
                <div class="t-order-info">
                    <strong>${esc(ev.title || 'SDEC event')}</strong>
                    <small>${esc(o.quantity)} &times; ticket, ${money(o.amount)}</small>
                    <small>Code ${esc(o.code)}, ${esc(when(o.created_at))}</small>
                </div>
                <span class="t-badge ${esc(st)}">${esc(LABEL[st] || st)}</span>
                <button type="button" class="ghost-btn" data-act="open" data-id="${esc(o.id)}">${btn}</button>
            </div>`;
        }).join('');
    }

    /* ---------- sự kiện click / change ---------- */
    app.addEventListener('change', e => {
        if (e.target.name === 'event') {
            selectedId = e.target.value;
            renderPick();
        }
    });

    app.addEventListener('click', async e => {
        const open = e.target.closest('[data-open]');
        if (open) { openModal(open.dataset.open); return; }

        const q = e.target.closest('[data-qty]');
        if (q) { updateQty(Number(q.dataset.qty)); return; }

        if (e.target.closest('#reserveBtn')) { reserve(); return; }

        const copy = e.target.closest('[data-copy]');
        if (copy) {
            try {
                await navigator.clipboard.writeText(copy.dataset.copy);
                copy.textContent = 'Copied';
            } catch (err) {
                copy.textContent = 'Press Ctrl+C';
            }
            setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
            return;
        }

        const act = e.target.closest('[data-act]');
        if (!act) return;
        const id = act.dataset.id;
        if (act.dataset.act === 'check' && currentOrder) checkStatus(currentOrder.id, true);
        else if (act.dataset.act === 'cancel') cancelOrder(id);
        else if (act.dataset.act === 'new') { stopTimers(); currentOrder = null; renderPay(idleHtml()); renderPick(); }
        else if (act.dataset.act === 'open') {
            const o = orders.find(x => x.id === id);
            if (o) { showOrder(o); $('payCard').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
        }
    });
})();
