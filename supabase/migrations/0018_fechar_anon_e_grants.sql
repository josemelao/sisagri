-- ============================================================================
-- 0018_fechar_anon_e_grants.sql
-- Fase 1a — fechamento do anon e ajuste das leituras por papel.
--
-- Aplicar DEPOIS do codigo novo (login obrigatorio) estar no ar. No projeto de
-- teste pode ser aplicada logo apos a 0017.
--
-- O que faz:
--   1. remove as policies de leitura publica do anon e todos os grants do anon;
--   2. tira TRUNCATE/REFERENCES/TRIGGER do authenticated (TRUNCATE ignora RLS);
--   3. ajusta SELECT authenticated:
--        - tabelas sem PII: published OR pode_consultar();
--        - funcionarios/veiculos: somente pode_editar() (PII/rascunho);
--        - escala_ferias: somente pode_editar();
--   4. ajusta as policies de SELECT do Storage publico para authenticated,
--      usando pode_consultar() e o registro publicado; nada para anon.
--
-- Rollback: reexecutar 0003/0006/0008/0010 e os grants do baseline; em teste,
-- basta recriar o projeto. Em producao, documentar o SQL de volta antes de
-- aplicar.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Anon: remover leitura publica e grants
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'acesso_rapido', 'agenda_eventos', 'arquivos', 'avisos',
    'funcionarios', 'info_juridico', 'info_municipio', 'info_orgaos',
    'manuais', 'processos', 'servicos', 'sistemas', 'veiculos'
  ] loop
    execute format(
      'drop policy if exists %I on public.%I',
      'Leitura publica published ' || t,
      t
    );
  end loop;
end $$;

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke execute on all functions in schema public from anon;

-- ---------------------------------------------------------------------------
-- 2. Authenticated: grants minimos (RLS decide as linhas)
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in select tablename from pg_tables where schemaname = 'public' loop
    execute format(
      'revoke truncate, references, trigger on public.%I from authenticated',
      r.tablename
    );
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Politicas de leitura por papel
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'acesso_rapido', 'agenda_eventos', 'arquivos', 'avisos',
    'info_juridico', 'info_municipio', 'info_orgaos', 'manuais',
    'processos', 'servicos', 'sistemas'
  ] loop
    execute format(
      'alter policy %I on public.%I using (public.pode_editar() or (public.pode_consultar() and publish_status = ''published''::text))',
      'Leitura autenticada ' || t,
      t
    );
  end loop;
end $$;

alter policy "Leitura autenticada funcionarios" on public.funcionarios
  using (public.pode_editar());
alter policy "Leitura autenticada veiculos" on public.veiculos
  using (public.pode_editar());
alter policy "Leitura autenticada escala_ferias" on public.escala_ferias
  using (public.pode_editar());

-- ---------------------------------------------------------------------------
-- 4. Storage: assinatura/leitura de objeto publicado pelo consulta
-- ---------------------------------------------------------------------------
drop policy if exists storage_arquivos_select_publico on storage.objects;
create policy storage_arquivos_select_publico on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'arquivos-smader'
    and (
      public.pode_editar()
      or (
        public.pode_consultar()
        and exists (
          select 1
          from public.arquivos a
          where a.storage_path = storage.objects.name
            and coalesce(a.storage_bucket, 'arquivos-smader') = storage.objects.bucket_id
            and a.publish_status = 'published'
        )
      )
    )
  );

drop policy if exists storage_funcionarios_select_publico on storage.objects;
create policy storage_funcionarios_select_publico on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'funcionarios-fotos-smader'
    and (
      public.pode_editar()
      or (
        public.pode_consultar()
        and exists (
          select 1
          from public.funcionarios_publico f
          where f.foto_storage_path = storage.objects.name
            and coalesce(f.foto_storage_bucket, 'funcionarios-fotos-smader') = storage.objects.bucket_id
        )
      )
    )
  );

drop policy if exists storage_manuais_imagens_select_publico on storage.objects;
create policy storage_manuais_imagens_select_publico on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'manuais-imagens-smader'
    and (
      public.pode_editar()
      or (
        public.pode_consultar()
        and exists (
          select 1
          from public.manuais m
          cross join lateral jsonb_array_elements(
            case
              when jsonb_typeof(m.passos) = 'array' then m.passos
              else '[]'::jsonb
            end
          ) p
          where m.publish_status = 'published'
            and p ->> 'imagem_storage_path' = storage.objects.name
            and coalesce(p ->> 'imagem_storage_bucket', 'manuais-imagens-smader') = storage.objects.bucket_id
        )
      )
    )
  );
