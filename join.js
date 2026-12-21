// Trang gửi yêu cầu tham gia CLB. Cần: db, refreshProfile, viError (auth.js).
// Thông tin gửi đi do máy chủ lấy từ hồ sơ của người dùng, trang này chỉ hiển thị và xin xác nhận.
(function () {
    'use strict';

    const app = document.getElementById('joinApp');
    let activeUserId;   // undefined = chưa xử lý lần nào

    const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const $ = id => document.getElementById(id);
    const when = s => new Date(s).toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short' });

    function friendly(error) {
        console.error('Join error:', error);
        const m = (error && error.message) || '';
        if (/already_pending/.test(m)) return 'Bạn đã gửi yêu cầu và đang chờ CLB xem xét.';
        if (/already_member/.test(m)) return 'Bạn đã là thành viên của CLB.';
        if (/not_eligible/.test(m)) return 'Biểu mẫu này chỉ dành cho học sinh.';
        if (/incomplete_profile/.test(m)) return 'Hồ sơ của bạn còn thiếu thông tin. Hãy bổ sung trong Trang cá nhân.';
        if (/not_confirmed/.test(m)) return 'Bạn cần tick vào ô xác nhận trước khi gửi.';
        if (/not_authenticated/.test(m)) return 'Vui lòng đăng nhập lại.';
        return 'Có lỗi xảy ra, vui lòng thử lại.';
    }

    function showCard(icon, title, text, actions) {
        app.innerHTML = `<div class="t-card t-center">
            <i class='bx ${icon}'></i><h3>${esc(title)}</h3><p class="t-muted">${esc(text)}</p>
            ${actions ? `<div class="t-actions">${actions}</div>` : ''}</div>`;
    }

    const showLogin = () => showCard('bx-lock-alt', 'Đăng nhập để gửi yêu cầu',
        'Bạn cần đăng nhập hoặc đăng ký tài khoản trước khi gửi yêu cầu tham gia câu lạc bộ.',
        `<button class="ghost-btn" data-open="login">Đăng nhập</button>
         <button class="hire-btn" data-open="register">Đăng ký</button>`);

    /* ---------- đăng nhập ---------- */
    async function onAuth(user) {
        const id = user ? user.id : null;
        if (id === activeUserId) return;
        activeUserId = id;
        if (!user) { showLogin(); return; }

        showCard('bx-loader-alt', 'Đang tải...', 'Đang lấy thông tin của bạn.');
        const profile = await window.refreshProfile();
        const { data, error } = await db.from('join_requests')
            .select('id, status, created_at, reviewed_at')
            .order('created_at', { ascending: false }).limit(1);
        if (activeUserId !== id) return; // người dùng đã đổi trong lúc chờ
        if (!profile || error) {
            if (error) console.error(error);
            showCard('bx-error-circle', 'Có lỗi xảy ra',
                'Không tải được dữ liệu. Hãy tải lại trang. Nếu vẫn lỗi, hãy báo quản trị viên CLB.');
            return;
        }
        decide(profile, (data && data[0]) || null);
    }

    document.addEventListener('auth-changed', e => onAuth(e.detail.user));
    if (window.authReady) onAuth(window.currentUser);

    /* ---------- chọn màn hình phù hợp ---------- */
    function decide(profile, latest) {
        if (profile.is_verified_member) {
            showCard('bx-check-circle', 'Bạn đã là thành viên của CLB',
                'Tài khoản của bạn đã được xác nhận là thành viên, không cần gửi thêm yêu cầu.');
        } else if (profile.role !== 'student' && profile.role !== 'member-student') {
            showCard('bx-info-circle', 'Biểu mẫu dành cho học sinh',
                'Chỉ học sinh mới gửi được yêu cầu tham gia câu lạc bộ. Nếu bạn đăng ký nhầm vai trò, hãy liên hệ CLB.');
        } else if (latest && latest.status === 'pending') {
            showPending(profile, latest);
        } else {
            showForm(profile, latest);
        }
    }

    function summary(p) {
        const rows = [
            ['Họ và tên', p.full_name], ['Email', window.currentUser.email], ['Số điện thoại', p.phone],
            ['Trường', p.school], ['Khối', p.grade ? 'Khối ' + p.grade : ''], ['Lớp', p.class_name]
        ];
        return `<dl class="p-club">${rows.map(([k, v]) =>
            `<div><dt>${esc(k)}</dt><dd>${esc(v || '-')}</dd></div>`).join('')}</dl>`;
    }

    function showPending(profile, req) {
        app.innerHTML = `<div class="t-card t-center j-card">
            <i class='bx bx-time-five'></i>
            <h3>Yêu cầu của bạn đang chờ xem xét</h3>
            <p class="t-muted">Bạn đã gửi yêu cầu vào ${esc(when(req.created_at))}. CLB sẽ xem xét yêu cầu này.</p>
            <div class="j-sum">${summary(profile)}</div>
        </div>`;
    }

    /* ---------- biểu mẫu ---------- */
    function showForm(p, latest) {
        const missing = [];
        if (!p.phone) missing.push('số điện thoại');
        if (!p.school) missing.push('trường');
        if (!p.grade) missing.push('khối');
        if (!p.class_name) missing.push('lớp');
        const field = (label, value) =>
            `<label>${esc(label)}<input type="text" value="${esc(value || '')}" readonly></label>`;

        app.innerHTML = `<div class="t-card j-card">
            <h3>Gửi yêu cầu tham gia câu lạc bộ</h3>
            <p class="t-muted">Kiểm tra lại thông tin của bạn rồi xác nhận để gửi yêu cầu.</p>
            ${latest && latest.status === 'rejected'
                ? `<p class="t-warn">Yêu cầu bạn gửi ngày ${esc(when(latest.created_at))} chưa được chấp nhận. Bạn có thể kiểm tra lại thông tin và gửi lại.</p>` : ''}
            <form class="p-form" id="joinForm">
                ${field('Họ và tên', p.full_name)}
                <div class="p-row">
                    ${field('Email', window.currentUser.email)}
                    ${field('Số điện thoại', p.phone)}
                </div>
                ${field('Trường', p.school)}
                <div class="p-row">
                    ${field('Khối', p.grade ? 'Khối ' + p.grade : '')}
                    ${field('Lớp', p.class_name)}
                </div>
                <p class="t-note">Thông tin lấy từ hồ sơ của bạn. Nếu chưa đúng, hãy sửa trong
                    <a class="j-link" href="profile.html#settings">Trang cá nhân</a> rồi quay lại đây.</p>
                ${missing.length ? `<p class="t-warn">Hồ sơ còn thiếu: ${esc(missing.join(', '))}. Hãy bổ sung trong Trang cá nhân trước khi gửi.</p>` : ''}
                <label class="j-confirm">
                    <input type="checkbox" name="confirm" required>
                    <span>Tôi xác nhận muốn tham gia câu lạc bộ</span>
                </label>
                <p class="t-msg" id="joinMsg" role="status"></p>
                <button class="hire-btn" type="submit" ${missing.length ? 'disabled' : ''}>Gửi yêu cầu</button>
            </form>
        </div>`;
    }

    document.addEventListener('submit', async e => {
        if (e.target.id !== 'joinForm') return;
        e.preventDefault();
        const form = e.target, msg = $('joinMsg'), btn = form.querySelector('button[type="submit"]');
        msg.textContent = '';
        if (!form.elements['confirm'].checked) { msg.textContent = 'Bạn cần tick vào ô xác nhận trước khi gửi.'; return; }
        btn.disabled = true;
        const { data, error } = await db.rpc('submit_join_request', { p_confirm: true });
        if (error) {
            msg.textContent = friendly(error);
            if (/already_pending|already_member/.test(error.message || '')) {
                activeUserId = undefined;        // tải lại trạng thái từ máy chủ
                onAuth(window.currentUser);
            } else {
                btn.disabled = false;
            }
            return;
        }
        showPending(window.currentProfile, data);
    });

    app.addEventListener('click', e => {
        const open = e.target.closest('[data-open]');
        if (open) openModal(open.dataset.open);
    });
})();
