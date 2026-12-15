-- ============================================================================
-- 0022_fix_view_gate.sql
-- As views publicas sao security definer e, sozinhas, nao passariam pela RLS
-- da tabela base. O filtro publish_status nao basta para uma conta autenticada
-- sem papel ou para um admin ainda em aal1. Este bloco exige pode_consultar()
-- dentro da propria view, fechando o gate de papel/MFA.
-- ============================================================================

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

revoke all on public.funcionarios_publico from public, anon, authenticated;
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

revoke all on public.veiculos_publico from public, anon, authenticated;
grant select on public.veiculos_publico to authenticated;
