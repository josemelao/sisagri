-- ============================================================================
-- 0029_hardening_privilegios.sql
-- Deep analysis de seguranca (2026-12-17) — hardening de privilegios.
--
-- 1. app_admins: acesso somente por funcoes SECURITY DEFINER / Edge Function
--    (service_role); remove grants desnecessarios de anon/authenticated.
-- 2. admin_settings: mantem apenas SELECT/INSERT/UPDATE para authenticated
--    (nao existe policy de DELETE).
-- 3. Default privileges do schema public (role postgres): novos objetos nao
--    herdam mais grants automaticos para anon/authenticated; cada migration
--    deve conceder explicitamente o que precisa.
-- 4. Funcoes de trigger nao ficam executaveis por anon/authenticated.
--
-- Aplicar primeiro no supabase-teste; em producao, rodar pelo SQL Editor ou
-- MCP autorizado e registrar em supabase_migrations.schema_migrations.
--
-- Rollback (restaura os grants/defaults anteriores):
--   grant all on table public.app_admins to authenticated;
--   grant delete on table public.admin_settings to authenticated;
--   alter default privileges for role postgres in schema public grant all
--     on tables to anon, authenticated;
--   alter default privileges for role postgres in schema public grant all
--     on sequences to anon, authenticated;
--   alter default privileges for role postgres in schema public grant execute
--     on functions to anon, authenticated;
--   grant execute on function public.registrar_auditoria() to authenticated;
--   grant execute on function public.registrar_auditoria_config() to authenticated;
--   grant execute on function public.set_updated_at() to authenticated;
-- ============================================================================

-- 1) app_admins: sem acesso direto de cliente
revoke all on table public.app_admins from public, anon, authenticated;

-- 2) admin_settings: somente o necessario para as policies existentes
revoke all on table public.admin_settings from public, anon, authenticated;
grant select, insert, update on table public.admin_settings to authenticated;

-- 3) default privileges para futuros objetos criados por postgres em public
alter default privileges for role postgres in schema public
  revoke all on tables from public, anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from public, anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on functions from public, anon, authenticated;

-- 4) funcoes de trigger nao precisam de EXECUTE exposto
revoke all on function public.registrar_auditoria() from public, anon, authenticated;
revoke all on function public.registrar_auditoria_config() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
