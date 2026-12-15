-- ============================================================================
-- 10_retencao_audit_log.sql — regressao da retencao agendada (Fase 2.3)
-- ----------------------------------------------------------------------------
-- Verifica a funcao interna limpar_audit_log_agendado():
--   * existe, e security definer com search_path fixo;
--   * nao e executavel por anon, authenticated nem service_role;
--   * remove somente registros com mais de 12 meses e mantem os recentes.
-- Roda em transacao e faz ROLLBACK. Resultado esperado: falhas = 0.
-- ============================================================================

begin;

create temp table _r(grupo text, caso text, ok boolean, obtido text) on commit drop;

insert into _r
select 'estrutura', 'funcao_existe', count(*) = 1, count(*)::text
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'limpar_audit_log_agendado';

insert into _r
select 'estrutura', 'security_definer_search_path',
       count(*) = 1 and bool_and(prosecdef) and bool_and(proconfig is not null), count(*)::text
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'limpar_audit_log_agendado';

do $priv$
declare
  v_anon boolean;
  v_auth boolean;
  v_service boolean;
begin
  if not exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'limpar_audit_log_agendado'
  ) then
    insert into _r values ('privilegio', 'funcao_ausente', false, 'funcao ausente');
    return;
  end if;

  v_anon := has_function_privilege('anon', 'public.limpar_audit_log_agendado()', 'EXECUTE');
  v_auth := has_function_privilege('authenticated', 'public.limpar_audit_log_agendado()', 'EXECUTE');
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    v_service := has_function_privilege('service_role', 'public.limpar_audit_log_agendado()', 'EXECUTE');
  else
    v_service := false;
  end if;

  insert into _r values ('privilegio', 'anon_sem_execute', not v_anon, v_anon::text);
  insert into _r values ('privilegio', 'authenticated_sem_execute', not v_auth, v_auth::text);
  insert into _r values ('privilegio', 'service_role_sem_execute', not v_service, v_service::text);
end
$priv$;

insert into public.audit_log (tabela, operacao, campos, rotulo, usuario_email, em)
values
  ('avisos', 'insert', '{}'::text[], '10 probe antigo', 'teste@local', now() - interval '13 months'),
  ('avisos', 'insert', '{}'::text[], '10 probe recente', 'teste@local', now() - interval '1 month');

do $ret$
declare
  v_rem int;
  v_old int;
  v_new int;
begin
  if not exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'limpar_audit_log_agendado'
  ) then
    insert into _r values ('retencao', 'remove_antigo', false, 'funcao ausente');
    insert into _r values ('retencao', 'mantem_recente', false, 'funcao ausente');
    return;
  end if;

  select public.limpar_audit_log_agendado() into v_rem;
  select count(*) into v_old from public.audit_log where rotulo = '10 probe antigo';
  select count(*) into v_new from public.audit_log where rotulo = '10 probe recente';

  insert into _r values ('retencao', 'remove_antigo', v_old = 0 and v_rem >= 1, v_old || '/' || v_rem);
  insert into _r values ('retencao', 'mantem_recente', v_new = 1, v_new::text);
end
$ret$;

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
