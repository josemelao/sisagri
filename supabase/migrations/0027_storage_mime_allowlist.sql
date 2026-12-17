-- ============================================================================
-- 0027_storage_mime_allowlist.sql
-- Fase 4.1 — allowlist de MIME nos 3 buckets privados do Storage.
--
-- Espelha a validacao do cliente (`SisUtils.validarUpload`) e fecha o upload
-- direto pela API do Storage para tipos ativos/perigosos (HTML, SVG, JS,
-- executaveis). `file_size_limit` de 10 MB ja existe nos tres buckets e e
-- mantido.
--
-- Ordem de deploy:
--   1. aplicar e testar no projeto de teste (`supabase-teste`);
--   2. aplicar em producao pelo SQL Editor do dashboard;
--   3. publicar o codigo do admin com a validacao de cliente.
--
-- Rollback (volta a permitir qualquer MIME, como antes):
--   update storage.buckets
--      set allowed_mime_types = null
--    where id in ('arquivos-smader', 'funcionarios-fotos-smader',
--                 'manuais-imagens-smader');
-- ============================================================================

update storage.buckets
   set allowed_mime_types = array[
         'application/pdf',
         'application/msword',
         'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
         'application/vnd.ms-excel',
         'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
         'application/vnd.ms-powerpoint',
         'application/vnd.openxmlformats-officedocument.presentationml.presentation',
         'text/plain',
         'application/zip',
         'image/jpeg',
         'image/png',
         'image/webp'
       ]::text[],
       file_size_limit = 10485760
 where id = 'arquivos-smader';

update storage.buckets
   set allowed_mime_types = array[
         'image/jpeg',
         'image/png',
         'image/webp'
       ]::text[],
       file_size_limit = 10485760
 where id in ('funcionarios-fotos-smader', 'manuais-imagens-smader');
