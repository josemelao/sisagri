-- ============================================================================
-- 14_hardening_privilegios.sql — regressao do hardening (deep analysis 2026-12-17)
-- ----------------------------------------------------------------------------
-- Verifica:
--   * app_admins sem grants para anon/authenticated;
--   * admin_settings com select/insert/update e sem delete para authenticated;
--   * default privileges de public/postgres sem anon/authenticated;
--   * funcoes de trigger sem execute para anon/authenticated;
--   * triggers de auditoria/updated_at continuam funcionando.
-- Roda em transacao e faz ROLLBACK. Resultado esperado: falhas = 0.
-- ============================================================================

begin;

create temp table _r(grupo text, caso text, ok boolean, obtido text) on commit drop;

insert into _r
select 'app_admins', 'sem_grants_cliente',
       not has_table_privilege('anon', 'public.app_admins', 'SELECT')
       and not has_table_privilege('anon', 'public.app_admins', 'INSERT')
       and not has_table_privilege('anon', 'public.app_admins', 'UPDATE')
       and not has_table_privilege('anon', 'public.app_admins', 'DELETE')
       and not has_table_privilege('authenticated', 'public.app_admins', 'SELECT')
       and not has_table_privilege('authenticated', 'public.app_admins', 'INSERT')
       and not has_table_privilege('authenticated', 'public.app_admins', 'UPDATE')
       and not has_table_privilege('authenticated', 'public.app_admins', 'DELETE'),
       'app_admins';

insert into _r
select 'admin_settings', 'authenticated_sem_delete',
       has_table_privilege('authenticated', 'public.admin_settings', 'SELECT')
       and has_table_privilege('authenticated', 'public.admin_settings', 'INSERT')
       and has_table_privilege('authenticated', 'public.admin_settings', 'UPDATE')
       and not has_table_privilege('authenticated', 'public.admin_settings', 'DELETE')
       and not has_table_privilege('anon', 'public.admin_settings', 'SELECT'),
       'admin_settings';

insert into _r
select 'default_acl', 'sem_anon_authenticated_em_public',
       count(*) = 0,
       coalesce(count(*)::text, '0')
from pg_default_acl d
join pg_namespace n on n.oid = d.defaclnamespace
join pg_roles owner_role on owner_role.oid = d.defaclrole
cross join lateral aclexplode(d.defaclacl) a
left join pg_roles grantee on grantee.oid = a.grantee
where n.nspname = 'public'
  and owner_role.rolname = 'postgres'
  and grantee.rolname in ('anon', 'authenticated');

insert into _r
select 'trigger_fns', 'sem_execute_cliente',
       not has_function_privilege('anon', 'public.registrar_auditoria()', 'EXECUTE')
       and not has_function_privilege('authenticated', 'public.registrar_auditoria()', 'EXECUTE')
       and not has_function_privilege('anon', 'public.registrar_auditoria_config()', 'EXECUTE')
       and not has_function_privilege('authenticated', 'public.registrar_auditoria_config()', 'EXECUTE')
       and not has_function_privilege('anon', 'public.set_updated_at()', 'EXECUTE')
       and not has_function_privilege('authenticated', 'public.set_updated_at()', 'EXECUTE'),
       'trigger_fns';

-- Trigger de auditoria continua disparando mesmo sem EXECUTE para authenticated.
insert into public.manuais (titulo, categoria, descricao, publish_status)
values ('TESTE HARDENING 0029', 'teste', 'trigger de auditoria', 'draft');

insert into _r
select 'trigger', 'auditoria_continua',
       count(*) >= 1,
       coalesce(count(*)::text, '0')
from public.audit_log
where tabela = 'manuais'
  and rotulo = 'TESTE HARDENING 0029';

select grupo, caso, obtido
from _r
where not ok
order by grupo, caso;

select
  count(*) as casos,
  count(*) filter (where ok) as ok,
  count(*) filter (where not ok) as falhas
from _r;

rollback;
