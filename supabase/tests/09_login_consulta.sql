-- ============================================================================
-- 09_login_consulta.sql — regressao da fase 1a
-- ----------------------------------------------------------------------------
-- Cobre o estado criado por 0017 a 0023 no projeto de teste:
--   * anon sem grants/policies de conteudo/Storage;
--   * consulta le todo o publicado no index, incluindo PII e escala de ferias;
--     as views publicas continuam existindo sem PII;
--   * servidor le tudo e escreve sem excluir;
--   * admin le/escreve/exclui e exige aal2 quando tem fator TOTP verificado;
--   * app_seguranca e auditoria de configuracao.
--
-- Pre-requisito: seed do 00b_seed_dados.sql (1 published + 1 draft por
-- colecao) e as contas de auth do 00a. Roda em transacao e faz ROLLBACK.
-- Resultado esperado: nenhuma linha com "falhas" > 0.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Estrutura: anon fechado, views sem PII, funcoes e policies
-- ---------------------------------------------------------------------------
create temp table _r(grupo text, caso text, ok boolean, obtido text) on commit drop;
grant insert on _r to authenticated;

insert into _r
select 'estrutura', 'anon_policies_public', count(*) = 0,
       count(*)::text
from pg_policies
where schemaname = 'public' and roles::text like '%anon%';

insert into _r
select 'estrutura', 'anon_grants_public', count(*) = 0,
       count(*)::text
from information_schema.role_table_grants
where table_schema = 'public' and grantee = 'anon';

insert into _r
select 'estrutura', 'anon_policies_storage', count(*) = 0,
       count(*)::text
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and roles::text like '%anon%';

insert into _r
select 'estrutura', 'view_funcionarios_sem_pii', count(*) = 0,
       count(*)::text
from information_schema.columns
where table_schema = 'public' and table_name = 'funcionarios_publico'
  and column_name in ('cpf', 'telefone', 'email', 'chassi', 'renavam');

insert into _r
select 'estrutura', 'view_veiculos_sem_pii', count(*) = 0,
       count(*)::text
from information_schema.columns
where table_schema = 'public' and table_name = 'veiculos_publico'
  and column_name in ('cpf', 'telefone', 'email', 'chassi', 'renavam');

insert into _r
select 'estrutura', 'views_so_select_authenticated',
       count(*) filter (where privilege_type <> 'SELECT') = 0,
       string_agg(distinct privilege_type, ',')::text
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('funcionarios_publico', 'veiculos_publico')
  and grantee = 'authenticated';

insert into _r
select 'estrutura', 'funcoes_role',
       count(*) = 3
       and bool_and(prosecdef)
       and bool_and(provolatile = 's')
       and bool_and(proconfig is not null),
       count(*)::text
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('is_admin', 'pode_editar', 'pode_consultar');

insert into _r
select 'estrutura', 'app_seguranca_estrutura',
       count(*) = 1 and bool_and(relrowsecurity),
       count(*)::text
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname = 'app_seguranca';

insert into _r
select 'estrutura', 'app_seguranca_policies', count(*) = 3, count(*)::text
from pg_policies
where schemaname = 'public' and tablename = 'app_seguranca';

insert into _r
select 'estrutura', 'audit_config_triggers', count(*) = 2, count(*)::text
from pg_trigger
where tgname = 'auditar_alteracoes_config' and not tgisinternal;

insert into _r
select 'estrutura', 'storage_sem_anon', count(*) = 0, count(*)::text
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and roles::text like '%anon%';

-- ---------------------------------------------------------------------------
-- Baseline de linhas (lido como postgres, antes de trocar de papel)
-- ---------------------------------------------------------------------------
create temp table _base(tabela text primary key, pub int, draft int) on commit drop;
grant select on _base to authenticated;

insert into _base
select 'acesso_rapido', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.acesso_rapido
union all select 'agenda_eventos', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.agenda_eventos
union all select 'arquivos', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.arquivos
union all select 'avisos', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.avisos
union all select 'escala_ferias', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.escala_ferias
union all select 'funcionarios', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.funcionarios
union all select 'info_juridico', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.info_juridico
union all select 'info_municipio', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.info_municipio
union all select 'info_orgaos', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.info_orgaos
union all select 'manuais', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.manuais
union all select 'processos', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.processos
union all select 'servicos', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.servicos
union all select 'sistemas', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.sistemas
union all select 'veiculos', count(*) filter (where publish_status = 'published'), count(*) filter (where publish_status = 'draft') from public.veiculos;

-- ---------------------------------------------------------------------------
-- Matriz de SELECT por persona
-- ---------------------------------------------------------------------------
do $matriz$
declare
  p record;
  t record;
  v_pub int;
  v_draft int;
  v_esp_pub int;
  v_esp_draft int;
  v_view int;
