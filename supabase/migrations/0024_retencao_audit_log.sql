-- ============================================================================
-- 0024_retencao_audit_log.sql
-- Fase 2.3 — funcao interna para limpeza mensal do audit_log (12 meses).
--
-- A RPC publica `limpar_audit_log(p_meses)` (0016) continua restrita a admin
-- autenticado (pode_editar/is_admin). Esta funcao interna e para agendamento
-- pelo dono do banco (pg_cron/postgres), sem JWT de usuario:
--   * security definer com search_path fixo;
--   * sem EXECUTE para public/anon/authenticated/service_role;
--   * apaga somente registros com mais de 12 meses.
--
-- O agendamento com pg_cron NAO e habilitado por esta migration (extensao
-- precisa ser habilitada no Dashboard). Rotina manual e SQL de agendamento
-- estao documentados no repo privado:
--   docs/operacao/retencao-audit-log.md
-- ============================================================================

create or replace function public.limpar_audit_log_agendado()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_removidos integer := 0;
begin
  delete from public.audit_log
   where em < now() - interval '12 months';

  get diagnostics v_removidos = row_count;
  return v_removidos;
end;
$$;

comment on function public.limpar_audit_log_agendado() is
  'Limpeza interna do audit_log com retencao de 12 meses; executavel apenas pelo owner/agendamento.';

revoke all on function public.limpar_audit_log_agendado() from public, anon, authenticated, service_role;
