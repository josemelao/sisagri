-- ============================================================================
-- 0025_muse_api_log.sql
-- Muse API (somente leitura): log minimo de auditoria das chamadas MCP.
--
-- Tabela interna, sem acesso de cliente:
--   * RLS habilitada e ZERO policies;
--   * privilégios revogados de public, anon e authenticated;
--   * escrita apenas pelo servidor (service_role) dentro da Edge Function;
--   * nao grava parametros, termos de busca, resultados, URL assinada nem PII.
--
-- Rollback:
--   drop table if exists public.muse_api_log;
-- ============================================================================

create table if not exists public.muse_api_log (
  id bigint generated always as identity primary key,
  em timestamptz not null default now(),
  ferramenta text not null,
  status text not null check (status in ('ok', 'erro')),
  codigo_erro text,
  total_itens integer check (total_itens is null or total_itens >= 0),
  duracao_ms integer check (duracao_ms is null or duracao_ms >= 0)
);

comment on table public.muse_api_log is
  'Log minimo das chamadas da Muse API (sem parametros, resultados ou PII). Escrita apenas pela Edge Function.';

create index if not exists muse_api_log_em_idx
  on public.muse_api_log (em desc);

alter table public.muse_api_log enable row level security;

revoke all on table public.muse_api_log from public, anon, authenticated;

do $$
declare
  sequencia text;
begin
  sequencia := pg_get_serial_sequence('public.muse_api_log', 'id');
  if sequencia is not null then
    execute format('revoke all on sequence %s from public, anon, authenticated', sequencia);
  end if;
end $$;
