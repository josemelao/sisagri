-- ============================================================================
-- 11_muse_api_log.sql - regressao da migration 0025 (Muse API)
-- ----------------------------------------------------------------------------
-- Roda em transacao e faz ROLLBACK. Resultado esperado: falhas = 0.
-- Verifica estrutura, RLS sem policies, privilegios negados, checks e indice.
-- ============================================================================

begin;

create temp table _r(grupo text, caso text, ok boolean, obtido text) on commit drop;

insert into _r
select 'estrutura', 'tabela_com_rls',
       count(*) = 1 and bool_and(c.relrowsecurity),
       count(*)::text || '/' || coalesce(bool_and(c.relrowsecurity)::text, 'null')
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'muse_api_log';

insert into _r
select 'estrutura', 'colunas_esperadas',
       count(*) = 7
         and bool_and(column_name in (
           'id', 'em', 'ferramenta', 'status', 'codigo_erro', 'total_itens', 'duracao_ms'
         )),
       count(*)::text
from information_schema.columns
where table_schema = 'public' and table_name = 'muse_api_log';

insert into _r
select 'estrutura', 'indice_em',
       count(*) = 1,
       count(*)::text
from pg_indexes
where schemaname = 'public'
  and tablename = 'muse_api_log'
  and indexname = 'muse_api_log_em_idx';

insert into _r
select 'rls', 'zero_policies',
       count(*) = 0,
       count(*)::text
from pg_policies
where schemaname = 'public' and tablename = 'muse_api_log';

do $priv$
declare
  v_anon boolean;
  v_auth boolean;
  v_seq_anon boolean;
  v_seq_auth boolean;
  v_seq text;
begin
  v_anon := has_table_privilege('anon', 'public.muse_api_log', 'select')
         or has_table_privilege('anon', 'public.muse_api_log', 'insert')
         or has_table_privilege('anon', 'public.muse_api_log', 'update')
         or has_table_privilege('anon', 'public.muse_api_log', 'delete');
  v_auth := has_table_privilege('authenticated', 'public.muse_api_log', 'select')
         or has_table_privilege('authenticated', 'public.muse_api_log', 'insert')
         or has_table_privilege('authenticated', 'public.muse_api_log', 'update')
         or has_table_privilege('authenticated', 'public.muse_api_log', 'delete');

  insert into _r values ('privilegio', 'anon_sem_tabela', not v_anon, v_anon::text);
  insert into _r values ('privilegio', 'authenticated_sem_tabela', not v_auth, v_auth::text);

  v_seq := pg_get_serial_sequence('public.muse_api_log', 'id');
  if v_seq is not null then
    v_seq_anon := has_sequence_privilege('anon', v_seq, 'usage')
               or has_sequence_privilege('anon', v_seq, 'select');
    v_seq_auth := has_sequence_privilege('authenticated', v_seq, 'usage')
               or has_sequence_privilege('authenticated', v_seq, 'select');
    insert into _r values ('privilegio', 'anon_sem_sequence', not v_seq_anon, v_seq_anon::text);
    insert into _r values ('privilegio', 'authenticated_sem_sequence', not v_seq_auth, v_seq_auth::text);
  else
    insert into _r values ('privilegio', 'sequence_identidade', false, 'sequencia ausente');
  end if;
end
$priv$;

do $checks$
declare
  v_ok boolean;
begin
  v_ok := false;
  begin
    insert into public.muse_api_log (ferramenta, status)
    values ('probe', 'invalido');
  exception when check_violation then
    v_ok := true;
  end;
  insert into _r values ('check', 'status_invalido_rejeitado', v_ok, v_ok::text);

  v_ok := false;
  begin
    insert into public.muse_api_log (ferramenta, status, total_itens)
    values ('probe', 'ok', -1);
  exception when check_violation then
    v_ok := true;
  end;
  insert into _r values ('check', 'total_negativo_rejeitado', v_ok, v_ok::text);

  v_ok := false;
  begin
    insert into public.muse_api_log (ferramenta, status, duracao_ms)
    values ('probe', 'ok', -1);
  exception when check_violation then
    v_ok := true;
  end;
  insert into _r values ('check', 'duracao_negativa_rejeitada', v_ok, v_ok::text);

  insert into public.muse_api_log (ferramenta, status, codigo_erro, total_itens, duracao_ms)
  values ('probe', 'ok', null, 0, 1);
  insert into _r values ('insert', 'servidor_grava', true, 'ok');
end
$checks$;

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