begin
  for p in
    select * from (values
      ('sem_papel', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}'),
      ('consulta',  '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}'),
      ('servidor',  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}'),
      ('admin',     '{"sub":"fc124783-4dc3-46ec-9677-3b15282a7220","role":"authenticated"}')
    ) as x(nome, claims)
  loop
    for t in select * from _base order by tabela loop
      execute 'set local role authenticated';
      perform set_config('request.jwt.claims', p.claims, true);
      execute format('select count(*) filter (where publish_status = ''published''), count(*) filter (where publish_status = ''draft'') from public.%I', t.tabela)
        into v_pub, v_draft;
      execute 'reset role';

      if p.nome = 'sem_papel' then
        v_esp_pub := 0;
        v_esp_draft := 0;
      elsif p.nome = 'consulta' then
        v_esp_pub := t.pub;
        v_esp_draft := 0;
      else
        v_esp_pub := t.pub;
        v_esp_draft := t.draft;
      end if;

      insert into _r values (
        'select:' || p.nome,
        t.tabela,
        v_pub = v_esp_pub and v_draft = v_esp_draft,
        v_pub || ' publicado, ' || v_draft || ' rascunho (esperado ' || v_esp_pub || '/' || v_esp_draft || ')'
      );
    end loop;

    -- Views publicas de funcionarios/veiculos
    execute 'set local role authenticated';
    perform set_config('request.jwt.claims', p.claims, true);
    execute 'select count(*) from public.funcionarios_publico' into v_view;
    execute 'reset role';

    insert into _r values (
      'select:' || p.nome,
      'funcionarios_publico',
      v_view = case when p.nome in ('consulta','servidor','admin') then (select pub from _base where tabela='funcionarios') else 0 end,
      v_view::text
    );

    execute 'set local role authenticated';
    perform set_config('request.jwt.claims', p.claims, true);
    execute 'select count(*) from public.veiculos_publico' into v_view;
    execute 'reset role';

    insert into _r values (
      'select:' || p.nome,
      'veiculos_publico',
      v_view = case when p.nome in ('consulta','servidor','admin') then (select pub from _base where tabela='veiculos') else 0 end,
      v_view::text
    );
  end loop;
end
$matriz$;

-- ---------------------------------------------------------------------------
-- PII publicada: consulta le CPF, chassi e RENAVAM no index (dados sinteticos
-- dentro da transacao, removidos pelo ROLLBACK).
-- ---------------------------------------------------------------------------
insert into public.funcionarios (nome, cpf, telefone, email, publish_status)
values ('09 PII consulta', '123.456.789-00', '61 90000-0000', 'pii09@exemplo.test', 'published'),
       ('09 PII draft', '987.654.321-00', '61 90000-0001', 'pii09draft@exemplo.test', 'draft');
insert into public.veiculos (nome, chassi, renavam, publish_status)
values ('09 PII veiculo', 'CHASSI-09-CONSULTA', 'RENAVAM-09-CONSULTA', 'published'),
       ('09 PII veiculo draft', 'CHASSI-09-DRAFT', 'RENAVAM-09-DRAFT', 'draft');

do $pii$
declare
  v_func int;
  v_veic int;
  v_draft int;
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}', true);
  select count(*) into v_func
  from public.funcionarios
  where cpf = '123.456.789-00' and telefone = '61 90000-0000' and email = 'pii09@exemplo.test';
  select count(*) into v_veic
  from public.veiculos
  where chassi = 'CHASSI-09-CONSULTA' and renavam = 'RENAVAM-09-CONSULTA';
  select count(*) into v_draft
  from public.funcionarios
  where cpf = '987.654.321-00';
  execute 'reset role';

  insert into _r values ('select:consulta', 'pii_funcionarios', v_func = 1, v_func::text);
  insert into _r values ('select:consulta', 'pii_veiculos', v_veic = 1, v_veic::text);
  insert into _r values ('select:consulta', 'pii_rascunho', v_draft = 0, v_draft::text);
end
$pii$;

-- ---------------------------------------------------------------------------
-- Escrita em uma tabela sem PII (avisos): consulta/sem papel bloqueados;
-- servidor insere/atualiza e nao exclui; admin insere/atualiza/exclui.
-- ---------------------------------------------------------------------------
do $escrita$
declare
  p record;
  n int;
  v_id bigint;
  v_ins text;
  v_upd int;
  v_del int;
