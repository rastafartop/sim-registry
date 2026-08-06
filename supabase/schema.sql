-- =====================================================================
-- SIM-Реестр — схема Supabase
-- Выполнить целиком в SQL Editor вашего Supabase-проекта.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Таблицы
-- ---------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  username text not null unique,
  role text not null default 'employee' check (role in ('admin','employee')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.positions (
  brand text not null,
  category text not null,
  qty integer not null default 0,
  threshold integer not null default 20,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (brand, category)
);

create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id),
  employee_name text not null,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  status text not null default 'open' check (status in ('open','closed')),
  forced_by text,
  force_reason text
);

create table if not exists public.movements (
  id uuid primary key default gen_random_uuid(),
  ts timestamptz not null default now(),
  shift_id uuid references public.shifts(id),
  employee_id uuid not null references public.profiles(id),
  employee_name text not null,
  brand text not null,
  category text not null,
  qty integer not null,
  signed_qty integer,
  type text not null check (type in ('Поступление','Списание','Корректировка','Отмена')),
  status text not null default 'active' check (status in ('active','cancelled')),
  comment text default '',
  related_id uuid,
  cancelled_by text,
  cancelled_at timestamptz,
  cancel_reason text
);

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  ts timestamptz not null default now(),
  actor text not null,
  action text not null,
  details text,
  old_value text,
  new_value text,
  reason text
);

create index if not exists idx_movements_ts on public.movements (ts desc);
create index if not exists idx_shifts_status on public.shifts (status);
create index if not exists idx_audit_ts on public.audit_log (ts desc);

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
-- Профили читаемы даже анонимно (нужно для экрана входа со списком
-- сотрудников — там нет ничего чувствительного, PIN хранится только
-- как пароль в auth.users, не в этой таблице).
-- Остальные таблицы — только для авторизованных.
-- Прямых INSERT/UPDATE/DELETE политик нет нигде: все изменения идут
-- через SECURITY DEFINER RPC-функции ниже, которые сами проверяют права.

alter table public.profiles enable row level security;
alter table public.positions enable row level security;
alter table public.shifts enable row level security;
alter table public.movements enable row level security;
alter table public.audit_log enable row level security;

drop policy if exists "profiles are publicly readable" on public.profiles;
create policy "profiles are publicly readable" on public.profiles
  for select using (true);

drop policy if exists "positions read (auth)" on public.positions;
create policy "positions read (auth)" on public.positions
  for select using (auth.role() = 'authenticated');

drop policy if exists "shifts read (auth)" on public.shifts;
create policy "shifts read (auth)" on public.shifts
  for select using (auth.role() = 'authenticated');

drop policy if exists "movements read (auth)" on public.movements;
create policy "movements read (auth)" on public.movements
  for select using (auth.role() = 'authenticated');

drop policy if exists "audit read (auth)" on public.audit_log;
create policy "audit read (auth)" on public.audit_log
  for select using (auth.role() = 'authenticated');

-- ---------------------------------------------------------------------
-- Начальные позиции склада (6 = 2 бренда × 3 категории)
-- ---------------------------------------------------------------------

insert into public.positions (brand, category, qty, threshold, updated_by)
select b, c, 0, 20, 'Система'
from unnest(array['tele2','altel']) as b
cross join unnest(array['mnp','zamena','sp500']) as c
on conflict (brand, category) do nothing;

-- ---------------------------------------------------------------------
-- RPC-функции (SECURITY DEFINER — сами проверяют права вызывающего)
-- ---------------------------------------------------------------------

create or replace function public.open_shift()
returns public.shifts
language plpgsql security definer set search_path = public
as $$
declare
  prof public.profiles;
  existing public.shifts;
  new_shift public.shifts;
begin
  select * into prof from public.profiles where id = auth.uid();
  if prof.id is null or not prof.active then
    raise exception 'Пользователь не найден или заблокирован';
  end if;

  select * into existing from public.shifts where status = 'open' limit 1;
  if existing.id is not null then
    raise exception 'Уже есть открытая смена (сотрудник %)', existing.employee_name;
  end if;

  insert into public.shifts (employee_id, employee_name, status)
  values (prof.id, prof.name, 'open')
  returning * into new_shift;

  insert into public.audit_log (actor, action, details)
  values (prof.name, 'Открытие смены', 'Смена #' || substr(new_shift.id::text, 1, 6) || ' открыта');

  return new_shift;
end;
$$;

create or replace function public.close_shift(p_shift_id uuid)
returns public.shifts
language plpgsql security definer set search_path = public
as $$
declare
  prof public.profiles;
  shift public.shifts;
  reports_count int;
