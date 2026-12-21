// Trang cá nhân: xem/sửa thông tin, đổi ảnh đại diện, đổi mật khẩu, đơn vé gần đây.
// Cần: db, setAvatar, profileSubtitle, ROLE_LABEL, viError (auth.js); SCHOOLS, GRADES, fillSelect (modal.js).
(function () {
    'use strict';

    const app = document.getElementById('profileApp');
    let activeUserId;   // undefined = chưa xử lý lần nào
    let profile = null;

    const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const $ = id => document.getElementById(id);
    const isStudent = p => p.role === 'member-student' || p.role === 'student';
    const MANAGER_POSITIONS = ['Chủ tịch', 'Phó chủ tịch', 'Trưởng ban truyền thông',
        'Trưởng ban tổ chức', 'Phó ban truyền thông', 'Phó ban tổ chức'];

    function showCard(icon, title, text, actions) {
        app.innerHTML = `<div class="t-card t-center">
            <i class='bx ${icon}'></i><h3>${esc(title)}</h3><p class="t-muted">${esc(text)}</p>
            ${actions ? `<div class="t-actions">${actions}</div>` : ''}</div>`;
    }

    const showLogin = () => showCard('bx-lock-alt', 'Đăng nhập để xem trang cá nhân',
        'Bạn cần đăng nhập để xem và chỉnh sửa thông tin của mình.',
        `<button class="ghost-btn" data-open="login">Đăng nhập</button>
         <button class="hire-btn" data-open="register">Đăng ký</button>`);

    /* ---------- đăng nhập ---------- */
    async function onAuth(user) {
        const id = user ? user.id : null;
        if (id === activeUserId) return;
        activeUserId = id;
        profile = null;
        if (!user) { showLogin(); return; }

        showCard('bx-loader-alt', 'Đang tải...', 'Đang lấy thông tin của bạn.');
        const p = await window.refreshProfile();
        if (activeUserId !== id) return;
        if (!p) { showCard('bx-error-circle', 'Có lỗi xảy ra', 'Không tải được hồ sơ. Hãy tải lại trang.'); return; }
        profile = p;
        render();
    }

    document.addEventListener('auth-changed', e => onAuth(e.detail.user));
    if (window.authReady) onAuth(window.currentUser);

    /* ---------- hiển thị ---------- */
    function badges(p) {
        const out = [];
        if (p.is_verified_member) out.push('<span class="t-badge paid">Thành viên đã xác nhận</span>');
        if (p.is_verified_member && p.club_position) out.push(`<span class="t-badge pending">${esc(p.club_position)}</span>`);
        else if (p.role === 'member-student') out.push('<span class="t-badge pending">Đang chờ xác nhận thành viên</span>');
        return out.join('');
    }

    // Chức vụ do quản trị viên gán trong Supabase, người dùng chỉ xem
    function clubHtml(p) {
        const manager = MANAGER_POSITIONS.includes(p.club_position);
        return `<section class="t-card" id="clubCard">
            <h3>Câu lạc bộ</h3>
            <dl class="p-club">
                <div><dt>Trạng thái</dt><dd>Thành viên đã xác nhận</dd></div>
                <div><dt>Chức vụ</dt><dd>${esc(p.club_position || 'Chưa được phân công')}</dd></div>
            </dl>
            ${manager ? `<div class="t-actions"><a class="ghost-btn p-link" href="book-tickets-online.html">Tạo sự kiện và xem danh sách người mua vé</a></div>` : ''}
            <p class="t-note">Chức vụ do quản trị viên của câu lạc bộ cập nhật, bạn không thể tự chỉnh sửa.</p>
        </section>`;
    }

    function render() {
        const p = profile, user = window.currentUser;
        const joined = p.created_at ? new Date(p.created_at).toLocaleDateString('vi-VN') : '';
        app.innerHTML = `
        <div class="p-wrap">
            <section class="t-card p-head">
                <div class="p-avatar-box">
                    <span class="avatar avatar-xl" id="pAvatar"></span>
                    <button class="p-cam" type="button" id="camBtn" aria-label="Đổi ảnh đại diện" title="Đổi ảnh đại diện"><i class='bx bx-camera'></i></button>
                    <input type="file" id="avatarFile" accept="image/png,image/jpeg,image/webp" hidden>
                </div>
                <div class="p-id">
                    <h2 id="pName">${esc(p.full_name)}</h2>
                    <p class="t-muted">${esc(profileSubtitle(p))}</p>
                    <p class="t-muted">${esc(user.email)}${joined ? ' &middot; Tham gia ' + esc(joined) : ''}</p>
                    <div class="p-badges">${badges(p)}</div>
                    <p class="t-msg" id="avatarMsg" role="status"></p>
                </div>
            </section>

            <div class="p-grid">
                <section class="t-card" id="settings">
                    <h3>Thông tin cá nhân</h3>
                    <form class="p-form" id="infoForm">
                        <label>Họ và tên
                            <input type="text" name="name" maxlength="100" value="${esc(p.full_name)}" required>
                        </label>
                        <label>Email
                            <input type="email" value="${esc(user.email)}" disabled>
                        </label>
                        <label>Số điện thoại
                            <input type="tel" name="phone" value="${esc(p.phone || '')}" inputmode="tel"
                                pattern="(0|\\+84)[0-9]{9}" title="Ví dụ: 0912345678" required>
                        </label>
                        <label>Bạn là
                            <input type="text" value="${esc(ROLE_LABEL[p.role] || '')}" disabled>
                        </label>
                        ${isStudent(p) ? `
                        <label>Trường
                            <select name="school" id="pSchool" required></select>
                        </label>
                        <div class="p-row">
                            <label>Khối
                                <select name="grade" id="pGrade" required></select>
                            </label>
                            <label>Lớp
                                <input type="text" name="class" maxlength="20" value="${esc(p.class_name || '')}" placeholder="Ví dụ: 11B2" required>
                            </label>
                        </div>` : ''}
                        <p class="t-note">Muốn đổi vai trò (ví dụ từ khách sang thành viên), hãy liên hệ câu lạc bộ.</p>
                        <p class="t-msg" id="infoMsg" role="status"></p>
                        <button class="hire-btn" type="submit">Lưu thay đổi</button>
                    </form>
                </section>

                <div class="p-side">
                    ${p.is_verified_member ? clubHtml(p) : ''}
                    <section class="t-card">
                        <h3>Đổi mật khẩu</h3>
                        <form class="p-form" id="pwForm">
                            <label>Mật khẩu mới
                                <input type="password" name="pw" minlength="16" autocomplete="new-password" placeholder="Ít nhất 16 ký tự" required>
                            </label>
                            <label>Nhập lại mật khẩu mới
                                <input type="password" name="pw2" autocomplete="new-password" required>
                            </label>
                            <p class="t-msg" id="pwMsg" role="status"></p>
                            <button class="hire-btn" type="submit">Đổi mật khẩu</button>
                        </form>
                    </section>

                    <section class="t-card" id="recentCard" hidden>
                        <h3>Đơn vé gần đây</h3>
                        <div id="recentList"></div>
                        <div class="t-actions"><a class="ghost-btn p-link" href="book-tickets-online.html">Đến trang đặt vé</a></div>
                    </section>
                </div>
            </div>
        </div>`;

        setAvatar($('pAvatar'), p.full_name, user.id, p.avatar_v);

        if (isStudent(p)) {
            fillSelect($('pSchool'), 'Chọn trường', SCHOOLS.includes(p.school) || !p.school ? SCHOOLS : [p.school, ...SCHOOLS]);
            fillSelect($('pGrade'), 'Chọn khối', GRADES.map(g => ({ label: 'Khối ' + g, value: g })));
            if (p.school) $('pSchool').value = p.school;
            if (p.grade) $('pGrade').value = String(p.grade);
        }

        loadRecentOrders();
        if (location.hash === '#settings') $('settings').scrollIntoView();
    }

    /* ---------- lưu thông tin ---------- */
    document.addEventListener('submit', async e => {
        if (e.target.id === 'infoForm') { e.preventDefault(); saveInfo(e.target); }
        else if (e.target.id === 'pwForm') { e.preventDefault(); changePassword(e.target); }
    });

    async function saveInfo(form) {
        const msg = $('infoMsg'), btn = form.querySelector('button[type="submit"]');
        msg.textContent = '';
        btn.disabled = true;
        try {
            const f = form.elements;
            const update = {
                full_name: f['name'].value.trim(),
                phone: f['phone'].value.trim()
            };
            if (isStudent(profile)) {
                update.school = f['school'].value;
                update.grade = Number(f['grade'].value);
                update.class_name = f['class'].value.trim();
            }
            const { error } = await db.from('profiles').update(update).eq('id', window.currentUser.id);
            if (error) { msg.textContent = 'Không lưu được: ' + window.viError(error); return; }
            const fresh = await window.refreshProfile();
            if (fresh) { profile = fresh; }
            $('pName').textContent = profile.full_name;
            msg.textContent = 'Đã lưu thay đổi.';
        } catch (err) {
            msg.textContent = window.viError(err);
        } finally {
            btn.disabled = false;
        }
    }

    /* ---------- đổi mật khẩu ---------- */
    async function changePassword(form) {
        const msg = $('pwMsg'), btn = form.querySelector('button[type="submit"]');
        msg.textContent = '';
        const pw = form.elements['pw'].value, pw2 = form.elements['pw2'].value;
        if (pw.length < 16) { msg.textContent = 'Mật khẩu phải có ít nhất 16 ký tự.'; return; }
        if (pw !== pw2) { msg.textContent = 'Mật khẩu nhập lại chưa khớp.'; return; }
        btn.disabled = true;
        try {
            const { error } = await db.auth.updateUser({ password: pw });
            if (error) { msg.textContent = window.viError(error); return; }
            form.reset();
            msg.textContent = 'Đã đổi mật khẩu.';
        } catch (err) {
            msg.textContent = window.viError(err);
        } finally {
            btn.disabled = false;
        }
    }

    /* ---------- ảnh đại diện ---------- */
    // Cắt vuông, thu nhỏ 256x256 rồi nén JPEG: nhẹ, và xóa thông tin ẩn trong ảnh (vị trí, máy ảnh...)
    async function toAvatarBlob(file) {
        const bmp = await createImageBitmap(file);
        const side = Math.min(bmp.width, bmp.height);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, 256, 256);
        ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
        bmp.close && bmp.close();
        return new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('toBlob')), 'image/jpeg', 0.85));
    }

    async function uploadAvatar(file) {
        const msg = $('avatarMsg'), cam = $('camBtn');
        msg.textContent = '';
        if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { msg.textContent = 'Chỉ nhận ảnh PNG, JPG hoặc WebP.'; return; }
        if (file.size > 10 * 1024 * 1024) { msg.textContent = 'Ảnh quá lớn (tối đa 10MB).'; return; }
        cam.disabled = true;
        msg.textContent = 'Đang tải ảnh lên...';
        try {
            const uid = window.currentUser.id;
            const blob = await toAvatarBlob(file);
            const up = await db.storage.from('avatars').upload(uid + '/avatar.jpg', blob, {
                upsert: true, contentType: 'image/jpeg', cacheControl: '3600'
            });
            if (up.error) throw up.error;
            const { error } = await db.from('profiles').update({ avatar_v: Date.now() }).eq('id', uid);
            if (error) throw error;
            const fresh = await window.refreshProfile();
            if (fresh) profile = fresh;
            setAvatar($('pAvatar'), profile.full_name, uid, profile.avatar_v);
            msg.textContent = 'Đã đổi ảnh đại diện.';
        } catch (err) {
            console.error(err);
            msg.textContent = 'Không đổi được ảnh. Hãy thử ảnh khác hoặc thử lại sau.';
        } finally {
            cam.disabled = false;
        }
    }

    app.addEventListener('click', e => {
        const open = e.target.closest('[data-open]');
        if (open) { openModal(open.dataset.open); return; }
        if (e.target.closest('#camBtn')) $('avatarFile').click();
    });

    app.addEventListener('change', e => {
        if (e.target.id === 'avatarFile' && e.target.files[0]) {
            uploadAvatar(e.target.files[0]);
            e.target.value = '';
        }
    });

    /* ---------- đơn vé gần đây (ẩn nếu chưa cài phần đặt vé) ---------- */
    const STATUS = { pending: 'Chờ thanh toán', paid: 'Đã thanh toán', expired: 'Hết hạn', cancelled: 'Đã hủy' };

    async function loadRecentOrders() {
        const { data, error } = await db.from('ticket_orders')
            .select('code, status, quantity, amount, created_at, expires_at, events(title)')
            .order('created_at', { ascending: false }).limit(3);
        if (error || !data || !activeUserId) return;
        const card = $('recentCard');
        if (!card) return;
        card.hidden = false;
        $('recentList').innerHTML = data.length ? data.map(o => {
            const st = (o.status === 'pending' && new Date(o.expires_at) <= new Date()) ? 'expired' : o.status;
            return `<div class="t-order p-order">
                <div class="t-order-info">
                    <strong>${esc((o.events && o.events.title) || 'Sự kiện SDEC')}</strong>
                    <small>${esc(o.quantity)} vé &middot; ${esc(o.code)}</small>
                </div>
                <span class="t-badge ${esc(st)}">${esc(STATUS[st] || st)}</span>
            </div>`;
        }).join('') : '<p class="t-muted">Bạn chưa có đơn vé nào.</p>';
    }
})();
