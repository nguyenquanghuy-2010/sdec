-- Chạy file này trong Supabase: SQL Editor -> New query -> Run
-- (Chạy SAU supabase.sql, vì cần bảng public.profiles)

-- 1) Sự kiện có bán vé
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  event_date timestamptz,
  location text,
  price integer not null check (price >= 0),       -- giá 1 vé, đơn vị VND
  capacity integer not null check (capacity > 0),  -- tổng số vé
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 2) Đơn đặt vé
create table if not exists public.ticket_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null references public.events(id),
  quantity smallint not null check (quantity between 1 and 5),
  amount integer not null check (amount >= 0),
  code text not null unique,                        -- nội dung chuyển khoản, cũng là mã vé
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'expired', 'cancelled')),
  expires_at timestamptz not null,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists ticket_orders_user_idx on public.ticket_orders (user_id, created_at desc);
create index if not exists ticket_orders_event_idx on public.ticket_orders (event_id, status);

-- 3) Bảo mật: người dùng chỉ ĐỌC đơn của mình; mọi thay đổi đi qua hàm bên dưới
alter table public.events enable row level security;
alter table public.ticket_orders enable row level security;

drop policy if exists "Xem sự kiện đang mở" on public.events;
create policy "Xem sự kiện đang mở"
  on public.events for select to authenticated
  using (is_active);

drop policy if exists "Xem đơn của mình" on public.ticket_orders;
create policy "Xem đơn của mình"
  on public.ticket_orders for select to authenticated
  using (auth.uid() = user_id);

revoke all on public.events from anon, authenticated;
revoke all on public.ticket_orders from anon, authenticated;
grant select on public.events to authenticated;
grant select on public.ticket_orders to authenticated;

-- 4) Giờ máy chủ (để đồng hồ đếm ngược không bị lệch theo giờ máy người dùng)
create or replace function public.server_now()
returns timestamptz
language sql stable
set search_path = ''
as $$ select now(); $$;

-- 5) Danh sách sự kiện kèm số vé còn lại
create or replace function public.list_events()
returns table (id uuid, title text, event_date timestamptz, location text, price integer, remaining integer)
language sql stable security definer
set search_path = ''
as $$
  select e.id, e.title, e.event_date, e.location, e.price,
         greatest(
           e.capacity - coalesce((
             select sum(o.quantity) from public.ticket_orders o
             where o.event_id = e.id
               and (o.status = 'paid' or (o.status = 'pending' and o.expires_at > now()))
           ), 0),
           0
         )::int as remaining
  from public.events e
  where e.is_active and (e.event_date is null or e.event_date > now())
  order by e.event_date nulls last;
$$;

-- 6) Tạo đơn: kiểm tra quyền, số lượng, giá, giữ chỗ 10 phút
create or replace function public.create_ticket_order(p_event_id uuid, p_quantity int)
returns public.ticket_orders
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_event public.events;
  v_taken int;
  v_code text;
  v_order public.ticket_orders;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  select role into v_role from public.profiles where id = v_uid;
  if v_role is null or v_role = 'member-student' then raise exception 'not_allowed'; end if;

  if p_quantity is null or p_quantity < 1 or p_quantity > 5 then raise exception 'invalid_quantity'; end if;

  -- Khóa dòng sự kiện để hai người đặt cùng lúc không bán lố số vé
  select * into v_event from public.events where id = p_event_id and is_active for update;
  if not found then raise exception 'event_not_found'; end if;
  if v_event.event_date is not null and v_event.event_date < now() then raise exception 'event_ended'; end if;

  -- Giải phóng các đơn đã quá hạn
  update public.ticket_orders set status = 'expired'
   where status = 'pending' and expires_at < now();

  -- Mỗi người chỉ giữ 1 đơn chưa thanh toán
  if exists (select 1 from public.ticket_orders where user_id = v_uid and status = 'pending') then
    raise exception 'has_pending_order';
  end if;

  select coalesce(sum(quantity), 0) into v_taken
    from public.ticket_orders
   where event_id = p_event_id and status in ('pending', 'paid');
  if v_taken + p_quantity > v_event.capacity then raise exception 'sold_out'; end if;

  loop
    v_code := 'SDEC' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    exit when not exists (select 1 from public.ticket_orders where code = v_code);
  end loop;

  insert into public.ticket_orders (user_id, event_id, quantity, amount, code, expires_at, status, paid_at)
  values (
    v_uid, p_event_id, p_quantity, v_event.price * p_quantity, v_code,
    now() + interval '10 minutes',
    case when v_event.price = 0 then 'paid' else 'pending' end,   -- vé miễn phí: xác nhận luôn
    case when v_event.price = 0 then now() end
  )
  returning * into v_order;

  return v_order;
end;
$$;

-- 7) Hủy đơn chưa thanh toán của chính mình
create or replace function public.cancel_ticket_order(p_order_id uuid)
returns void
language sql security definer
set search_path = ''
as $$
  update public.ticket_orders set status = 'cancelled'
   where id = p_order_id and user_id = auth.uid() and status = 'pending';
$$;

-- 8) Tự ghi giờ thanh toán khi admin đổi status thành 'paid'
create or replace function public.set_paid_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'paid' and old.status is distinct from 'paid' and new.paid_at is null then
    new.paid_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists ticket_orders_paid_at on public.ticket_orders;
create trigger ticket_orders_paid_at
  before update on public.ticket_orders
  for each row execute function public.set_paid_at();

-- 9) Chỉ người đã đăng nhập mới gọi được các hàm
revoke all on function public.server_now() from public, anon;
revoke all on function public.list_events() from public, anon;
revoke all on function public.create_ticket_order(uuid, int) from public, anon;
revoke all on function public.cancel_ticket_order(uuid) from public, anon;
grant execute on function public.server_now() to authenticated;
grant execute on function public.list_events() to authenticated;
grant execute on function public.create_ticket_order(uuid, int) to authenticated;
grant execute on function public.cancel_ticket_order(uuid) to authenticated;

-- 10) Ví dụ tạo sự kiện (sửa rồi chạy, hoặc nhập trong Table Editor)
-- insert into public.events (title, event_date, location, price, capacity)
-- values ('SDEC English Night', '2027-01-15 18:30+07', 'Hội trường THPT Sơn Dương', 50000, 200);