begin
  select * into prof from public.profiles where id = auth.uid();
  if prof.id is null then raise exception 'Доступ запрещён'; end if;

  select * into shift from public.shifts where id = p_shift_id;
  if shift.id is null then raise exception 'Смена не найдена'; end if;
  if shift.employee_id <> prof.id then raise exception 'Нельзя закрыть чужую смену'; end if;
  if shift.status <> 'open' then raise exception 'Смена уже закрыта'; end if;

  select count(*) into reports_count from public.movements where shift_id = shift.id;

  update public.shifts set status = 'closed', closed_at = now()
  where id = shift.id returning * into shift;

  insert into public.audit_log (actor, action, details)
  values (prof.name, 'Закрытие смены', 'Смена #' || substr(shift.id::text,1,6) || ' закрыта, отчётов внесено: ' || reports_count);

  return shift;
end;
$$;

create or replace function public.force_close_shift(p_shift_id uuid, p_reason text)
returns public.shifts
language plpgsql security definer set search_path = public
as $$
declare
  admin_prof public.profiles;
  shift public.shifts;
begin
  select * into admin_prof from public.profiles where id = auth.uid();
  if admin_prof.id is null or admin_prof.role <> 'admin' then
    raise exception 'Требуются права администратора';
  end if;

  select * into shift from public.shifts where id = p_shift_id and status = 'open';
  if shift.id is null then raise exception 'Открытая смена не найдена'; end if;

  update public.shifts
  set status = 'closed', closed_at = now(), forced_by = admin_prof.name, force_reason = p_reason
  where id = shift.id returning * into shift;

  insert into public.audit_log (actor, action, details, reason)
  values (admin_prof.name, 'Принудительное закрытие смены', 'Смена сотрудника ' || shift.employee_name, p_reason);

  return shift;
end;
$$;

create or replace function public.submit_report(p_brand text, p_category text, p_qty int)
returns public.movements
language plpgsql security definer set search_path = public
as $$
declare
  prof public.profiles;
  shift public.shifts;
  mv public.movements;
begin
  select * into prof from public.profiles where id = auth.uid();
  if prof.id is null or not prof.active then raise exception 'Доступ запрещён'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Количество должно быть больше нуля'; end if;

  select * into shift from public.shifts where status = 'open' and employee_id = prof.id limit 1;
  if shift.id is null then raise exception 'Нет открытой смены'; end if;

  update public.positions set qty = qty - p_qty, updated_at = now(), updated_by = prof.name
  where brand = p_brand and category = p_category;
  if not found then raise exception 'Неизвестная позиция %/%', p_brand, p_category; end if;

  insert into public.movements (shift_id, employee_id, employee_name, brand, category, qty, type, status, comment)
  values (shift.id, prof.id, prof.name, p_brand, p_category, p_qty, 'Списание', 'active', '')
  returning * into mv;

  return mv;
end;
$$;

create or replace function public.add_receipt(p_brand text, p_category text, p_qty int)
returns public.movements
language plpgsql security definer set search_path = public
as $$
declare
  admin_prof public.profiles;
  mv public.movements;
begin
  select * into admin_prof from public.profiles where id = auth.uid();
  if admin_prof.id is null or admin_prof.role <> 'admin' then
    raise exception 'Требуются права администратора';
  end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Количество должно быть больше нуля'; end if;

  update public.positions set qty = qty + p_qty, updated_at = now(), updated_by = admin_prof.name
  where brand = p_brand and category = p_category;
  if not found then raise exception 'Неизвестная позиция'; end if;

  insert into public.movements (employee_id, employee_name, brand, category, qty, type, status, comment)
  values (admin_prof.id, admin_prof.name, p_brand, p_category, p_qty, 'Поступление', 'active', 'Поступление на склад')
  returning * into mv;

  insert into public.audit_log (actor, action, details)
  values (admin_prof.name, 'Поступление', '+' || p_qty || ' (' || p_brand || '/' || p_category || ')');

  return mv;
end;
$$;

create or replace function public.add_correction(p_brand text, p_category text, p_delta int, p_reason text)
returns public.movements
language plpgsql security definer set search_path = public
as $$
declare
  admin_prof public.profiles;
  old_qty int;
  new_qty int;
  mv public.movements;
begin
  select * into admin_prof from public.profiles where id = auth.uid();
  if admin_prof.id is null or admin_prof.role <> 'admin' then
    raise exception 'Требуются права администратора';
  end if;
  if p_reason is null or length(trim(p_reason)) = 0 then raise exception 'Укажите причину'; end if;

  select qty into old_qty from public.positions where brand = p_brand and category = p_category for update;
  if not found then raise exception 'Неизвестная позиция'; end if;
  new_qty := old_qty + p_delta;

  update public.positions set qty = new_qty, updated_at = now(), updated_by = admin_prof.name
  where brand = p_brand and category = p_category;

  insert into public.movements (employee_id, employee_name, brand, category, qty, signed_qty, type, status, comment)
  values (admin_prof.id, admin_prof.name, p_brand, p_category, abs(p_delta), p_delta, 'Корректировка', 'active', p_reason)
  returning * into mv;

  insert into public.audit_log (actor, action, details, old_value, new_value, reason)
  values (
    admin_prof.name, 'Корректировка остатка',
    (case when p_delta > 0 then '+' else '' end) || p_delta || ' (' || p_brand || '/' || p_category || ')',
    old_qty::text, new_qty::text, p_reason
  );

  return mv;
