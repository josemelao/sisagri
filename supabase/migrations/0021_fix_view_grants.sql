-- ============================================================================
-- 0021_fix_view_grants.sql
-- Corrige grants herdados das views publicas.
--
-- O Supabase concede privilegios padrao ao papel authenticated em objetos
-- novos. As views funcionarios_publico/veiculos_publico foram criadas na 0017
-- e herdaram INSERT/UPDATE/DELETE/TRUNCATE alem do SELECT. Como as views sao
-- owned by postgres, escrita por elas poderia furar a RLS da tabela base.
-- Aqui deixamos somente SELECT.
-- ============================================================================

revoke all on public.funcionarios_publico from authenticated;
revoke all on public.veiculos_publico from authenticated;

grant select on public.funcionarios_publico to authenticated;
grant select on public.veiculos_publico to authenticated;
