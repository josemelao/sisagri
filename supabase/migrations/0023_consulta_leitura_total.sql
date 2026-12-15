-- ============================================================================
-- 0023_consulta_leitura_total.sql
-- Fase 1b - libera o papel `consulta` para ler todo o conteudo publicado no
-- index, inclusive PII (funcionarios/veiculos) e escala de ferias.
--
-- O site agora exige login; a escrita e a exclusao continuam iguais:
--   INSERT/UPDATE -> pode_editar() (admin/servidor)
--   DELETE        -> is_admin()   (somente admin)
--   SELECT anon   -> sem grants/policies (0018)
--   SELECT consulta -> pode_consultar() e publish_status = 'published'
--
-- As views funcionarios_publico/veiculos_publico continuam existindo (sem PII)
-- para compatibilidade e para as policies de Storage de fotos.
--
-- Rollback:
--   alter policy "Leitura autenticada funcionarios" on public.funcionarios
--     using (public.pode_editar());
--   alter policy "Leitura autenticada veiculos" on public.veiculos
--     using (public.pode_editar());
--   alter policy "Leitura autenticada escala_ferias" on public.escala_ferias
--     using (public.pode_editar());
-- ============================================================================

alter policy "Leitura autenticada funcionarios" on public.funcionarios
  using (public.pode_editar() or (public.pode_consultar() and publish_status = 'published'::text));

alter policy "Leitura autenticada veiculos" on public.veiculos
  using (public.pode_editar() or (public.pode_consultar() and publish_status = 'published'::text));

alter policy "Leitura autenticada escala_ferias" on public.escala_ferias
  using (public.pode_editar() or (public.pode_consultar() and publish_status = 'published'::text));
