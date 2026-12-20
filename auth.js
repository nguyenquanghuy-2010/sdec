// Kết nối form đăng nhập / đăng ký với Supabase Auth.
// Chỉ lấy phần gốc (https://xxxx.supabase.co), bỏ đường dẫn thừa nếu lỡ dán dư
const db = window.supabase.createClient(new URL(SUPABASE_URL.trim()).origin, SUPABASE_ANON_KEY.trim());
window.currentUser = null;

const authModal = document.getElementById('authModal');
const userNameEl = document.getElementById('userName');
const logoutBtn = document.getElementById('logoutBtn');
const guestBtns = document.querySelectorAll('.auth [data-open]');

function viError(error) {
    console.error('Supabase error:', error); // Mở F12 -> Console để xem chi tiết
    const code = error && (error.code || '');
    const msg = (error && error.message) || '';
    if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return 'Email hoặc mật khẩu không đúng.';
    if (code === 'email_not_confirmed' || /not confirmed/i.test(msg)) return 'Bạn chưa xác nhận email. Hãy kiểm tra hộp thư.';
    if (code === 'user_already_exists' || /already registered/i.test(msg)) return 'Email này đã được đăng ký.';
    if (code === 'weak_password' || /password/i.test(msg)) return 'Mật khẩu chưa đủ mạnh (cần ít nhất 16 ký tự).';
    if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit' || /rate limit/i.test(msg)) return 'Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút.';
    if (code === 'email_address_not_authorized' || /error sending|sending .*email/i.test(msg)) return 'Không gửi được email xác nhận. Vui lòng liên hệ quản trị viên CLB.';
    if (/database error/i.test(msg)) return 'Lỗi cơ sở dữ liệu khi tạo tài khoản. Vui lòng liên hệ quản trị viên CLB.';
    if (code === 'signup_disabled') return 'Hiện chưa mở đăng ký tài khoản mới.';
    if (/invalid api key|apikey/i.test(msg)) return 'Cấu hình kết nối chưa đúng (khóa API).';
    if (/fetch|network/i.test(msg)) return 'Không kết nối được máy chủ, hãy kiểm tra mạng.';
    return 'Có lỗi xảy ra (' + (code || (error && error.status) || 'không rõ mã') + '). Vui lòng thử lại.';
}

function renderUser(session) {
    const user = session ? session.user : null;
    window.currentUser = user;
    window.authReady = true;
    guestBtns.forEach(b => b.hidden = !!user);
    userNameEl.hidden = !user;
    logoutBtn.hidden = !user;
    if (user) {
        const meta = user.user_metadata || {};
        userNameEl.textContent = meta.full_name || user.email;
        if (authModal.open) authModal.close();
    }
    // Cho các trang khác (ví dụ trang đặt vé) biết trạng thái đăng nhập đã đổi
    document.dispatchEvent(new CustomEvent('auth-changed', { detail: { user } }));
}

db.auth.getSession().then(({ data }) => renderUser(data.session));
db.auth.onAuthStateChange((_event, session) => renderUser(session));

logoutBtn.addEventListener('click', () => db.auth.signOut());

async function handleLogin(form, msg) {
    const { error } = await db.auth.signInWithPassword({
        email: form.email.value.trim(),
        password: form.password.value
    });
    if (error) { msg.textContent = viError(error); return; }
    form.reset();
}

async function handleRegister(form, msg) {
    if (form.password.value.length < 16) {
        msg.textContent = 'Mật khẩu phải có ít nhất 16 ký tự.';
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