end;
$$;

create or replace function public.update_threshold(p_brand text, p_category text, p_value int)
returns public.positions
language plpgsql security definer set search_path = public
as $$
declare
  admin_prof public.profiles;
  pos public.positions;
begin
  select * into admin_prof from public.profiles where id = auth.uid();
  if admin_prof.id is null or admin_prof.role <> 'admin' then
    raise exception 'Требуются права администратора';
  end if;

  update public.positions set threshold = p_value
  where brand = p_brand and category = p_category returning * into pos;
  if not found then raise exception 'Неизвестная позиция'; end if;
  return pos;
end;
$$;

create or replace function public.cancel_movement(p_movement_id uuid, p_reason text)
returns public.movements
language plpgsql security definer set search_path = public
as $$
declare
  admin_prof public.profiles;
  mv public.movements;
  sign int;
  cancel_mv public.movements;
begin
  select * into admin_prof from public.profiles where id = auth.uid();
  if admin_prof.id is null or admin_prof.role <> 'admin' then
    raise exception 'Требуются права администратора';
  end if;
  if p_reason is null or length(trim(p_reason)) = 0 then raise exception 'Укажите причину отмены'; end if;

  select * into mv from public.movements where id = p_movement_id;
  if mv.id is null then raise exception 'Операция не найдена'; end if;
  if mv.status = 'cancelled' then raise exception 'Операция уже отменена'; end if;
  if mv.type = 'Отмена' then raise exception 'Нельзя отменить операцию отмены'; end if;

  if mv.type = 'Списание' then sign := mv.qty;
  elsif mv.type = 'Поступление' then sign := -mv.qty;
  else sign := -coalesce(mv.signed_qty, mv.qty);
  end if;

  update public.positions set qty = qty + sign, updated_at = now(), updated_by = admin_prof.name
  where brand = mv.brand and category = mv.category;

  update public.movements
  set status = 'cancelled', cancelled_by = admin_prof.name, cancelled_at = now(), cancel_reason = p_reason
  where id = mv.id;

  insert into public.movements (employee_id, employee_name, brand, category, qty, type, status, comment, related_id)
  values (admin_prof.id, admin_prof.name, mv.brand, mv.category, mv.qty, 'Отмена', 'active', 'Отмена операции: ' || p_reason, mv.id)
  returning * into cancel_mv;

  insert into public.audit_log (actor, action, details, reason)
  values (
    admin_prof.name, 'Отмена операции',
    mv.type || ' (' || mv.qty || ' шт, ' || mv.brand || '/' || mv.category || ') от ' || mv.employee_name,
    p_reason
  );

  return cancel_mv;
end;
$$;

create or replace function public.toggle_employee_active(p_user_id uuid)
returns public.profiles
language plpgsql security definer set search_path = public
as $$
declare
  admin_prof public.profiles;
  target public.profiles;
begin
  select * into admin_prof from public.profiles where id = auth.uid();
  if admin_prof.id is null or admin_prof.role <> 'admin' then
    raise exception 'Требуются права администратора';
  end if;
  if p_user_id = admin_prof.id then raise exception 'Нельзя заблокировать самого себя'; end if;

  update public.profiles set active = not active where id = p_user_id returning * into target;
  if not found then raise exception 'Сотрудник не найден'; end if;

  insert into public.audit_log (actor, action, details)
  values (
    admin_prof.name,
    case when target.active then 'Разблокировка сотрудника' else 'Блокировка сотрудника' end,
    target.name
  );

  return target;
end;
$$;

grant execute on function
  public.open_shift(), public.close_shift(uuid), public.force_close_shift(uuid, text),
  public.submit_report(text, text, int), public.add_receipt(text, text, int),
  public.add_correction(text, text, int, text), public.update_threshold(text, text, int),
  public.cancel_movement(uuid, text), public.toggle_employee_active(uuid)
to authenticated;

-- ---------------------------------------------------------------------
-- Realtime: включить публикацию изменений для живой синхронизации
-- ---------------------------------------------------------------------
-- Если публикация supabase_realtime уже включает "all tables" в вашем
-- проекте — эти строки не нужны/не навредят (можно пропустить при ошибке
-- "already member of publication").

alter publication supabase_realtime add table
  public.positions, public.shifts, public.movements, public.audit_log, public.profiles;