begin
  for p in
    select * from (values
      ('sem_papel', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}'),
      ('consulta',  '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}'),
      ('servidor',  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}'),
      ('admin',     '{"sub":"fc124783-4dc3-46ec-9677-3b15282a7220","role":"authenticated"}')
    ) as x(nome, claims)
  loop
    execute 'set local role authenticated';
    perform set_config('request.jwt.claims', p.claims, true);

    v_ins := 'bloqueado';
    begin
      execute 'insert into public.avisos (titulo, publish_status) values (''09 probe'', ''draft'') returning id'
        into v_id;
      v_ins := 'permitido';
    exception when others then
      v_id := null;
    end;
    execute 'reset role';

    insert into _r values (
      'escrita:' || p.nome, 'insert',
      v_ins = case when p.nome in ('servidor','admin') then 'permitido' else 'bloqueado' end,
      v_ins
    );
    if v_id is not null then
      delete from public.avisos where id = v_id;
    end if;

    execute 'set local role authenticated';
    perform set_config('request.jwt.claims', p.claims, true);
    begin
      execute 'update public.avisos set titulo = titulo where id = (select id from public.avisos where publish_status = ''published'' limit 1)';
      get diagnostics v_upd = row_count;
    exception when others then
      v_upd := -1;
    end;
    execute 'reset role';
    insert into _r values (
      'escrita:' || p.nome, 'update',
      v_upd = case when p.nome in ('servidor','admin') then 1 else 0 end,
      v_upd::text
    );

    -- Cria um alvo como postgres para testar DELETE de cada persona.
    insert into public.avisos (titulo, publish_status) values ('09 delete alvo', 'draft') returning id into v_id;

    execute 'set local role authenticated';
    perform set_config('request.jwt.claims', p.claims, true);
    begin
      execute format('delete from public.avisos where id = %s', v_id);
      get diagnostics v_del = row_count;
    exception when others then
      v_del := -1;
    end;
    execute 'reset role';
    if v_del <= 0 then
      delete from public.avisos where id = v_id;
    end if;

    insert into _r values (
      'escrita:' || p.nome, 'delete',
      v_del = case when p.nome = 'admin' then 1 else 0 end,
      v_del::text
    );
  end loop;
end
$escrita$;

-- ---------------------------------------------------------------------------
-- app_seguranca: leitura autenticada; escrita so admin
-- ---------------------------------------------------------------------------
do $seg$
declare
  p record;
  n int;
begin
  for p in
    select * from (values
      ('sem_papel', '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}'),
      ('consulta',  '{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}'),
      ('servidor',  '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}'),
      ('admin',     '{"sub":"fc124783-4dc3-46ec-9677-3b15282a7220","role":"authenticated"}')
    ) as x(nome, claims)
  loop
    execute 'set local role authenticated';
    perform set_config('request.jwt.claims', p.claims, true);
    execute 'select count(*) from public.app_seguranca' into n;
    execute 'reset role';
    insert into _r values ('seguranca:' || p.nome, 'select', n = 1, n::text);

    execute 'set local role authenticated';
    perform set_config('request.jwt.claims', p.claims, true);
    begin
      execute 'update public.app_seguranca set inatividade_minutos = inatividade_minutos';
      get diagnostics n = row_count;
    exception when others then
      n := -1;
    end;
    execute 'reset role';
    insert into _r values (
      'seguranca:' || p.nome, 'update',
      n = case when p.nome = 'admin' then 1 else 0 end,
      n::text
    );
  end loop;
end
$seg$;

-- ---------------------------------------------------------------------------
-- Storage: objeto publicado e assinavel/visivel para consulta; rascunho so
-- staff. Os objetos e registros abaixo sao sintéticos e desfeitos no ROLLBACK.
-- ---------------------------------------------------------------------------
insert into storage.objects (id,bucket_id,name,is_delete_marker,is_versioned)
values
 (gen_random_uuid(),'arquivos-smader','testes/09-pub.pdf',false,false),
 (gen_random_uuid(),'arquivos-smader','testes/09-draft.pdf',false,false),
 (gen_random_uuid(),'funcionarios-fotos-smader','testes/09-pub.jpg',false,false),
 (gen_random_uuid(),'funcionarios-fotos-smader','testes/09-draft.jpg',false,false),
 (gen_random_uuid(),'manuais-imagens-smader','testes/09-pub.png',false,false),
 (gen_random_uuid(),'manuais-imagens-smader','testes/09-draft.png',false,false);

insert into public.arquivos (nome,storage_bucket,storage_path,publish_status)
values ('09 storage pub','arquivos-smader','testes/09-pub.pdf','published'),
       ('09 storage draft','arquivos-smader','testes/09-draft.pdf','draft');
insert into public.funcionarios (nome,foto_storage_bucket,foto_storage_path,publish_status)
values ('09 foto pub','funcionarios-fotos-smader','testes/09-pub.jpg','published'),
       ('09 foto draft','funcionarios-fotos-smader','testes/09-draft.jpg','draft');
insert into public.manuais (titulo,passos,publish_status)
values ('09 manual pub','[{"imagem_storage_path":"testes/09-pub.png","imagem_storage_bucket":"manuais-imagens-smader"}]','published'),
       ('09 manual draft','[{"imagem_storage_path":"testes/09-draft.png","imagem_storage_bucket":"manuais-imagens-smader"}]','draft');

