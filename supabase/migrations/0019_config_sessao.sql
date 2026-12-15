-- ============================================================================
-- 0019_config_sessao.sql
-- Fase 1a — configuracao unica de inatividade da sessao.
--
-- O painel admin escolhe 30, 60 ou 360 minutos. O app usa o valor para
-- encerrar a sessao e limpar o cache local; o Supabase Dashboard deve manter
-- um Inactivity timeout de 360 min como backstop.
--
-- Leitura liberada a qualquer authenticated (inclusive antes do desafio MFA
-- do admin, para a tela saber o limite); escrita somente admin.
-- ============================================================================

create table if not exists public.app_seguranca (
  id boolean not null default true primary key check (id),
  inatividade_minutos integer not null default 360
    check (inatividade_minutos in (30, 60, 360)),
  updated_at timestamptz not null default now(),
  updated_by text
);

comment on table public.app_seguranca is
  'Configuracao unica de seguranca do app. Hoje: timeout de inatividade (30/60/360 min).';

insert into public.app_seguranca (id)
values (true)
on conflict (id) do nothing;

alter table public.app_seguranca enable row level security;

revoke all on public.app_seguranca from anon, authenticated;
grant select, insert, update on public.app_seguranca to authenticated;

drop policy if exists "Leitura autenticada app_seguranca" on public.app_seguranca;
create policy "Leitura autenticada app_seguranca" on public.app_seguranca
  for select to authenticated
  using (true);

drop policy if exists "Insercao admin app_seguranca" on public.app_seguranca;
create policy "Insercao admin app_seguranca" on public.app_seguranca
  for insert to authenticated
  with check (public.is_admin());

drop policy if exists "Atualizacao admin app_seguranca" on public.app_seguranca;
create policy "Atualizacao admin app_seguranca" on public.app_seguranca
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop trigger if exists set_updated_at on public.app_seguranca;
create trigger set_updated_at
  before update on public.app_seguranca
  for each row execute function public.set_updated_at();
