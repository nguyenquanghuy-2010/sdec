// Kết nối form đăng nhập / đăng ký với Supabase Auth + menu tài khoản (ảnh đại diện) trên thanh menu.
// Chỉ lấy phần gốc (https://xxxx.supabase.co), bỏ đường dẫn thừa nếu lỡ dán dư
const db = window.supabase.createClient(new URL(SUPABASE_URL.trim()).origin, SUPABASE_ANON_KEY.trim());
window.currentUser = null;
window.currentProfile = null;

const authModal = document.getElementById('authModal');
const guestBtns = document.querySelectorAll('.auth [data-open]');
const userMenu = document.getElementById('userMenu');
const userBtn = document.getElementById('userBtn');
const userDropdown = document.getElementById('userDropdown');
const logoutBtn = document.getElementById('logoutBtn');

const ROLE_LABEL = {
    'member-student': 'Học sinh (thành viên)',
    student: 'Học sinh',
    parent: 'Phụ huynh',
    teacher: 'Giáo viên',
    visitor: 'Khách tham quan'
};

function viError(error) {
    console.error('Supabase error:', error); // Mở F12 -> Console để xem chi tiết
    const code = error && (error.code || '');
    const msg = (error && error.message) || '';
    if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return 'Email hoặc mật khẩu không đúng.';
    if (code === 'email_not_confirmed' || /not confirmed/i.test(msg)) return 'Bạn chưa xác nhận email. Hãy kiểm tra hộp thư.';
    if (code === 'user_already_exists' || /already registered/i.test(msg)) return 'Email này đã được đăng ký.';
    if (code === 'same_password') return 'Mật khẩu mới phải khác mật khẩu hiện tại.';
    if (code === 'reauthentication_needed') return 'Vì lý do bảo mật, hãy đăng xuất, đăng nhập lại rồi đổi mật khẩu.';
    if (code === 'weak_password' || /password/i.test(msg)) return 'Mật khẩu chưa đủ mạnh (cần ít nhất 16 ký tự).';
    if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit' || /rate limit/i.test(msg)) return 'Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút.';
    if (code === 'email_address_not_authorized' || /error sending|sending .*email/i.test(msg)) return 'Không gửi được email xác nhận. Vui lòng liên hệ quản trị viên CLB.';
    if (/database error/i.test(msg)) return 'Lỗi cơ sở dữ liệu khi tạo tài khoản. Vui lòng liên hệ quản trị viên CLB.';
    if (code === 'signup_disabled') return 'Hiện chưa mở đăng ký tài khoản mới.';
    if (/invalid api key|apikey/i.test(msg)) return 'Cấu hình kết nối chưa đúng (khóa API).';
    if (/fetch|network/i.test(msg)) return 'Không kết nối được máy chủ, hãy kiểm tra mạng.';
    return 'Có lỗi xảy ra (' + (code || (error && error.status) || 'không rõ mã') + '). Vui lòng thử lại.';
}
window.viError = viError;

/* ---------- Ảnh đại diện + thông tin hiển thị ---------- */
function avatarUrl(uid, v) {
    if (!v) return '';
    return db.storage.from('avatars').getPublicUrl(uid + '/avatar.jpg').data.publicUrl + '?v=' + v;
}

// Chữ cái cuối cùng của tên (tên riêng trong tiếng Việt), dùng khi chưa có ảnh
function initialOf(name) {
    const last = String(name || '').trim().split(/\s+/).pop() || '?';
    return Array.from(last)[0].toUpperCase();
}

function setAvatar(el, name, uid, v) {
    if (!el) return;
    el.textContent = '';
    const url = avatarUrl(uid, v);
    if (!url) { el.textContent = initialOf(name); return; }
    const img = new Image();
    img.alt = '';
    img.onerror = () => { el.textContent = initialOf(name); };
    img.src = url;
    el.appendChild(img);
}

