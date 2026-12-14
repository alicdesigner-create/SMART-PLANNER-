-- Agenda API: deja que Claude (desde cualquier proyecto de Teso Graphics) vea y agregue eventos
-- en Smart Planner sin la sesión del navegador. Protegida con un token que viaja en el header
-- "x-agenda-token" (lo inyecta el entorno de Claude como Network secret; nunca va en el código).
-- En la base solo se guarda el sha256 del token.
-- Solo puede: listar eventos (máx. 92 días), agregar eventos y borrar los que ella misma creó (id 'agenda-...').
-- Aplicado en Supabase el 14 dic 2026. Uso: skill agenda-smart-planner (POST /rest/v1/rpc/agenda_*).

create table if not exists public.agenda_api_keys (
  key_hash text primary key,
  label text not null,
  owner uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.agenda_api_keys enable row level security;
revoke all on public.agenda_api_keys from anon, authenticated;

-- Devuelve el dueño del token del header, o falla.
create or replace function public.agenda_owner() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare
  tok text := coalesce(current_setting('request.headers', true)::json ->> 'x-agenda-token', '');
  who uuid;
begin
  if length(tok) >= 32 then
    select owner into who from agenda_api_keys where key_hash = encode(sha256(convert_to(tok, 'UTF8')), 'hex');
  end if;
  if who is null then raise exception 'agenda: token inválido o ausente' using errcode = '28000'; end if;
  return who;
end $$;

create or replace function public.agenda_listar(desde date, hasta date)
returns table (evento_id text, titulo text, fecha date, hora text, tipo text, cuenta text, hecho boolean)
language plpgsql stable security definer set search_path = public as $$
declare who uuid := agenda_owner();
begin
  if hasta < desde or hasta - desde > 92 then raise exception 'agenda: rango inválido (máx. 92 días)'; end if;
  return query select t.id, t.title, t.date, t.time, t.kind, t.account, t.done
    from tasks t where t.user_id = who and t.date between desde and hasta order by t.date, t.time;
end $$;

create or replace function public.agenda_agregar(titulo text, fecha date, hora text default '', tipo text default 'office', cuenta text default '')
returns text
language plpgsql volatile security definer set search_path = public as $$
declare who uuid := agenda_owner(); new_id text := 'agenda-' || gen_random_uuid()::text;
begin
  titulo := btrim(coalesce(titulo, ''));
  hora := coalesce(hora, '');
  if titulo = '' or length(titulo) > 200 then raise exception 'agenda: título vacío o muy largo'; end if;
  if hora <> '' and hora !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'agenda: hora debe ser HH:MM (24h) o vacía'; end if;
  if tipo not in ('account', 'office', 'personal') then raise exception 'agenda: tipo debe ser account, office o personal'; end if;
  if fecha < current_date - 1 or fecha > current_date + 730 then raise exception 'agenda: fecha fuera de rango'; end if;
  insert into tasks (id, user_id, title, date, time, kind, account, done)
    values (new_id, who, titulo, fecha, hora, tipo, case when tipo = 'account' then coalesce(cuenta, '') else '' end, false);
  return new_id;
end $$;

create or replace function public.agenda_borrar(evento_id text)
returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare who uuid := agenda_owner();
begin
  if evento_id not like 'agenda-%' then raise exception 'agenda: solo se pueden borrar eventos creados por la API'; end if;
  delete from tasks where id = evento_id and user_id = who;
  return found;
end $$;

revoke all on function public.agenda_owner() from public, anon, authenticated;
revoke all on function public.agenda_listar(date, date) from public;
revoke all on function public.agenda_agregar(text, date, text, text, text) from public;
revoke all on function public.agenda_borrar(text) from public;
grant execute on function public.agenda_listar(date, date) to anon;
grant execute on function public.agenda_agregar(text, date, text, text, text) to anon;
grant execute on function public.agenda_borrar(text) to anon;

-- Registrar un token (se hace una vez, con el hash, nunca el token):
-- insert into public.agenda_api_keys (key_hash, label, owner) values ('<sha256 hex>', 'Claude proyectos Teso', '<user uuid>');

-- Registro del token del entorno de Claude sin que el token pase por ningún chat ni archivo:
-- Alirio pone un valor largo inventado por él en Network secrets (header x-agenda-token).
-- Mientras la ventana de registro esté abierta, la primera llamada a agenda_registrar() guarda su hash y cierra la ventana.
create table if not exists public.agenda_enrollment (
  owner uuid primary key references auth.users (id) on delete cascade,
  label text not null,
  open_until timestamptz not null
);
alter table public.agenda_enrollment enable row level security;
revoke all on public.agenda_enrollment from anon, authenticated;

create or replace function public.agenda_registrar() returns text
language plpgsql volatile security definer set search_path = public as $$
declare
  tok text := coalesce(current_setting('request.headers', true)::json ->> 'x-agenda-token', '');
  e agenda_enrollment;
begin
  if length(tok) < 32 then raise exception 'agenda: falta el header x-agenda-token (mín. 32 caracteres)'; end if;
  select * into e from agenda_enrollment where open_until > now() order by open_until desc limit 1;
  if e.owner is null then raise exception 'agenda: no hay registro abierto'; end if;
  insert into agenda_api_keys (key_hash, label, owner)
    values (encode(sha256(convert_to(tok, 'UTF8')), 'hex'), e.label, e.owner) on conflict (key_hash) do nothing;
  delete from agenda_enrollment where owner = e.owner;
  return 'registrado: ' || e.label;
end $$;
revoke all on function public.agenda_registrar() from public, authenticated;
grant execute on function public.agenda_registrar() to anon;

-- Abrir una ventana de registro (desde el SQL editor):
-- insert into public.agenda_enrollment (owner, label, open_until) values ('<user uuid>', 'Entorno Default de Claude', now() + interval '3 days')
--   on conflict (owner) do update set label = excluded.label, open_until = excluded.open_until;