do $storage$
declare v_n int;
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims','{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}',true);
  select count(*) into v_n from storage.objects where name = 'testes/09-pub.pdf';
  execute 'reset role';
  insert into _r values ('storage:consulta','arquivo_pub',v_n=1,v_n::text);

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims','{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}',true);
  select count(*) into v_n from storage.objects where name = 'testes/09-draft.pdf';
  execute 'reset role';
  insert into _r values ('storage:consulta','arquivo_draft',v_n=0,v_n::text);

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims','{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}',true);
  select count(*) into v_n from storage.objects where name = 'testes/09-pub.jpg';
  execute 'reset role';
  insert into _r values ('storage:consulta','foto_pub',v_n=1,v_n::text);

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims','{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}',true);
  select count(*) into v_n from storage.objects where name = 'testes/09-draft.jpg';
  execute 'reset role';
  insert into _r values ('storage:consulta','foto_draft',v_n=0,v_n::text);

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims','{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}',true);
  select count(*) into v_n from storage.objects where name = 'testes/09-pub.png';
  execute 'reset role';
  insert into _r values ('storage:consulta','manual_pub',v_n=1,v_n::text);

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims','{"sub":"33333333-3333-4333-8333-333333333333","role":"authenticated"}',true);
  select count(*) into v_n from storage.objects where name = 'testes/09-draft.png';
  execute 'reset role';
  insert into _r values ('storage:consulta','manual_draft',v_n=0,v_n::text);

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',true);
  select count(*) into v_n from storage.objects where name in ('testes/09-draft.pdf','testes/09-draft.jpg','testes/09-draft.png');
  execute 'reset role';
  insert into _r values ('storage:servidor','tres_drafts',v_n=3,v_n::text);

  execute 'set local role anon';
  perform set_config('request.jwt.claims','{"role":"anon"}',true);
  select count(*) into v_n from storage.objects where name like 'testes/09-%';
  execute 'reset role';
  insert into _r values ('storage:anon','total_testes',v_n=0,v_n::text);
end
$storage$;

-- ---------------------------------------------------------------------------
-- MFA do admin: com fator verificado, aal1 nao le nem escreve; aal2 sim.
-- O fator e criado dentro desta transacao e removido pelo ROLLBACK.
-- ---------------------------------------------------------------------------
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, secret, created_at, updated_at)
values ('44444444-4444-4444-8444-444444444444',
        'fc124783-4dc3-46ec-9677-3b15282a7220',
        'teste 09', 'totp', 'verified', 'SEGREDO-TESTE', now(), now());

do $mfa$
declare
  v_mfa boolean;
  v_admin boolean;
  v_editar boolean;
  v_consultar boolean;
  v_n int;
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', '{"sub":"fc124783-4dc3-46ec-9677-3b15282a7220","role":"authenticated","aal":"aal1"}', true);
  select public.mfa_admin_ok(), public.is_admin(), public.pode_editar(), public.pode_consultar()
    into v_mfa, v_admin, v_editar, v_consultar;
  execute 'reset role';

  insert into _r values ('mfa:admin_aal1', 'mfa_ok', not v_mfa, v_mfa::text);
  insert into _r values ('mfa:admin_aal1', 'is_admin', not v_admin, v_admin::text);
  insert into _r values ('mfa:admin_aal1', 'pode_editar', not v_editar, v_editar::text);
  insert into _r values ('mfa:admin_aal1', 'pode_consultar', not v_consultar, v_consultar::text);

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', '{"sub":"fc124783-4dc3-46ec-9677-3b15282a7220","role":"authenticated","aal":"aal1"}', true);
  select count(*) into v_n from public.funcionarios;
  execute 'reset role';
  insert into _r values ('mfa:admin_aal1', 'funcionarios_base', v_n = 0, v_n::text);

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', '{"sub":"fc124783-4dc3-46ec-9677-3b15282a7220","role":"authenticated","aal":"aal1"}', true);
  select count(*) into v_n from public.funcionarios_publico;
  execute 'reset role';
  insert into _r values ('mfa:admin_aal1', 'funcionarios_publico', v_n = 0, v_n::text);

  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', '{"sub":"fc124783-4dc3-46ec-9677-3b15282a7220","role":"authenticated","aal":"aal2"}', true);
  select public.is_admin() and public.pode_editar() and public.pode_consultar() into v_mfa;
  execute 'reset role';
  insert into _r values ('mfa:admin_aal2', 'funcoes', v_mfa, v_mfa::text);
end
$mfa$;

-- ---------------------------------------------------------------------------
-- Resultado: falhas devem ser 0
-- ---------------------------------------------------------------------------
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
