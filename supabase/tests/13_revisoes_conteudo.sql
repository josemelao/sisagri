-- ============================================================================
-- 13_revisoes_conteudo.sql — regressao da Fase 5.1
-- ----------------------------------------------------------------------------
-- Verifica a tabela public.revisoes_conteudo:
--   * existe, com PK (tabela, registro_id) e check da allowlist;
--   * RLS ligada, 3 policies para authenticated, nenhuma para anon;
--   * anon sem privilegios e authenticated sem DELETE;
--   * check rejeita tabela fora da allowlist.
-- Roda em transacao e faz ROLLBACK. Resultado esperado: falhas = 0.
-- ============================================================================

begin;

create temp table _r(grupo text, caso text, ok boolean, obtido text) on commit drop;

insert into _r
select 'estrutura', 'tabela_existe', count(*) = 1, count(*)::text
from information_schema.tables
where table_schema = 'public' and table_name = 'revisoes_conteudo';

insert into _r
select 'estrutura', 'rls_ligada', coalesce(bool_and(c.relrowsecurity), false), coalesce(bool_and(c.relrowsecurity)::text, 'null')
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'revisoes_conteudo';

insert into _r
select 'policies', 'tres_policies_authenticated',
       coalesce(count(*) = 3 and bool_and(p.roles = array['authenticated']::name[]), false),
       coalesce(count(*)::text, '0')
from pg_policies p
where p.schemaname = 'public' and p.tablename = 'revisoes_conteudo';

insert into _r
select 'privilegio', 'anon_sem_acesso',
       not has_table_privilege('anon', 'public.revisoes_conteudo', 'SELECT')
       and not has_table_privilege('anon', 'public.revisoes_conteudo', 'INSERT')
       and not has_table_privilege('anon', 'public.revisoes_conteudo', 'UPDATE'),
       'anon';

insert into _r
select 'privilegio', 'authenticated_sem_delete',
       has_table_privilege('authenticated', 'public.revisoes_conteudo', 'SELECT')
       and has_table_privilege('authenticated', 'public.revisoes_conteudo', 'INSERT')
       and has_table_privilege('authenticated', 'public.revisoes_conteudo', 'UPDATE')
       and not has_table_privilege('authenticated', 'public.revisoes_conteudo', 'DELETE'),
       'authenticated';

do $chk$
begin
  begin
    insert into public.revisoes_conteudo (tabela, registro_id) values ('avisos', 1);
    insert into _r values ('estrutura', 'check_rejeita_tabela', false, 'aceitou avisos');
  exception when check_violation then
    insert into _r values ('estrutura', 'check_rejeita_tabela', true, 'check_violation');
  end;
end
$chk$;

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
