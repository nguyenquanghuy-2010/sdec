-- Chạy toàn bộ file này trong Supabase: SQL Editor -> New query -> Run

-- 1) Bảng hồ sơ người dùng (liên kết 1-1 với tài khoản đăng nhập)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  phone text,
  role text not null default 'visitor'
    check (role in ('member-student','student','parent','teacher','visitor')),
  school text,
  grade smallint check (grade in (10, 11, 12)),
  class_name text,
  is_verified_member boolean not null default false, -- chỉ admin được đổi
  created_at timestamptz not null default now()
);

-- 2) Bảo mật hàng (RLS): mỗi người chỉ thấy và sửa hồ sơ của mình
alter table public.profiles enable row level security;

drop policy if exists "Xem hồ sơ của mình" on public.profiles;
create policy "Xem hồ sơ của mình"
  on public.profiles for select to authenticated
  using (auth.uid() = id);

drop policy if exists "Sửa hồ sơ của mình" on public.profiles;
create policy "Sửa hồ sơ của mình"
  on public.profiles for update to authenticated
  using (auth.uid() = id) with check (auth.uid() = id);

-- Người dùng chỉ được sửa các cột này (không tự nâng is_verified_member hay role)
revoke update on public.profiles from anon, authenticated;
grant update (full_name, phone, school, grade, class_name) on public.profiles to authenticated;

-- 3) Tự tạo hồ sơ khi có người đăng ký (chạy được cả khi chưa xác nhận email)
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, full_name, phone, role, school, grade, class_name)
  values (
    new.id,
    coalesce(nullif(left(trim(meta->>'full_name'), 100), ''), 'Chưa đặt tên'),
    nullif(left(meta->>'phone', 20), ''),
    case when meta->>'role' in ('member-student','student','parent','teacher','visitor')
         then meta->>'role' else 'visitor' end,
    nullif(left(meta->>'school', 100), ''),
    case when meta->>'grade' in ('10','11','12') then (meta->>'grade')::smallint end,
    nullif(left(meta->>'class_name', 20), '')
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
