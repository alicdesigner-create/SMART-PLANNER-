-- Smart Planner: tablas por usuario con Row Level Security.
-- Cada fila pertenece a auth.uid(); nadie puede leer ni cambiar datos de otro usuario.

create table if not exists public.tasks (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null,
  date date not null,
  time text not null,
  kind text not null check (kind in ('account', 'office', 'personal')),
  account text not null default '',
  done boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.notes (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null,
  account text not null default '',
  created date not null default current_date,
  kind text not null check (kind in ('account', 'office', 'personal')),
  done boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.accounts (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, name)
);

create index if not exists tasks_user_date_idx on public.tasks (user_id, date);
create index if not exists notes_user_idx on public.notes (user_id);

alter table public.tasks enable row level security;
alter table public.notes enable row level security;
alter table public.accounts enable row level security;

create policy "tasks: dueño" on public.tasks for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "notes: dueño" on public.notes for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "accounts: dueño" on public.accounts for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Solo usuarios autenticados acceden por la API; el rol anónimo no tiene permisos.
revoke all on public.tasks, public.notes, public.accounts from anon;
grant select, insert, update, delete on public.tasks, public.notes, public.accounts to authenticated;

-- Realtime: la app recibe avisos de cambios en estas tablas (se filtran por RLS).
alter publication supabase_realtime add table public.tasks, public.notes, public.accounts;

-- Cuaderno: fecha y hora en que se marcó hecho un pendiente (ordena las hechas arriba en el orden en que se marcaron).
alter table public.notes add column if not exists done_at timestamptz;