function profileSubtitle(p) {
    if (p && p.school && (p.role === 'member-student' || p.role === 'student')) {
        return (p.class_name ? 'Lớp ' + p.class_name + ' - ' : '') + p.school;
    }
    return (p && ROLE_LABEL[p.role]) || '';
}

Object.assign(window, { setAvatar, profileSubtitle, ROLE_LABEL });

function renderMenu() {
    const user = window.currentUser;
    if (!user) return;
    const p = window.currentProfile;
    const meta = user.user_metadata || {};
    const name = (p && p.full_name) || meta.full_name || user.email;
    document.getElementById('userName').textContent = name;
    document.getElementById('ddName').textContent = name;
    document.getElementById('ddSub').textContent = profileSubtitle(p) || user.email;
    setAvatar(document.getElementById('navAvatar'), name, user.id, p && p.avatar_v);
    setAvatar(document.getElementById('ddAvatar'), name, user.id, p && p.avatar_v);
}

// Tải (hoặc tải lại) hồ sơ của người đang đăng nhập
window.refreshProfile = async function () {
    const user = window.currentUser;
    if (!user) return null;
    const { data, error } = await db.from('profiles').select('*').eq('id', user.id).maybeSingle();
    if (error) { console.error('Profile error:', error); return null; }
    if (!window.currentUser || window.currentUser.id !== user.id) return null;
    window.currentProfile = data;
    renderMenu();
    document.dispatchEvent(new CustomEvent('profile-changed', { detail: { profile: data } }));
    return data;
};

/* ---------- Menu thả xuống ---------- */
function toggleMenu(open) {
    const willOpen = typeof open === 'boolean' ? open : userDropdown.hidden;
    userDropdown.hidden = !willOpen;
    userBtn.setAttribute('aria-expanded', String(willOpen));
}

userBtn.addEventListener('click', e => { e.stopPropagation(); toggleMenu(); });
document.addEventListener('click', e => { if (!userMenu.contains(e.target)) toggleMenu(false); });
document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !userDropdown.hidden) { toggleMenu(false); userBtn.focus(); }
});

logoutBtn.addEventListener('click', async () => {
    toggleMenu(false);
    await db.auth.signOut();
});

/* ---------- Trạng thái đăng nhập ---------- */
function renderUser(session) {
    const user = session ? session.user : null;
    const previousId = window.currentUser ? window.currentUser.id : null;
    window.currentUser = user;
    window.authReady = true;
    guestBtns.forEach(b => b.hidden = !!user);
    userMenu.hidden = !user;
    if (user) {
        if (previousId !== user.id) window.currentProfile = null;
        renderMenu();
        if (!window.currentProfile) window.refreshProfile();
        if (authModal.open) authModal.close();
    } else {
        window.currentProfile = null;
        toggleMenu(false);
    }
    // Cho các trang khác (đặt vé, trang cá nhân) biết trạng thái đăng nhập đã đổi
    document.dispatchEvent(new CustomEvent('auth-changed', { detail: { user } }));
}

db.auth.getSession().then(({ data }) => renderUser(data.session));
db.auth.onAuthStateChange((_event, session) => renderUser(session));

/* ---------- Đăng nhập / Đăng ký ---------- */
async function handleLogin(form, msg) {
    const { error } = await db.auth.signInWithPassword({
        email: form.email.value.trim(),
        password: form.password.value
    });
    if (error) { msg.textContent = viError(error); return; }
    form.reset();
}

function passwordChecks(value) {
    return {
        length: value.length >= 16,
        uppercase: /[A-Z]/.test(value),
        lowercase: /[a-z]/.test(value),
        number: /[0-9]/.test(value),
        special: /[^A-Za-z0-9\s]/.test(value)
    };
}

const registerPassword = document.getElementById(
    'registerPassword'
);

