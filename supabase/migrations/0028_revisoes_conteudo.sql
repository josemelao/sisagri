-- ============================================================================
-- 0028_revisoes_conteudo.sql
-- Fase 5.1 — revisao periodica de conteudo (Admin "Hoje").
--
-- Guarda, por registro de colecoes periodicas, quando ele foi revisado pela
-- ultima vez e se a revisao foi dispensada. O Admin "Hoje" usa esses dados
-- para nao cobrar revisao de conteudo atemporal/historico e para permitir
-- "Marcar como revisado" ou "Nao precisa revisar" sem alterar o updated_at
-- real do conteudo.
--
-- Rollback:
--   drop table if exists public.revisoes_conteudo;
-- ============================================================================

create table if not exists public.revisoes_conteudo (
  tabela text not null,
  registro_id bigint not null,
  revisado_em timestamptz,
  revisado_por text,
  revisao_desativada boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint revisoes_conteudo_pkey primary key (tabela, registro_id),
  constraint revisoes_conteudo_tabela_check check (
    tabela in ('manuais', 'processos', 'servicos', 'sistemas', 'acessoRapido', 'veiculos')
  )
);

comment on table public.revisoes_conteudo is
  'Revisao periodica de conteudo do Admin Hoje (Fase 5.1); staff-only.';

alter table public.revisoes_conteudo enable row level security;

revoke all on table public.revisoes_conteudo from public, anon, authenticated;
grant select, insert, update on table public.revisoes_conteudo to authenticated;

drop policy if exists "revisoes_conteudo_select" on public.revisoes_conteudo;
create policy "revisoes_conteudo_select"
  on public.revisoes_conteudo
  for select
  to authenticated
  using (public.pode_editar());

drop policy if exists "revisoes_conteudo_insert" on public.revisoes_conteudo;
create policy "revisoes_conteudo_insert"
  on public.revisoes_conteudo
  for insert
  to authenticated
  with check (public.pode_editar());

drop policy if exists "revisoes_conteudo_update" on public.revisoes_conteudo;
create policy "revisoes_conteudo_update"
  on public.revisoes_conteudo
  for update
  to authenticated
  using (public.pode_editar())
  with check (public.pode_editar());
