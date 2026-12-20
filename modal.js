// ====== Chỉnh danh sách trường / khối tại đây ======
const SCHOOLS = ['THPT Sơn Dương', 'Trường khác'];
const GRADES = [10, 11, 12];

function fillSelect(select, placeholder, items) {
    select.innerHTML = '';
    const first = new Option(placeholder, '');
    first.disabled = true;
    first.selected = true;
    select.add(first);
    items.forEach(item => select.add(new Option(item.label ?? item, item.value ?? item)));
}

const schoolSelect = document.getElementById('schoolSelect');
const gradeSelect = document.getElementById('gradeSelect');
const classInput = document.querySelector('input[name="class"]');
const studentFields = document.getElementById('studentFields');

fillSelect(schoolSelect, 'Chọn trường', SCHOOLS);
fillSelect(gradeSelect, 'Chọn khối', GRADES.map(g => ({ label: 'Khối ' + g, value: g })));

// Trường / khối / lớp chỉ bắt buộc với học sinh
function updateStudentFields() {
    const role = document.querySelector('input[name="role"]:checked')?.value;
    const isStudent = role === 'member-student' || role === 'student';
    studentFields.classList.toggle('hidden', !isStudent);
    [schoolSelect, gradeSelect, classInput].forEach(el => el.required = isStudent);
}
document.querySelectorAll('input[name="role"]').forEach(r => r.addEventListener('change', updateStudentFields));
updateStudentFields();
// Sau khi form bị reset (đăng ký xong), ẩn lại các ô dành cho học sinh
document.getElementById('registerForm').addEventListener('reset', () => setTimeout(updateStudentFields));

// ====== Cửa sổ đăng nhập / đăng ký ======
const modal = document.getElementById('authModal');
const tabBtns = modal.querySelectorAll('.tabs button');
const forms = modal.querySelectorAll('.auth-form');

function showTab(name) {
    tabBtns.forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    forms.forEach(f => f.classList.toggle('active', f.dataset.form === name));
    modal.querySelectorAll('.msg').forEach(m => m.textContent = '');
}

function openModal(name) {
    if (window.currentUser) return;
    showTab(name);
    if (!modal.open) modal.showModal();
}

document.querySelectorAll('[data-open]').forEach(el => {
    el.addEventListener('click', e => {
        e.preventDefault();
        openModal(el.dataset.open);
    });
});

modal.querySelectorAll('[data-tab]').forEach(el => {
    el.addEventListener('click', e => {
        e.preventDefault();
        showTab(el.dataset.tab);
    });
});

modal.querySelector('.close').addEventListener('click', () => modal.close());
modal.addEventListener('click', e => { if (e.target === modal) modal.close(); });
