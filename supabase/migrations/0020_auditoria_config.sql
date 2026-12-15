-- ============================================================================
-- 0020_auditoria_config.sql
-- Fase 1a — auditoria das mudancas de papel e de configuracao de seguranca.
--
-- O 0016 cobre as 14 tabelas de conteudo. app_admins e app_seguranca tem
-- chaves/formatos diferentes (uuid/boolean) e precisam de um trigger proprio.
-- Continua valendo a regra: guardar nomes de campos, nunca valores.
-- ============================================================================

create or replace function public.registrar_auditoria_config()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_antes  jsonb;
  v_depois jsonb;
  v_campos text[] := '{}';
  v_rotulo text;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_antes := to_jsonb(old);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_depois := to_jsonb(new);
  end if;

  if tg_op = 'UPDATE' then
    select coalesce(array_agg(chave order by chave), '{}')
      into v_campos
      from (
        select d.key as chave
        from jsonb_each(v_depois) d
        where d.key not in ('updated_at', 'created_at')
          and v_antes -> d.key is distinct from d.value
      ) diff;
  end if;

  v_rotulo := case
    when tg_table_name = 'app_admins' then 'permissao'
    when tg_table_name = 'app_seguranca' then 'sessao'
    else tg_table_name
  end;

  begin
    insert into public.audit_log
      (tabela, registro_id, operacao, campos, rotulo, usuario_id, usuario_email, em)
    values
      (tg_table_name, null, lower(tg_op), v_campos, v_rotulo,
       auth.uid(), auth.jwt() ->> 'email', now());
  exception when others then
    -- Mesma decisao do 0016: auditoria nao pode derrubar a operacao.
    raise warning 'Falha ao auditar %: %', tg_table_name, sqlerrm;
  end;

  return coalesce(new, old);
end;
$$;

revoke all on function public.registrar_auditoria_config() from public;
revoke all on function public.registrar_auditoria_config() from anon;
revoke all on function public.registrar_auditoria_config() from authenticated;

drop trigger if exists auditar_alteracoes_config on public.app_admins;
create trigger auditar_alteracoes_config
  after insert or update or delete on public.app_admins
  for each row execute function public.registrar_auditoria_config();

drop trigger if exists auditar_alteracoes_config on public.app_seguranca;
create trigger auditar_alteracoes_config
  after insert or update or delete on public.app_seguranca
  for each row execute function public.registrar_auditoria_config();
