-- ============================================================================
-- 0017_login_consulta_base.sql
-- Fase 1a — base ADITIVA do login obrigatorio e do papel `consulta`.
--
-- Esta migration NAO fecha o anon ainda. Ela apenas:
--   1. permite o papel 'consulta' em app_admins;
--   2. cria o helper de MFA do admin e o gate de consulta;
--   3. endurece is_admin()/pode_editar() para exigir aal2 quando o admin
--      tiver um fator TOTP verificado;
--   4. cria as views publicas de funcionarios/veiculos (sem PII), que serao
--      usadas pelo app do papel consulta.
--
-- Aplicar PRIMEIRO no projeto de teste. Producao somente depois do codigo novo
-- estar publicado e com autorizacao explicita do dono.
--
-- Rollback:
--   drop view if exists public.funcionarios_publico;
--   drop view if exists public.veiculos_publico;
--   drop function if exists public.pode_consultar();
--   drop function if exists public.mfa_admin_ok();
--   -- restaurar is_admin()/pode_editar() da 0006, se necessario;
--   alter table public.app_admins drop constraint if exists app_admins_role_check;
--   alter table public.app_admins add constraint app_admins_role_check
--     check (role in ('admin','servidor'));
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Papel consulta
-- ---------------------------------------------------------------------------
alter table public.app_admins drop constraint if exists app_admins_role_check;
alter table public.app_admins
  add constraint app_admins_role_check
  check (role in ('admin', 'servidor', 'consulta'));

-- ---------------------------------------------------------------------------
-- 2. MFA do admin
-- ---------------------------------------------------------------------------
-- Regra: se o usuario tem fator TOTP verificado, so passa com aal2.
-- Sem fator verificado (inclusive durante o enrollment), passa — o app exige
-- o cadastro do fator no primeiro login do admin.
create or replace function public.mfa_admin_ok()
returns boolean
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select not exists (
    select 1
    from auth.mfa_factors f
    where f.user_id = auth.uid()
      and f.status = 'verified'
  )
  or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
$$;

comment on function public.mfa_admin_ok() is
  'true se o usuario nao tem fator MFA verificado ou se o JWT esta em aal2.';

revoke all on function public.mfa_admin_ok() from public;
revoke all on function public.mfa_admin_ok() from anon;
grant execute on function public.mfa_admin_ok() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Funcoes de papel
-- ---------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select exists (
    select 1
    from public.app_admins
    where user_id = auth.uid()
      and role = 'admin'
      and public.mfa_admin_ok()
  );
$$;

create or replace function public.pode_editar()
returns boolean
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select exists (
    select 1
    from public.app_admins
    where user_id = auth.uid()
      and (
        role = 'servidor'
        or (role = 'admin' and public.mfa_admin_ok())
      )
  );
$$;

create or replace function public.pode_consultar()
returns boolean
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select exists (
    select 1
    from public.app_admins
    where user_id = auth.uid()
      and (
        role in ('servidor', 'consulta')
        or (role = 'admin' and public.mfa_admin_ok())
      )
  );
$$;

comment on function public.pode_consultar() is
  'true para admin/servidor/consulta; admin exige aal2 quando tem fator MFA.';

revoke all on function public.pode_consultar() from public;
revoke all on function public.pode_consultar() from anon;
grant execute on function public.pode_consultar() to authenticated;

revoke all on function public.is_admin() from public;
revoke all on function public.is_admin() from anon;
grant execute on function public.is_admin() to authenticated;

revoke all on function public.pode_editar() from public;
revoke all on function public.pode_editar() from anon;
grant execute on function public.pode_editar() to authenticated;

-- meu_papel continua devolvendo o papel bruto para a UI decidir o desafio MFA.
create or replace function public.meu_papel()
returns text
language sql
stable
security definer
set search_path to 'public', 'pg_temp'
as $$
  select role from public.app_admins where user_id = auth.uid();
$$;

revoke all on function public.meu_papel() from public;
revoke all on function public.meu_papel() from anon;
grant execute on function public.meu_papel() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Views publicas (sem PII) para o papel consulta
-- ---------------------------------------------------------------------------
-- A view e owned by postgres (security definer view): ela filtra explicitamente
-- publish_status='published' e expoe apenas as colunas de CAMPOS_PUBLICOS.
-- A tabela base continua restrita a pode_editar() para leitura de PII/rascunho.
create or replace view public.funcionarios_publico
with (security_barrier = true)
as
select
  id, nome, cargo, matricula, lotacao, departamento, orgao, vinculo,
  data_admissao, descricao, foto, foto_storage_path, foto_storage_bucket,
  publish_status, updated_at
from public.funcionarios
where publish_status = 'published'
  and public.pode_consultar();

comment on view public.funcionarios_publico is
  'Leitura publica de funcionarios para o papel consulta: sem CPF, telefone, email e sem rascunho.';

revoke all on public.funcionarios_publico from public;
revoke all on public.funcionarios_publico from anon;
revoke all on public.funcionarios_publico from authenticated;
grant select on public.funcionarios_publico to authenticated;

create or replace view public.veiculos_publico
with (security_barrier = true)
as
select
  id, nome, tipo, marca, modelo, ano, placa, patrimonio, combustivel, situacao,
  localizacao, motoristas, observacoes, arquivo_ids, motorista_ids, icone, cor,
  cor_veiculo, publish_status, updated_at
from public.veiculos
where publish_status = 'published'
  and public.pode_consultar();

comment on view public.veiculos_publico is
  'Leitura publica de veiculos para o papel consulta: sem chassi e RENAVAM e sem rascunho.';

revoke all on public.veiculos_publico from public;
revoke all on public.veiculos_publico from anon;
revoke all on public.veiculos_publico from authenticated;
grant select on public.veiculos_publico to authenticated;