if (registerPassword) {
    const meter = document.querySelectorAll(
        '.strength-meter span'
    );

    const strengthText = document.getElementById(
        'strengthText'
    );

    const ruleElements = document.querySelectorAll(
        '.password-rules [data-rule]'
    );

registerPassword.addEventListener('input', () => {
    const value = registerPassword.value;
    const checks = passwordChecks(value);

    let score = 0;

    ruleElements.forEach(element => {
        const key = element.dataset.rule;
        const valid = checks[key];

        element.classList.toggle('valid', valid);

        const originalText = {
            length: 'Ít nhất 16 ký tự',
            uppercase: 'Có chữ in hoa (A-Z)',
            lowercase: 'Có chữ thường (a-z)',
            number: 'Có chữ số (0-9)',
            special: 'Có ký tự đặc biệt (!@#$...)'
        };

        element.textContent =
            (valid ? '✓ ' : '○ ') + originalText[key];

        if (valid) score++;
    });

    const labels = [
        'Rất yếu',
        'Yếu',
        'Trung bình',
        'Khá',
        'Mạnh'
    ];

    const colors = [
        '#ef4444',
        '#f97316',
        '#eab308',
        '#22c55e',
        '#16a34a'
    ];

    meter.forEach((bar, index) => {
        bar.style.background =
            index < score ? colors[score - 1] : '#383e45';
    });

    strengthText.textContent = value
        ? 'Độ mạnh: ' + labels[score - 1]
        : 'Độ mạnh mật khẩu';

    strengthText.style.color =
        value ? colors[score - 1] : '#ccc';
});


        meter.forEach((bar, index) => {
            bar.style.background =
                index < score ? colors[score - 1] : '#383e45';
        });

        strengthText.textContent = value
            ? 'Độ mạnh: ' + labels[score - 1]
            : 'Độ mạnh mật khẩu';

        strengthText.style.color = value
            ? colors[score - 1]
            : '#ccc';
    });
}

async function handleRegister(form, msg) {

    const password = form.password.value;
    const checks = passwordChecks(password);

    if (!Object.values(checks).every(Boolean)) {
        msg.textContent =
            'Mật khẩu chưa đáp ứng đủ các yêu cầu bảo mật.';
        return;
    }

    if (password !== form.confirm.value) {
        msg.textContent = 'Mật khẩu nhập lại chưa khớp.';
        return;
    }
    if (form.password.value !== form.confirm.value) {
        msg.textContent = 'Mật khẩu nhập lại chưa khớp.';
        return;
    }

    const role = form.querySelector('input[name="role"]:checked').value;
    const isStudent = role === 'member-student' || role === 'student';

    const { data, error } = await db.auth.signUp({
        email: form.email.value.trim(),
        password: form.password.value,
        options: {
            emailRedirectTo: location.origin + location.pathname,
            // Các thông tin này được trigger trong database chép sang bảng profiles
            data: {
                full_name: form.name.value.trim(),
                phone: form.phone.value.trim(),
                role,
                school: isStudent ? form.school.value : '',
                grade: isStudent ? form.grade.value : '',
                class_name: isStudent ? form.class.value.trim() : ''
            }
        }
    });

    if (error) { msg.textContent = viError(error); return; }

    // Supabase trả về user không có identities nếu email đã tồn tại
    if (data.user && data.user.identities && data.user.identities.length === 0) {
        msg.textContent = 'Email này đã được đăng ký.';
        return;
    }
    if (!data.session) {
        msg.textContent = 'Đăng ký thành công! Hãy kiểm tra email để xác nhận tài khoản.';
        form.reset();
        return;
    }
    form.reset();
}

document.querySelectorAll('.auth-form').forEach(form => {
    form.addEventListener('submit', async e => {
        e.preventDefault();
        const msg = form.querySelector('.msg');
        const btn = form.querySelector('button[type="submit"]');
        msg.textContent = '';
        btn.disabled = true;
        try {
            if (form.dataset.form === 'login') await handleLogin(form, msg);
            else await handleRegister(form, msg);
        } catch (err) {
            msg.textContent = viError(err);
        } finally {
            btn.disabled = false;
        }
    });
});
