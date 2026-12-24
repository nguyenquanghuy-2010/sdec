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

    // Chức vụ được tạo sự kiện / xem người mua (phải khớp hàm is_event_manager trong supabase-club.sql)
    const MANAGER_POSITIONS = ['Chủ tịch', 'Phó chủ tịch', 'Trưởng ban truyền thông',
        'Trưởng ban tổ chức', 'Phó ban truyền thông', 'Phó ban tổ chức'];
    let mProfile = null, mEvents = [], mBuyers = [], mSelected = null, mFilter = 'paid';
    let mSearch = '';
    let mSort = { key: 'time', dir: 1 };   // 'time' = thứ tự đặt vé (mặc định)

    // Các cột của bảng người mua (giống bảng danh sách vé của CLB)
    const nameKey = n => { const w = String(n || '').trim().split(/\s+/); return w.pop() + ' ' + w.join(' '); }; // sắp theo tên riêng
    const BUYER_COLS = [
        { key: 'name',   label: 'Họ Tên',          get: b => b.full_name, sort: b => nameKey(b.full_name) },
        { key: 'email',  label: 'Email',           get: b => b.email },
        { key: 'school', label: 'Trường',          get: b => b.school || '', hl: true },
        { key: 'class',  label: 'Lớp',             get: b => b.class_name || '' },
        { key: 'amount', label: 'Số Tiền (đồng)',  get: b => b.amount, num: true, hl: true },
        { key: 'qty',    label: 'Số vé',           get: b => b.quantity }
    ];
    const STATUS_COL = { key: 'status', label: 'Trạng thái', get: b => LABEL[buyerStatus(b)] || buyerStatus(b) };
    const buyerCols = () => (mFilter === 'paid' ? BUYER_COLS : BUYER_COLS.concat(STATUS_COL));

    /* ---------- tiện ích ---------- */
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    // Chuẩn hóa tìm kiếm: không phân biệt hoa thường và dấu tiếng Việt
    const normalizeSearch = value =>
        String(value ?? '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLocaleLowerCase('vi')
            .trim();
    
    // Dữ liệu được phép tìm kiếm
    const buyerSearchText = b => [
        b.full_name,
        b.email,
        b.school,
        b.class_name,
        b.amount,
        b.quantity,
        buyerStatus(b),
        LABEL[buyerStatus(b)]
    ].join(' ');
    const money = n => new Intl.NumberFormat('vi-VN').format(n) + ' đ';
    const when = s => s
        ? new Date(s).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
        : 'Date to be announced';
    const now = () => Date.now() + offset;
    const $ = id => document.getElementById(id);

    function friendly(error) {
        console.error('Ticket error:', error);
        const m = (error && error.message) || '';
        if (/not_allowed/.test(m)) return 'Your account does not have permission to do this.';
        if (/invalid_title/.test(m)) return 'Please enter an event name (3 to 150 characters).';
        if (/invalid_date/.test(m)) return 'The event date and time must be in the future.';
        if (/invalid_price/.test(m)) return 'Ticket price must be between 0 and 10,000,000 VND.';
        if (/invalid_capacity/.test(m)) return 'Number of tickets must be between 1 and 10,000.';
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

    function withTimeout(promise, ms = 15000) {
        let timer;

        return Promise.race([
            promise,
            new Promise((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error('Request timeout')),
                    ms
                );
            })
        ]).finally(() => clearTimeout(timer));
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
    
        if (!user) {
            showLogin();
            return;
        }
    
        showCard(
            'bx-loader-alt',
            'Loading...',
            'Checking your account.'
        );
    
        try {
            const { data: profile, error } = await withTimeout(
                db.from('profiles')
                    .select('role, is_verified_member, club_position')
                    .eq('id', id)
                    .maybeSingle()
            );
    
            if (activeUserId !== id) return;
    
            if (error || !profile) {
                console.error('Profile loading error:', error);
    
                showError(
                    'Could not load your profile. Please refresh the page.'
                );
                return;
            }
    
            if (profile.role === 'member-student') {
                if (
                    profile.is_verified_member &&
                    MANAGER_POSITIONS.includes(profile.club_position)
                ) {
                    await withTimeout(startManager(profile));
                } else {
                    showMembers();
                }
                return;
            }
    
            await withTimeout(startBooking());
    
        } catch (error) {
            console.error('Ticket initialization error:', error);
    
            if (activeUserId === id) {
                showError(
                    'Unable to load tickets. Please check your connection and refresh the page.'
                );
            }
        }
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


    /* ---------- Quản lý sự kiện (chức vụ điều hành đã xác nhận) ---------- */
    async function startManager(profile) {
        mProfile = profile;
        mSelected = null;
        mBuyers = [];
        mFilter = 'paid';
        const r = await db.rpc('manage_list_events');
        if (r.error) {
            if (/not_allowed/.test(r.error.message || '')) { showMembers(); return; }
            console.error(r.error);
            showError('Could not load events. Please refresh the page. If this keeps happening, make sure supabase-club.sql has been run.');
            return;
        }
        mEvents = r.data || [];
        renderManager();
    }

    function renderManager() {
        app.innerHTML = `
            <div class="t-wrap">
                <section class="t-card" aria-label="Create event">
                    <h3>Create an event</h3>
                    <p class="t-muted">Signed in as ${esc(mProfile.club_position)}. New events open for booking straight away.</p>
                    <form class="p-form" id="eventForm">
                        <label>Event name
                            <input type="text" name="title" maxlength="150" placeholder="SDEC English Night" required>
                        </label>
                        <label>Date and time
                            <input type="datetime-local" name="date" required>
                        </label>
                        <label>Location
                            <input type="text" name="location" maxlength="200" placeholder="THPT Sơn Dương hall">
                        </label>
                        <div class="p-row">
                            <label>Price per ticket (VND)
                                <input type="number" name="price" min="0" max="10000000" step="1000" value="0" required>
                            </label>
                            <label>Number of tickets
                                <input type="number" name="capacity" min="1" max="10000" value="100" required>
                            </label>
                        </div>
                        <p class="t-msg" id="eventMsg" role="status"></p>
                        <button class="hire-btn" type="submit">Create event</button>
                    </form>
                </section>
                <section class="t-card" aria-label="Events">
                    <h3>Events</h3>
                    <div id="mEvents"></div>
                </section>
            </div>
            <h5 class="seprator">Buyers</h5>
            <div class="t-buyers" id="buyersArea"></div>`;
        renderMEvents();
        renderBuyers();
    }

    function eventState(e) {
        if (!e.is_active) return ['Closed', ''];
        if (e.event_date && new Date(e.event_date).getTime() < now()) return ['Ended', ''];
        return ['Open', 'paid'];
    }

    function renderMEvents() {
        const box = $('mEvents');
        if (!box) return;
        if (!mEvents.length) { box.innerHTML = '<p class="t-muted">No events yet. Create your first one.</p>'; return; }
        box.innerHTML = mEvents.map(e => {
            const [label, cls] = eventState(e);
            return `<div class="t-order p-order">
                <div class="t-order-info">
                    <strong>${esc(e.title)}</strong>
                    <small>${esc(when(e.event_date))}${e.location ? ', ' + esc(e.location) : ''}</small>
                    <small>${esc(e.sold)} / ${esc(e.capacity)} sold${e.held ? ', ' + esc(e.held) + ' on hold' : ''}, ${money(e.price)}</small>
                </div>
                <span class="t-badge ${cls}">${label}</span>
                <div class="m-actions">
                    <button type="button" class="ghost-btn" data-m="buyers" data-id="${esc(e.id)}">Buyers</button>
                    <button type="button" class="ghost-btn" data-m="toggle" data-id="${esc(e.id)}" data-active="${e.is_active ? '1' : '0'}">${e.is_active ? 'Close sales' : 'Reopen'}</button>
                </div>
            </div>`;
        }).join('');
    }

    const buyerStatus = b => (b.status === 'pending' && new Date(b.expires_at).getTime() <= now()) ? 'expired' : b.status;
    const visibleBuyers = () => mBuyers.filter(b => {
        const s = buyerStatus(b);
        return mFilter === 'all' || (mFilter === 'paid' ? s === 'paid' : s === 'pending');
    });
    
    function sortedBuyers() {
        const rows = visibleBuyers().slice();
    
        const col = buyerCols().find(c => c.key === mSort.key);
    
        if (!col) return rows;
    
        const val = b => (col.sort || col.get)(b);
    
        rows.sort((a, b) => {
            const x = val(a);
            const y = val(b);
    
            const r = typeof x === 'number'
                ? x - y
                : String(x).localeCompare(
                    String(y),
                    'vi',
                    { numeric: true, sensitivity: 'base' }
                );
    
            return r * mSort.dir;
        });
    
        return rows;
    }

    function renderBuyers() {
        const box = $('buyersArea');
        if (!box) return;
    
        const ev = mEvents.find(e => e.id === mSelected);
    
        if (!ev) {
            box.innerHTML = '<p class="t-muted t-pad">Choose an event and press "Buyers" to see who bought tickets.</p>';
            return;
        }
    
        const cols = buyerCols();
    
        // Tìm kiếm
        const query = normalizeSearch(mSearch);
        const rows = sortedBuyers();
    
        const matchingCount = rows.filter(b =>
            normalizeSearch(buyerSearchText(b)).includes(query)
        ).length;
    
        // Thống kê đơn đã thanh toán
        const paid = mBuyers.filter(
            b => buyerStatus(b) === 'paid'
        );
    
        const tickets = paid.reduce(
            (n, b) => n + b.quantity, 0
        );
    
        const total = paid.reduce(
            (n, b) => n + b.amount, 0
        );
    
        // Tiêu đề bảng
        const head = cols.map(c => {
            const sorted = mSort.key === c.key
                ? (mSort.dir === 1 ? 'ascending' : 'descending')
                : 'none';
    
            return `
                <th class="${c.hl ? 'hl' : ''}" aria-sort="${sorted}">
                    <button type="button"
                        data-m="sort"
                        data-key="${esc(c.key)}">
                        ${esc(c.label)}
                        <i class='bx bx-chevron-down'></i>
                    </button>
                </th>`;
        }).join('');
    
        // Nội dung bảng
        const body = rows.length
            ? rows.map((b, i) => {
                const matched = normalizeSearch(buyerSearchText(b))
                    .includes(query);
    
                return `
                    <tr data-search="${esc(buyerSearchText(b))}"
                        ${matched ? '' : 'hidden'}>
    
                        <td class="stt">${i + 1}</td>
    
                        ${cols.map(c => {
                            const v = c.get(b);
    
                            const text = c.key === 'amount'
                                ? money(v)
                                : (v === '' || v == null ? '-' : v);
    
                            return `
                                <td class="${c.hl ? 'hl ' : ''}${c.num ? 'num' : ''}">
                                    ${esc(text)}
                                </td>`;
                        }).join('')}
    
                    </tr>`;
            }).join('') +
            (matchingCount === 0 ? `
                <tr class="search-empty">
                    <td colspan="${cols.length + 1}" class="empty">
                        ${query ? 'No matching orders.' : 'No orders to show.'}
                    </td>
                </tr>` : '')
            : `
                <tr class="search-empty">
                    <td colspan="${cols.length + 1}" class="empty">
                        No orders to show.
                    </td>
                </tr>`;
    
        // Render giao diện
        box.innerHTML = `
            <div class="t-card">
    
                <div class="m-head">
                    <div>
                        <h3>${esc(ev.title)}</h3>
    
                        <p class="t-muted">
                            ${paid.length} paid orders,
                            ${tickets} tickets,
                            ${money(total)}
                        </p>
                    </div>
    
                    <div class="m-tools">
    
                        <select id="buyerFilter"
                            aria-label="Filter orders">
    
                            <option value="paid"
                                ${mFilter === 'paid' ? 'selected' : ''}>
                                Paid
                            </option>
    
                            <option value="pending"
                                ${mFilter === 'pending' ? 'selected' : ''}>
                                Waiting for payment
                            </option>
    
                            <option value="all"
                                ${mFilter === 'all' ? 'selected' : ''}>
                                All orders
                            </option>
    
                        </select>
    
                        <label class="buyer-search">
                            <i class='bx bx-search'></i>
    
                            <input
                                type="search"
                                id="buyerSearch"
                                value="${esc(mSearch)}"
                                placeholder="Search name, email..."
                                autocomplete="off"
                                aria-label="Search buyers"
                            >
                        </label>
    
                        <button type="button"
                            class="ghost-btn"
                            data-m="csv">
                            Export CSV
                        </button>
    
                    </div>
                </div>
    
                <div class="t-table-wrap">
                    <table class="t-sheet">
    
                        <thead>
                            <tr>
                                <th class="stt">STT</th>
                                ${head}
                            </tr>
                        </thead>
    
                        <tbody>
                            ${body}
                        </tbody>
    
                    </table>
                </div>
    
            </div>`;
    }

    async function viewBuyers(id) {
        mSelected = id;
        mSearch = '';
        mBuyers = [];
        mSort = { key: 'time', dir: 1 };
        $('buyersArea').innerHTML = '<p class="t-muted t-pad">Loading buyers...</p>';
        const { data, error } = await db.rpc('list_event_buyers', { p_event_id: id });
        if (error) { $('buyersArea').innerHTML = `<p class="t-warn">${esc(friendly(error))}</p>`; return; }
        mBuyers = data || [];
        renderBuyers();
        $('buyersArea').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    async function toggleSales(id, active) {
        const { error } = await db.rpc('set_event_active', { p_event_id: id, p_active: active });
        if (error) { alert(friendly(error)); return; }
        const r = await db.rpc('manage_list_events');
        if (!r.error) mEvents = r.data || [];
        renderMEvents();
        renderBuyers();
    }

    async function createEvent(form) {
        const f = form.elements, msg = $('eventMsg'), btn = form.querySelector('button[type="submit"]');
        msg.textContent = '';
        const date = new Date(f['date'].value);
        if (isNaN(date.getTime())) { msg.textContent = 'Please choose a date and time.'; return; }
        btn.disabled = true;
        try {
            const { error } = await db.rpc('create_event', {
                p_title: f['title'].value,
                p_date: date.toISOString(),
                p_location: f['location'].value,
                p_price: Number(f['price'].value),
                p_capacity: Number(f['capacity'].value)
            });
            if (error) { msg.textContent = friendly(error); return; }
            const r = await db.rpc('manage_list_events');
            if (!r.error) mEvents = r.data || [];
            form.reset();
            renderMEvents();
            msg.textContent = 'Event created. It is now open for booking.';
        } finally {
            btn.disabled = false;
        }
    }

    // Xuất CSV (mở được bằng Excel / Google Sheets). Ô bắt đầu bằng = + - @ được chặn để tránh chạy công thức.
    function exportCsv() {
        const ev = mEvents.find(e => e.id === mSelected);
        if (!ev) return;
        const cell = v => {
            let s = String(v ?? '');
            if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
            return '"' + s.replace(/"/g, '""') + '"';
        };
        const cols = buyerCols();
        const lines = [['STT'].concat(cols.map(c => c.label)).map(cell).join(',')]
            .concat(sortedBuyers().map((b, i) => [i + 1].concat(cols.map(c => c.get(b))).map(cell).join(',')));
        const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'buyers-' + ev.title.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase() + '.csv';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }

    app.addEventListener('click', async e => {
        const b = e.target.closest('[data-m]');
        if (!b) return;
        if (b.dataset.m === 'buyers') viewBuyers(b.dataset.id);
        else if (b.dataset.m === 'sort') {
            const key = b.dataset.key;
            mSort = mSort.key === key ? { key, dir: -mSort.dir } : { key, dir: 1 };
            renderBuyers();
        }
        else if (b.dataset.m === 'toggle') toggleSales(b.dataset.id, b.dataset.active !== '1');
        else if (b.dataset.m === 'csv') exportCsv();
    });

    app.addEventListener('change', e => {
        if (e.target.id === 'buyerFilter') {
            mFilter = e.target.value;
            if (!buyerCols().some(c => c.key === mSort.key)) mSort = { key: 'time', dir: 1 };
            renderBuyers();
        }
    });

    // Tìm kiếm người mua vé trực tiếp
    app.addEventListener('input', e => {
        if (e.target.id !== 'buyerSearch') return;
    
        mSearch = e.target.value;
    
        const query = normalizeSearch(mSearch);
        const tbody = $('buyersArea')?.querySelector('.t-sheet tbody');
    
        if (!tbody) return;
    
        const dataRows = Array.from(
            tbody.querySelectorAll('tr[data-search]')
        );
    
        let visible = 0;
    
        dataRows.forEach(row => {
            const matched = normalizeSearch(row.dataset.search)
                .includes(query);
    
            row.hidden = !matched;
    
            if (matched) visible++;
        });
    
        let emptyRow = tbody.querySelector('.search-empty');
    
        if (visible === 0) {
            if (!emptyRow) {
                emptyRow = document.createElement('tr');
                emptyRow.className = 'search-empty';
                tbody.appendChild(emptyRow);
            }
    
            const message = dataRows.length === 0 && !query
                ? 'No orders to show.'
                : 'No matching orders.';
    
            emptyRow.innerHTML = `
                <td colspan="${buyerCols().length + 1}" class="empty">
                    ${message}
                </td>
            `;
        } else if (emptyRow) {
            emptyRow.remove();
        }
    });

    app.addEventListener('submit', e => {
        if (e.target.id === 'eventForm') { e.preventDefault(); createEvent(e.target); }
    });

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
