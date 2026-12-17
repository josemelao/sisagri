-- ============================================================================
-- 12_storage_mime_allowlist.sql — regressao da Fase 4.1
-- ----------------------------------------------------------------------------
-- Verifica a allowlist de MIME dos 3 buckets privados:
--   * arquivos-smader aceita documentos/imagens/zip e bloqueia HTML/SVG/JS;
--   * funcionarios-fotos-smader e manuais-imagens-smader aceitam so imagens
--     seguras (JPEG/PNG/WebP) e bloqueiam SVG/GIF/HTML;
--   * os tres mantem o limite de 10 MB.
-- Roda em transacao e faz ROLLBACK. Resultado esperado: falhas = 0.
-- ============================================================================

begin;

create temp table _r(grupo text, caso text, ok boolean, obtido text) on commit drop;

insert into _r
select 'arquivos', 'aceita_pdf',
       coalesce(bool_or('application/pdf' = any(allowed_mime_types)), false),
       coalesce(max(allowed_mime_types::text), 'null')
from storage.buckets where id = 'arquivos-smader';

insert into _r
select 'arquivos', 'aceita_docx_xlsx_zip_imagens',
       coalesce(bool_or(
         'application/vnd.openxmlformats-officedocument.wordprocessingml.document' = any(allowed_mime_types)
         and 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' = any(allowed_mime_types)
         and 'application/zip' = any(allowed_mime_types)
         and 'image/jpeg' = any(allowed_mime_types)
         and 'image/png' = any(allowed_mime_types)
         and 'image/webp' = any(allowed_mime_types)
       ), false),
       coalesce(max(allowed_mime_types::text), 'null')
from storage.buckets where id = 'arquivos-smader';

insert into _r
select 'arquivos', 'bloqueia_html_svg_js_executavel',
       coalesce(bool_and(not (
         'text/html' = any(allowed_mime_types)
         or 'image/svg+xml' = any(allowed_mime_types)
         or 'application/javascript' = any(allowed_mime_types)
         or 'application/x-msdownload' = any(allowed_mime_types)
       )), false),
       coalesce(max(allowed_mime_types::text), 'null')
from storage.buckets where id = 'arquivos-smader';

insert into _r
select 'imagens', 'foto_aceita_so_jpeg_png_webp',
       coalesce(bool_or(
         allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp']::text[]
         and not ('image/svg+xml' = any(allowed_mime_types))
         and not ('image/gif' = any(allowed_mime_types))
         and not ('text/html' = any(allowed_mime_types))
       ), false),
       coalesce(max(allowed_mime_types::text), 'null')
from storage.buckets where id = 'funcionarios-fotos-smader';

insert into _r
select 'imagens', 'manual_aceita_so_jpeg_png_webp',
       coalesce(bool_or(
         allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp']::text[]
         and not ('image/svg+xml' = any(allowed_mime_types))
         and not ('image/gif' = any(allowed_mime_types))
         and not ('text/html' = any(allowed_mime_types))
       ), false),
       coalesce(max(allowed_mime_types::text), 'null')
from storage.buckets where id = 'manuais-imagens-smader';

insert into _r
select 'limite', 'tres_buckets_com_10mb',
       coalesce(bool_and(file_size_limit = 10485760), false),
       coalesce(string_agg(id || '=' || coalesce(file_size_limit::text, 'null'), ', ' order by id), '')
from storage.buckets
where id in ('arquivos-smader', 'funcionarios-fotos-smader', 'manuais-imagens-smader');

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
