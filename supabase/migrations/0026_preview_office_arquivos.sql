-- ============================================================================
-- 0026_preview_office_arquivos.sql
-- Preview Office Online por arquivo (opt-in do administrador).
--
-- A partir desta migration, o detalhe de um arquivo Office (DOC/DOCX/XLS/XLSX/
-- PPT/PPTX) so renderiza o iframe do Microsoft Office Online quando
-- `permitir_preview_office = true`. O padrao e false (fail-closed): arquivos
-- existentes e novos ficam sem preview Office ate o admin marcar explicitamente
-- os que sao seguros/modelos/publicos. PDF e imagens continuam no preview local
-- do navegador e nao usam esta coluna.
--
-- Rollback:
--   alter table public.arquivos drop column if exists permitir_preview_office;
-- ============================================================================

alter table public.arquivos
  add column if not exists permitir_preview_office boolean not null default false;

comment on column public.arquivos.permitir_preview_office is
  'Permite exibir preview Office Online (envia o arquivo ao Microsoft Office Online); padrao false.';
