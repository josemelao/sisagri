# Plano de evolução — SisAgri / SMADER (repositório, acesso, LGPD, offline, UX e negócio)

**Data:** 2026-12-15
**Status:** aprovado com o dono; nenhuma fase implementada ainda.
**Natureza:** plano executável para outra IA/dev reproduzir exatamente as decisões
tomadas na conversa de 2026-12-15, sem precisar rediscutir produto ou segurança.
**Handoff vigente:** continua sendo `docs/planos/plano-rascunho-admin.txt` até a
Fase 0 (depois os dois passam a viver no repositório privado de operação).

---

## 0. Como executar este plano

1. Ler `AGENTS.md` inteiro antes de tocar em código.
2. Seguir as fases na ordem, uma sessão/commit por bloco, salvo dependência
   explícita em contrário. Não adiantar fase sem o dono pedir.
3. **Nada de commit/push/deploy sem autorização explícita do dono.** O padrão
   do repositório é commit local, provas registradas e só então publicar.
4. Cada mudança: teste antes/depois, `npm run check` (syntax + lint + guarda de
   `innerHTML` + testes unitários), `npm run test:e2e` quando aplicável e prova
   manual no navegador via `npm run serve` (nunca `file://`).
5. Mudança de banco: ensaiar primeiro no projeto Supabase de teste
   (`supabase-teste`, MCP com escrita) e só depois pedir ao dono para aplicar
   em produção pelo **SQL Editor** do dashboard. O MCP de produção é
   **read-only** (`supabase_read_only_user`, sem DDL e sem `apply_migration`).
   Registrar a migration em `supabase_migrations.schema_migrations` na mesma
   janela, como já foi feito nas anteriores.
6. Preservar contratos: `DB.*` só evolui de forma aditiva (novos métodos);
   assinaturas existentes não mudam sem necessidade comprovada. Preservar
   chaves de `localStorage`, IDs/classes/`data-*` usados por JS/testes,
   `publish_status` fail-closed (`isPublished` só aceita `'published'`
   explícito), fluxo rascunho/publicado, fallback local e o pattern de
   delegação `data-acao` (sem handlers inline, CSP `script-src 'self'`).
7. Nunca colocar `service_role` no frontend, em `db.js`, em HTML ou em arquivo
   versionado. `service_role` só existe em Supabase Secrets de Edge Function.
8. Ao terminar cada fase: atualizar o handoff/plano no repositório privado de
   operação e o checklist deste arquivo; registrar provas (comandos, saídas,
   URLs conferidas) e o que ficou pendente para o dono.
9. Se algo deste plano conflitar com o código real encontrado na execução,
   **parar e alinhar com o dono** antes de decidir em contrário. Não inventar
   alternativa silenciosa.

### 0.1 Perguntas que este plano já responde (não rediscutir)

- Fechar o site inteiro atrás de login? **Sim**, em todos os papéis.
- Papel `consulta` vê? **Somente o que hoje é público**, publicado, sem PII e
  sem blocos internos (escala de férias, relatórios, acesso rápido do
  dashboard, painel admin).
- MFA: **somente admin**, obrigatório; `servidor` e `consulta` sem MFA.
- Inatividade: **360 min por padrão**, configurável no admin para
  **30 / 60 / 360 min**.
- PII: **mascarada por padrão**; toggle “Revelar dados” **não temporário**
  (não expira sozinho), estado na sessão; volta mascarado ao recarregar/sair.
- Repositório: **B-lite + C** (docs em repo privado novo; Pages publica só
  runtime via GitHub Actions).
- Offline: timeout de boot + cache local somente para logado + selo de frescor
  persistente; sem login não mostra dado; anexos não garantidos offline.
- Negócio agora: **5.1, 5.2, 5.3 e 5.4**. O resto (5.5 a 5.11 e frota) fica
  registrado no backlog, sem implementar.
- PWA/service worker/manifest: **continua descartado**; não criar.

---

## 1. Estado atual e pontos de atenção (ponto de partida)

- App vanilla: `index.html`, `admin.html`, `script.js`, `admin.js`, `db.js`,
  `dados.js`, `css/` em 9 camadas, `admin.css`, `js/core/utils.js`,
  `js/admin/list-controller.js`. Sem build/framework.
- Produção Supabase: 14 tabelas de conteúdo + `admin_settings` + `app_admins`
  + `audit_log`; migrations até `0016_audit_log.sql`; 3 buckets privados
  (`arquivos-smader`, `funcionarios-fotos-smader`, `manuais-imagens-smader`),
  limite 10 MB, `allowed_mime_types = null`; `pg_cron` não instalado.
- RLS atual: `app_admins.role` em `('admin','servidor')`; funções
  `is_admin()`, `pode_editar()`, `meu_papel()` `security definer`; policies
  `authenticated` de conteúdo usam `pode_editar()` para escrita e
  `published OR pode_editar()` para leitura; `funcionarios`/`veiculos` têm
  colunas sensíveis liberadas para `authenticated`; `anon` ainda tem policies de
  leitura publicada e grants; Storage tem policies `storage_*_select_publico`
  para `anon, authenticated`, além das `*_auth` com `pode_editar()`/`is_admin()`.
- Site publicado: GitHub Pages a partir da branch `main` do repositório
  **público** `josemelao/sisagri`; serve também `docs/`, `supabase/`,
  `package.json` etc. `robots.txt` e `noindex` não escondem arquivos diretos.
- Repositório é público; não há `service_role` no histórico (verificado), mas
  há documentos internos com nomes/situações de pessoas e topologia de
  segurança.
- `admin.js` overview atual (`renderOverview`/`#overview-grid`) é só contagem
  de registros, sem ação. `admin.js` tem `exportar-dados` ligado a
  `DB.exportarDadosJS()` que exporta o banco completo (`DB.exportAll()`).
- `db.js` tem fila de escritas pendentes (`_enfileirarPendente`,
  `_executarPendente`, `_reprocessarPendentes`) e bloqueio otimista por
  `updated_at` apenas no envio online. `_initSupabase` não tem timeout.
- `script.js` mantém login por overlay (`login-overlay`) e mostra conteúdo
  público; bloco Acesso Rápido, Relatórios e Escala de Férias já são ocultados
  para quem não é interno (`acessoInternoAtivo()`/`DB.temAcessoInterno()`).
- Testes existentes que podem precisar de atualização quando o contrato mudar:
  `tests/e2e/fallback-sob-demanda.spec.mjs`, `tests/e2e/publico.spec.mjs`,
  `tests/e2e/admin.spec.mjs`, `tests/e2e/acessibilidade.spec.mjs`,
  `tests/unit/db-auth.test.mjs`, `tests/unit/db.test.mjs`,
  `tests/unit/admin-listas-painel.test.mjs`, testes SQL em `supabase/tests/`
  que simulam papéis. Atualizar testes faz parte da fase; não deixar teste
  antigo cobrando comportamento antigo.

---

## 2. Decisões fechadas (fonte de verdade)

| ID | Decisão |
|---|---|
| D1 | Repo público `josemelao/sisagri` mantém runtime/código/testes técnicos. Documentação operacional vai para novo repo **privado** (nome sugerido `sisagri-operacao`). |
| D2 | GitHub Pages passa a publicar apenas allowlist de runtime via GitHub Actions; dono troca Settings → Pages → Source para GitHub Actions. |
| D3 | Histórico antigo do repo público não será reescrito por padrão (risco aceito, sem `service_role` vazado). Se o dono quiser depois, decisão separada. |
| D4 | Login obrigatório em todo o site (index e admin). Papéis: `admin`, `servidor`, `consulta`. Visitante anônimo vê apenas a tela de login; sem dados, sem sidebar. |
| D5 | `admin`: tudo, inclui exclusão e configurações. `servidor`: leitura completa + INSERT/UPDATE (sem DELETE), como hoje. `consulta`: leitura somente do que hoje é público (publicados, colunas públicas, sem PII, sem `escalaFerias`, sem relatórios, sem Acesso Rápido do dashboard, sem painel admin). |
| D6 | Conta admin atual única: `jose.tadeu.junior@gmail.com`; dono é responsável pelo Supabase e recupera o que precisar. |
| D7 | MFA TOTP em todos os projetos Supabase (gratuito); obrigatório **somente admin**, inclusive para entrar no index; exigência também no banco (`aal2`) quando o admin tiver fator verificado. `servidor`/`consulta` sem MFA. |
| D8 | Inatividade: padrão 360 min; admin escolhe 30/60/360 min em Configurações → Segurança; timer no app limpando cache + backstop Inactivity timeout do Supabase. |
| D9 | Redefinição de senha no Free: implementar fluxo de recuperação; SMTP embutido (limite baixo/restrito) não basta para produção. Implementar também geração de link de recuperação pelo admin (Edge Function) como caminho sem SMTP. |
| D10 | Tela “Usuários e permissões” no admin via Edge Function com `service_role` só no servidor (Supabase Secrets). Listar, criar usuário, alterar papel, gerar link, revogar sessão. |
| D11 | Exportar `dados.js` do admin passa a gerar somente snapshot público sanitizado; proibido PII e escala de férias. Nome/aviso deixam claro. |
| D12 | `anon` perde leitura de tabelas/Storage; `authenticated` sem papel não lê PII (funcionarios/veiculos). `consulta` lê views públicas (`funcionarios_publico`, `veiculos_publico`); staff lê tabela base. Grants mínimos. |
| D13 | Offline: timeout de boot 8–10 s; selo persistente de frescor/offline; sem login não há offline; logado com sessão válida lê último retrato em `localStorage` por identidade; logout limpa; fila de pendências existente mantida com selo “N pendências” e replay usando `updated_at` anterior; anexos não garantidos offline. |
| D14 | Uploads: `allowed_mime_types` nos 3 buckets + `accept`/validação no cliente; limite 10 MB mantido. Exclusão verifica vínculos; validações de URL/datas/duplicidade. |
| D15 | PII na interface: mascarada por padrão; toggle “Revelar dados” não temporário (estado na sessão, sem auto-ocultar), volta mascarado em reload/logout; funciona em ficha e relatório; impressão respeita estado. No admin, formulários de edição continuam com valores reais. |
| D16 | Busca global com `Ctrl/Cmd+K` (e `/` fora de campo) em todas as páginas do index, palette sobreposta; dashboard mantém o campo atual (só dica de atalho). |
| D17 | Saudação dinâmica “Bom dia/Boa tarde/Boa noite, <nome>” por hora + usuário logado. |
| D18 | Relatórios ganham “Baixar CSV” (`;`, BOM, respeita filtros, acesso e toggle de PII). |
| D19 | Calendário `.ics` por evento/vencimento no dispositivo + link profundo do item para compartilhar no WhatsApp; endpoint `.ics` direto por Edge Function fica opcional/backlog (avaliar exposição/token). |
| D20 | Links profundos `#/modulo/id` e botão “Copiar link” respeitando rascunho/papel. |
| D21 | Admin “Hoje” substitui o overview de contadores; V1 com dados atuais; V2 depois de prazos/ciências/backup. |
| D22 | Negócio aprovado agora: 5.1 Saúde do Portal (embutida no Admin “Hoje”), 5.2 Prazos e Vencimentos, 5.3 Quem faz o quê + onboarding, 5.4 Fichas/checklists de serviço. |
| D23 | Backlog sem implementar: 5.5 mural “ciente”/notificações, 5.6 Frota (aguardando planilhas), 5.7 Solicitações/protocolo, 5.8 gerador de ofícios, 5.9 Portal do Cidadão, 5.10 caderno de campo offline, 5.11 visitas técnicas MAPEA. |
| D24 | Mobile do admin não é prioridade; `100dvh` e ajustes pequenos só se entrarem de carona em tela tocada. |
| D25 | Higienização de dados e Instagram (token/acesso ao celular) são ações do dono; registrar quando concluídas; fallback só é regenerado depois da limpeza. |

---

## 3. Fase 0 — Repositório privado de operação + Pages só com runtime

### 3.1 Objetivo
Tirar do ar público os documentos operacionais e impedir que o GitHub Pages
volte a servi-los; manter o código/runtime público e o deploy simples.

### 3.2 O que vai para o repositório privado (`sisagri-operacao`)
Mover preservando a estrutura de pastas:

- `docs/` inteiro (`planos/`, `seguranca/`, `qualidade/`, `adr/`, `arquivo/`,
  `superpowers/`), inclusive este plano e o handoff vigente;
- `supabase/README.md`;
- `supabase/tests/00a_seed_auth.sql`.

Permanecem no repositório público: todo o runtime, `css/`, `js/`, `assets/`,
`vendor/`, `scripts/`, `tests/`, `.github/`, `package.json`,
`.gitignore`/`.gitattributes`, `AGENTS.md`, `README.md`, `robots.txt`,
`supabase/migrations/` e os demais testes SQL (técnicos, sem credenciais).

### 3.3 Passo a passo (execução)
1. **Dono:** criar no GitHub um repositório privado vazio (sugestão
   `sisagri-operacao`), sem README/licença. (O agente não consegue criar o
   repo sozinho neste ambiente: `gh` CLI não está instalado; se o dono criar,
   basta informar a URL.)
2. Criar pasta local irmã (ex.: `C:\Users\PICHAU\Desktop\SisAgri-Operacao`),
   `git init`, copiar/mover `docs/`, `supabase/README.md` e
   `supabase/tests/00a_seed_auth.sql` preservando caminhos (ex.:
   `docs/planos/...`, `supabase/README.md`).
3. Adicionar `README.md` curto no repo privado explicando que é a operação do
   SisAgri (handoff, planos, segurança, seeds) e que o runtime fica em
   `josemelao/sisagri`.
4. `git add`, commit inicial, adicionar remoto, `git push -u origin main`
   (autenticação via credencial do Windows; se pedir login, o dono autentica
   uma vez). Validar no GitHub que o repo está privado e os arquivos estão lá.
5. **Só depois de confirmar o push privado**, remover do repo público os
   mesmos caminhos (`docs/`, `supabase/README.md`,
   `supabase/tests/00a_seed_auth.sql`) e atualizar:
   - `README.md`: remover a linha/tabela que descreve `docs/` local; trocar a
     seção “Documentação” por uma nota de que planos/handoffs/auditorias
     ficam no repo privado de operação; remover links quebrados para
     `docs/planos/...`, `docs/adr/...`, `docs/seguranca/...`,
     `supabase/README.md`;
   - `AGENTS.md`: substituir referências a `docs/planos/...`/`docs/seguranca/...`
     por “documentação operacional no repositório privado
     `sisagri-operacao`”; manter regras de trabalho, contratos e checklist;
   - comentários que citam caminhos em `scripts/`/`tests/` podem ser
     atualizados se aparecerem, sem mudar comportamento.
6. Criar no repo público `.github/workflows/pages.yml` (o CI atual
   `.github/workflows/ci.yml` fica intocado):

```yaml
name: Pages

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: false

jobs:
  deploy:
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Montar site somente com o runtime
        run: |
          mkdir -p _site
          cp -R index.html admin.html script.js admin.js db.js dados.js admin.css \
                css js assets vendor robots.txt _site/
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with:
          path: _site
      - id: deployment
        uses: actions/deploy-pages@v4
```

   Obs.: as actions serão pinadas por SHA na Fase 4 (higiene); aqui o foco é o
   deploy. Não incluir `docs/`, `tests/`, `supabase/`, `scripts/`,
   `package*.json`, `AGENTS.md`. `dados.js` fica incluído.
7. **Dono:** GitHub → Settings → Pages → Build and deployment → Source:
   **GitHub Actions**. Fazer o merge/push autorizado na `main` para disparar o
   workflow (ou rodar `workflow_dispatch`).
8. Validar no site publicado:
   - `index.html`, `admin.html`, JS/CSS/assets/vendor/fontes/ícones e
     `robots.txt` continuam 200;
   - URLs antigas de docs (`/sisagri/docs/planos/plano-rascunho-admin.txt`,
     `/sisagri/supabase/README.md`, `/sisagri/package.json`) retornam 404;
   - `npm run check` continua verde; CI normal verde.
9. Rollback: voltar Settings → Pages para “Deploy from branch” (o workflow
   fica inativo/removível). Registrar no handoff privado.
10. Registrar em ADR/nota no repo privado: motivo do split, allowlist e o
    aviso de que o histórico antigo do repo público ainda contém os docs.

### 3.4 Critérios de aceite da Fase 0
- Repo privado com todos os documentos e seed; repo público sem eles.
- Pages publicado por Actions; runtime 100% funcional; docs antigos 404.
- Nenhum teste/script do app quebrado; README/AGENTS sem links mortos.
- Este plano e o handoff passam a ser editados no repo privado.

---

## 4. Fase 1 — Login obrigatório, papel `consulta`, MFA do admin, sessão e usuários

### 4.1 Modelo de papéis e RLS

#### 4.1.1 Tabela/constraint
- `public.app_admins.role`: ampliar o CHECK para `('admin','servidor','consulta')`.
- A conta do dono permanece `admin`. Nenhuma conta nova nasce com papel; papel
  é definido por Edge Function (ou SQL manual do dono).

#### 4.1.2 Funções de permissão
Manter `is_admin()`, `pode_editar()`, `meu_papel()` com os mesmos nomes e
retorno boolean/text; adicionar:
- `public.pode_consultar()` `security definer`, `stable`,
  `search_path = public, pg_temp`, `revoke all from public, anon`,
  `grant execute to authenticated`: verdadeiro para qualquer papel existente
  `admin`/`servidor`/`consulta` (com o gate de MFA do admin descrito em 4.1.5).
- `public.mfa_admin_ok()` (helper interno): verdadeiro se o usuário **não**
  tiver fator MFA verificado em `auth.mfa_factors` (`status = 'verified'`) OU se
  `coalesce(auth.jwt() ->> 'aal','aal1') = 'aal2'`. `security definer`,
  `search_path` seguro; `revoke all from public, anon`; `grant execute to
  authenticated` (é só booleano e simplifica testes).
- `meu_papel()` continua devolvendo o papel bruto (`admin`/`servidor`/
  `consulta`/null), inclusive para o admin em `aal1`, para a UI saber que deve
  pedir o código MFA antes de carregar dados. **Nenhum dado sensível depende
  só de `meu_papel()`**; toda leitura/escrita passa por
  `is_admin()`/`pode_editar()`/`pode_consultar()`.

Lógica exata das funções:
- `is_admin()` = existe `app_admins` com `user_id = auth.uid()` e
  `role = 'admin'` **E** `mfa_admin_ok()`.
- `pode_editar()` = (existe papel `servidor`) **OU** (existe papel `admin` E
  `mfa_admin_ok()`).
- `pode_consultar()` = (existe papel `servidor` OU papel `consulta` OU papel
  `admin`) com a regra: papel `admin` só passa se `mfa_admin_ok()`; os demais
  passam direto. (Ou seja, admin em `aal1` com fator verificado não lê nada
  pelas funções.)
- `servidor` e `consulta` nunca têm fator exigido, mesmo que alguém tente
  cadastrar MFA via API; só o papel `admin` é gated.

#### 4.1.3 Policies de conteúdo (por tabela)
Todas as 14 tabelas de conteúdo já têm RLS; preservar nomes de policies quando
for `alter policy`, ou dropar/recriar com o mesmo propósito documentado.

- **Tabelas sem PII**: `acesso_rapido`, `agenda_eventos`, `arquivos`, `avisos`,
  `info_juridico`, `info_municipio`, `info_orgaos`, `manuais`, `processos`,
  `servicos`, `sistemas`.
  - `SELECT authenticated`: `pode_editar() OR (pode_consultar() AND
    publish_status = 'published')`.
  - `INSERT`/`UPDATE authenticated`: `pode_editar()` (como hoje).
  - `DELETE authenticated`: `is_admin()` (como hoje).
  - `anon`: **nenhuma policy**; revogar todos os grants.
- **`funcionarios` e `veiculos`** (contêm PII):
  - `SELECT authenticated`: **somente `pode_editar()`**.
  - `INSERT`/`UPDATE`: `pode_editar()`; `DELETE`: `is_admin()`.
  - Criar views `public.funcionarios_publico` e `public.veiculos_publico`
    com exatamente as colunas de `CAMPOS_PUBLICOS` do `db.js`
    (`funcionarios`: `id, nome, cargo, matricula, lotacao, departamento,
    orgao, vinculo, data_admissao, descricao, foto, foto_storage_path,
    foto_storage_bucket, publish_status, updated_at`; `veiculos`: `id, nome,
    tipo, marca, modelo, ano, placa, patrimonio, combustivel, situacao,
    localizacao, motoristas, observacoes, arquivo_ids, motorista_ids, icone,
    cor, cor_veiculo, publish_status, updated_at`), filtrando
    `WHERE publish_status = 'published'`. Views pertencem a `postgres`
    (security definer view, `security_barrier = true`), sem PII por
    construção; `revoke all ... from public, anon; grant select ... to
    authenticated;`. Comentários SQL documentando “fonte pública para
    `consulta`”.
  - App do `consulta` consulta as views; admin/servidor continuam na tabela
    base (veem tudo e PII).
- **`escala_ferias`**: staff-only. `SELECT authenticated`: `pode_editar()`
  (já é assim desde 0015; ajustar função para o gate MFA). `INSERT/UPDATE`:
  `pode_editar()`; `DELETE`: `is_admin()`. `consulta` não vê.
- **`admin_settings`**: manter 3 policies por `is_admin()`; `consulta` não lê
  nem escreve. App do index não depende disso para render (layout config
  local/default; comportamento atual do anon já era assim).
- **`audit_log`**: SELECT apenas por `pode_editar()` (admin/servidor); sem
  policies/grants de escrita para cliente; `limpar_audit_log` só
  `is_admin()` (herda MFA).
- **`app_admins`**: RLS ligada, zero policies; `revoke all from anon,
  authenticated`; acesso só por funções `security definer` e Edge Function
  com service role.
- **`replace_collection` RPC**: manter `security invoker` e allowlist; como as
  policies de escrita exigem `pode_editar()`, `consulta` não consegue
  deletar/inserir. Revogar execute de `anon` (já feito) e garantir que só
  `authenticated` execute. Testar que `consulta` chamando recebe erro de
  permissão/0 linhas, sem efeito.

#### 4.1.4 Revogação do `anon` e limpeza de grants
- Dropar as policies `"Leitura publica published <tabela>"` remanescentes no
  `anon` (as 13; `escala_ferias` já não tem desde 0015; conferir
  `pg_policies` em teste e produção antes de dropar, para não deixar resíduo).
- `revoke all on all tables in schema public from anon;` (inclui
  `admin_settings`, `audit_log`, `app_admins`, as 14 de conteúdo) e
  `revoke all on all sequences in schema public from anon;`
- `authenticated`: manter SELECT/INSERT/UPDATE/DELETE necessários (RLS decide
  linhas), mas revogar `TRUNCATE`, `REFERENCES`, `TRIGGER` em todas as tabelas
  públicas (TRUNCATE não passa por RLS). Sequences de identity: manter
  `usage/select` para `authenticated` (inserts precisam), sem `all`.
- Storage: as três policies públicas atuais
  (`storage_arquivos_select_publico`, `storage_funcionarios_select_publico`,
  `storage_manuais_imagens_select_publico`) hoje são `to anon, authenticated`
  com `exists(... publish_status='published')`. Alterar para
  `to authenticated` e condição:
  `pode_editar() OR (pode_consultar() AND <mesmo exists de publicado>)`.
  As policies `*_auth` (SELECT/INSERT/UPDATE `pode_editar()`, DELETE
  `is_admin()`) permanecem e já herdam o gate MFA pelas funções. Nenhum
  `anon` assina URL nem lista bucket. Buckets continuam privados.

#### 4.1.5 Migrations sugeridas (ordem de deploy)
Seguir a convenção “um bloco, uma migration”; nomes podem ajustar ao contexto,
mas o conteúdo lógico deve ser este:

1. **`0017_login_consulta_base.sql` (aditiva, aplicar antes do código novo):**
   CHECK de `app_admins.role`, `pode_consultar()`, views
   `funcionarios_publico`/`veiculos_publico`, `mfa_admin_ok()`, atualização de
   `is_admin()`/`pode_editar()`/`pode_consultar()` com o gate MFA e grants das
   funções. Ainda não remove o acesso `anon` (evita quebrar o site antigo caso
   o deploy do código atrase).
2. **`0018_fechar_anon_e_grants.sql` (destrutiva, aplicar depois do código
   novo estar no ar):** fecha policies/grants de `anon`, ajusta SELECT de
   `funcionarios`/`veiculos` para `pode_editar()`, ajusta Storage público para
   `to authenticated` com `pode_consultar()`, revoga TRUNCATE etc. de
   `authenticated`. Rollback documentado no topo (restaurar policies/grants
   equivalentes ao estado da 0016).
3. **`0019_config_sessao.sql`:** nova tabela
   `public.app_seguranca` (linha única) para o timeout de inatividade:
   ```sql
   create table public.app_seguranca (
     id boolean primary key default true check (id),
     inatividade_minutos integer not null default 360
       check (inatividade_minutos in (30, 60, 360)),
     updated_at timestamptz not null default now(),
     updated_by text
   );
   insert into public.app_seguranca (id) values (true) on conflict do nothing;
   alter table public.app_seguranca enable row level security;
   ```
   Policies: SELECT em `authenticated` (qualquer papel logado precisa do
   timer; ou `to authenticated using (true)` — tabela tem só 1 linha de
   configuração, sem PII); INSERT/UPDATE apenas `is_admin()`; sem DELETE.
   Grants mínimos (`select`/`insert`/`update` para `authenticated` conforme
   policies; nada para `anon`). Adicionar `updated_at` update no código ou
   trigger próprio. Registrar alteração em auditoria (pode entrar junto com o
   trigger de `app_admins` abaixo).
4. **Auditoria de `app_admins` e `app_seguranca`:** criar triggers/função
   equivalentes ao padrão `auditar_alteracoes` (campos = nomes alterados;
   rótulo = e-mail/role ou nome da config; nunca valores sensíveis; `em`,
   `usuario_email` etc. conforme `0016`). Incluir no mesmo bloco da 0019 ou
   migration própria `0020_auditoria_config.sql`, se ficar mais limpo. O
   objetivo é registrar mudança de papel e mudança de timeout.
5. **Retenção do `audit_log` (Fase 2):** ver seção 5.4.

**Ordem de aplicação em produção:**
1. ensaiar tudo no projeto de teste e rodar os testes SQL novos/atualizados;
2. aplicar 0017 + 0019 (+ auditoria) em produção (aditivas);
3. publicar o código novo (login/MFA/consulta/offline) via autorização do
   dono;
4. validar admin/servidor existentes, criar/testar conta `consulta` em teste
   (primeiro via SQL direto se a Edge Function ainda não estiver publicada);
5. aplicar 0018 em produção e conferir probe `anon` (401/403 em todas as
   tabelas/RPC/Storage), `consulta` (só publicados/colunas públicas; zero
   rascunho/PII; sem escrita) e `servidor` (tudo, escrita sem delete);
6. conferir `get_advisors`/auditoria manual de segurança quando disponível.

#### 4.1.6 Testes SQL obrigatórios
Criar/atualizar em `supabase/tests/` (transação revertida, rodar no projeto de
teste):
- `anon`: `select` em todas as tabelas/RPCs/Storage nega (401/403), nenhuma
  linha publicada acessível; `check-draft-leak.mjs` continua passando (ele já
  aceita 401/403 como seguro; atualizar mensagens se necessário).
- `authenticated` sem linha em `app_admins`: zero linhas em conteúdo, zero
  PII, não assina Storage, não executa escrita.
- `consulta`: vê publicados; não vê rascunhos; `funcionarios_publico`/
  `veiculos_publico` expõem apenas as colunas públicas e não retornam PII;
  não lê `escala_ferias`, `audit_log`, `admin_settings`, `app_admins`,
  `app_seguranca` (se a policy for staff), não vê PII; INSERT/UPDATE/DELETE
  negados (inclusive via `replace_collection`); assina Storage de publicado e
  não de rascunho.
- `servidor`: lê tudo (inclui rascunhos/PII/escala), INSERT/UPDATE funciona,
  DELETE negado em conteúdo e Storage, não mexe em `app_admins`/config.
- `admin`: sem fator verificado funciona como antes; **com** fator verificado
  e JWT `aal1` falha em `is_admin`/`pode_editar`/`pode_consultar`, não lê nem
  escreve; com `aal2` funciona tudo, inclui DELETE e `limpar_audit_log`.
- `app_seguranca`: leitura por `authenticated`; escrita só admin.
- Atualizar `03_hardening_leitura.sql`, `05_rbac.sql`, `06_matriz_rbac.sql` e
  qualquer teste que espere `authenticated` sem papel lendo publicados.

### 4.2 Fluxo de login e telas

#### 4.2.1 Regras gerais
- Login em **ambos** os HTMLs (index e admin); sessão compartilhada Supabase
  já existente.
- Mensagens de erro genéricas (não revelar se e-mail existe): credenciais
  inválidas → “E-mail ou senha incorretos. Tente novamente.”; sem permissão no
  admin → “Sua conta não tem permissão para o painel administrativo.”;
  rede → “Falha de conexão. Tente novamente.”
- Botão de submit desabilita durante a requisição (evitar duplo clique);
  Enter envia; foco no primeiro campo; `autocomplete` mantido; erro com
  `role="alert"` como já existe.
- Nunca renderizar dados/PII no DOM antes de login; ao sair, limpar detalhes e
  relatórios como o código atual já faz em `recarregarAposAuth`/logout.

#### 4.2.2 Index (`index.html` + `script.js`) — tela inicial deslogada
- Boot normal verifica sessão (com timeout) e papel.
- **Sem sessão:** mostrar apenas uma **tela de login em página cheia**
  (gate), escondendo sidebar/main (`hidden` ou classe no body; só exibir após
  autenticar). Conteúdo da tela: logo/emblema, título “SisAgri · Acesso
  restrito” (ou “Secretaria de Agricultura” + “Acesso restrito”), subtítulo
  curto “Entre com sua conta institucional”, campos E-mail/Senha, botão
  “Entrar”, link “Esqueci minha senha”, mensagem de erro. Sem sidebar, sem
  cards, sem dados, sem widgets.
- Reaproveitar os IDs úteis existentes (`login-email`, `login-senha`,
  `login-submit`, `login-erro`, `login-form`) para não quebrar testes sem
  motivo; o antigo `login-overlay`/botão `auth-entrar` deixam de ser o fluxo
  principal (pode remover o botão Entrar da sidebar ou deixá-lo oculto; a
  sidebar passa a mostrar e-mail + “Sair” quando logado). Registrar as
  mudanças de IDs no handoff e atualizar testes e2e.
- Ao autenticar: recarregar o app com a sessão (como `recarregarAposAuth` faz
  hoje), ir para a página do hash atual se válida (ou dashboard), renderizar
  conforme o papel.
- **Offline sem sessão:** tela de login mostra “Sem conexão. Conecte-se à
  internet para entrar.” + botão “Tentar novamente”; campos/botão desabilitados
  ou erro ao submeter. Não carregar `dados.js`/cache para anônimo.
- Sair: `DB.sair()`/`adminLogout()` limpa cache por identidade,
  `sessionStorage`/estado de PII, fecha detalhes, mostra gate.
- Hash inválido/rota interna para `consulta`: cai no dashboard; `#/relatorios`
  continua bloqueado para não-staff.

#### 4.2.3 Papel `consulta` na UI
- `DB` passa a expor algo como `DB.papel` (`'admin'|'servidor'|'consulta'|null`),
  `DB.autenticado()` (qualquer papel) e mantém `DB.temAcessoInterno()` como
  “admin ou servidor” (para não alterar todos os pontos que escondem
  relatórios/acesso rápido/escala).
- `atualizarAuthUI()`: mostrar usuário/sair para todo autenticado; manter
  ocultos `nav-relatorios`, `dash-escala`, `dash-acesso` para `consulta`
  (e para qualquer não-interno); ocultar/desabilitar link “Painel Admin” da
  sidebar para `consulta` (admin.html continua recusando não-staff).
- `consulta` recebe o mesmo conjunto de dados públicos que o anônimo via hoje
  (publicados; funcionários/veículos via views públicas), sem PII, sem
  rascunhos, sem `escalaFerias`; busca global, módulos, detalhes e arquivos
  funcionam normalmente; imagens/arquivos publicados são assinados via
  Storage policy nova.
- Se o `consulta` abrir `admin.html`: tela de login do admin aceita
  autenticação, mas `DB.isStaff()`/papel não é admin/servidor → mensagem de
  sem permissão e logout (como hoje para não-admin), sem carregar dados.

#### 4.2.4 Admin.html — login, MFA e recuperação
- Layout atual da `#login-screen` permanece; adicionar:
  - link “Esqueci minha senha”;
  - etapa de MFA (`#login-mfa`): campo código de 6 dígitos, botão
    “Confirmar código”, botão “Voltar/Sair”, mensagem de erro; acessível
    (`autocomplete="one-time-code"`, `inputmode="numeric"`).
  - quando o admin ainda não tem fator: etapa de cadastro obrigatório antes de
    entrar (QR code em `<img>` data URL ou SVG retornado pelo Supabase, segredo
    em texto para digitar manualmente, campo “Código do aplicativo”, botão
    “Ativar e entrar”, opção “Sair”).
- Fluxo de login (admin e index compartilham a mesma lógica conceitual):
  1. `signInWithPassword`.
  2. `DB.carregarPapel()`/`meu_papel()`; se papel nulo → logout + sem permissão.
  3. Se papel `admin`:
     - consultar `mfa.getAuthenticatorAssuranceLevel()` e `mfa.listFactors()`;
     - se existe fator TOTP verificado e `currentLevel !== 'aal2'`: mostrar
       desafio, chamar `mfa.challenge` + `mfa.verify` com o código; sucesso
       atualiza o JWT para `aal2`; falha mostra erro e permite tentar de novo;
     - se não existe fator TOTP verificado: mostrar cadastro (enroll TOTP),
       confirmar com código; após verificar, entra. (Decisão: MFA obrigatório
       para admin; não pular cadastro.)
  4. `servidor`/`consulta`: sem etapa MFA.
  5. Carregar dados/decisão de UI conforme papel.
- Para não duplicar lógica entre index/admin, criar métodos de MFA/login em
  `db.js` (aditivos; ver 4.3) e, se necessário, um pequeno módulo
  `js/core/auth-comum.js` carregado nos dois HTMLs (CSP self; incluir nos
  testes unitários que usam `carregarScripts`). Não usar bundle/build.
- Recuperação de senha:
  - No admin/index, “Esqueci minha senha” pede e-mail e chama
    `DB.solicitarRecuperacao(email)`; mensagem genérica de sucesso (“Se o
    e-mail estiver cadastrado, enviaremos um link para definir nova senha.”).
    Erros de rate limit/ SMTP mostrar mensagem orientando falar com o admin.
  - Configurar no Supabase Dashboard (ação do dono): Site URL e Redirect URLs
    permitidas para `https://josemelao.github.io/sisagri/admin.html` e
    `http://localhost:5173/admin.html` (e variação de index se usar).
  - Tela “Definir nova senha” (em `admin.html`, detectando evento
    `PASSWORD_RECOVERY`/hash de recuperação): campo senha + confirmar, regra
    mínima (mínimo 8 caracteres; validar igualdade), chamar
    `DB.definirNovaSenha(senha)` (`updateUser`), mostrar sucesso, encerrar
    sessão de recuperação e voltar ao login. Se o usuário for admin e tiver
    MFA, o login normal depois pede o código.
  - SMTP: implementar suporte normal do Supabase Auth; documentar que o envio
    automático confiável exige SMTP próprio configurado pelo dono. Sem SMTP, a
    tela de usuários oferece “Gerar link de redefinição” (Edge Function) para
    o admin copiar/enviar manualmente; esse link também expira e não deve
    ser logado.

### 4.3 `db.js` — métodos e boot (evoluções aditivas)

- **Papéis/sessão:** manter `isAdminLoggedIn`, `carregarPapel`, `isStaff`,
  `podeExcluir`, `adminLogin`, `entrar`, `aoMudarSessao`, `adminLogout`,
  `sair`; adaptar/estender sem quebrar assinatura. Adicionar:
  - `autenticado()` (bool; true para qualquer papel),
  - `podeConsultar()` (bool),
  - `papelAtual()` (alias/getter do papel),
  - `mfaSituacao()`, `mfaInscreverTotp()`, `mfaConfirmarTotp(factorId,codigo)`,
    `mfaDesafiarTotp(factorId,codigo)`, `mfaListarFatores()`,
    `mfaRemoverFator(factorId)` (wrappers finos de `_sb.auth.mfa.*`, retorno
    `{ok, ...}` sem lançar),
  - `solicitarRecuperacao(email)`, `definirNovaSenha(senha)`,
  - `sessaoInatividadeMinutos()` / `salvarSessaoInatividade(minutos)` (tabela
    `app_seguranca`; fallback 360 se falhar/offline),
  - `listarUsuarios()`, `criarUsuario(email,papel)`, `alterarPapel(userId,papel)`,
    `gerarLinkRecuperacao(email)`, `revogarSessoes(userId)` (chamam a Edge
    Function `admin-users` com o JWT da sessão; nunca service_role),
  - `ultimaSincronizacao()`/status incluindo `salvoEm` e `offline` (para o
    selo), `logoutPorInatividade()` (usa `adminLogout` limpando cache e
    registra motivo para a UI mostrar “Sessão encerrada por inatividade.”).
- **Resolução de papel no boot (`_initSupabase`):**
  - sem sessão → não carregar coleções; `_db={}`; sinalizar `sem_sessao`
    (index/admin mostram gate de login).
  - com sessão: resolver papel; se nulo → logout; se `admin`/`servidor` →
    comportamento atual de staff (inclui rascunhos no admin; no index mantém
    `_podeVerRascunhos=false` e render público, mas com PII/relatórios conforme
    papel); se `consulta` → `_podeEditar=false`, `_podeConsultar=true`, carregar
    publicados; para `funcionarios`/`veiculos` usar as relações
    `funcionarios_publico`/`veiculos_publico`; excluir coleções internas
    (`escalaFerias` e, nas fases de negócio, `vencimentos`/equipe).
  - `admin` com fator e JWT `aal1`: o boot deve detectar
    `mfaSituacao().precisaDesafiar` antes de carregar dados e manter apenas a
    tela de desafio; se por algum motivo a RPC/policy recusar, não exibir
    dados (fail-closed) e voltar ao desafio/login.
  - `CAMPOS_PUBLICOS` permanece no código e é a fonte da lista de colunas das
    views (documentar referência cruzada; teste unitário pode conferir a lista
    esperada).
- **`_resolverAcessoInterno`:** substituir por resolução baseada em
  `meu_papel`/`mfaSituacao` (ou adaptar mantendo `motivoUltimoAcesso` com
  valores já usados: `'ok'`, `'sem_sessao'`, `'sem_permissao'`, `'erro'`, e
  adicionar `'mfa_pendente'` se útil). `DB.temAcessoInterno()` continua
  significando admin/servidor (pode editar) para não mudar UI existente.
- **`_loadSupabaseCollection`:** escolher relação/tabela conforme papel:
  funcionarios/veiculos → view pública para `consulta`; tabela base para
  staff. Não usar view pública para staff no admin (precisa drafts/PII).
- **Local mode/fallback:** `USE_SUPABASE` desligado ou dev/local continua
  usando `_initLocal`/`dados.js` como hoje para desenvolvimento/testes;
  em produção configurada, sem login não carregar fallback publicamente
  (o gate de login vem antes). Preservar `_carregarDadosFallback` para o
  caminho local/dev e para o retrato offline quando aplicável.
- **Cache local/offline:** ver Fase 2 (metadados de sincronização/papel,
  timeout, fila). A identidade do cache continua sendo `uid` do usuário
  autenticado; nunca gravar cache para visitante sem login em produção.

### 4.4 Tela “Usuários e permissões” (admin)

- Nova seção no admin (nav `data-section="usuarios"`, `#section-usuarios`,
  visível **somente admin**; `servidor` não vê). Usar o padrão visual das
  listas admin (`js/admin/list-controller.js` ou tabela simples com busca,
  contador, paginação/estado vazio, `caption`, `aria-label`, foco).
- Colunas: E-mail, Papel (`admin`/`servidor`/`consulta`/`sem acesso`), Criado
  em / Último acesso (se disponível via Admin API), Ações.
- Ações (via Edge Function `admin-users`):
  - **Criar usuário:** modal com e-mail e papel; função cria usuário no Auth
    com senha aleatória forte e `email_confirm: true`, insere vínculo em
    `app_admins`, gera link de recuperação/primeiro acesso; retornar `{email,
    link}` e exibir com botão “Copiar link” + aviso “envie por WhatsApp/e-mail;
    o link expira e não deve ser compartilhado publicamente”. Nunca exibir senha
    nem permitir que o admin escolha senha de terceiro na tela.
  - **Alterar papel:** select + botão salvar; valida enum; proibir o admin de
    remover/rebaixar a si mesmo (evita lockout); confirmar mudança; registrar
    auditoria.
  - **Remover acesso:** define papel nulo/remove de `app_admins` e revoga
    sessões; mantém conta no Auth (não apaga histórico) ou opção separada só
    para admin; mensagem clara.
  - **Gerar link de redefinição:** mostra link copiável; usado também sem SMTP.
  - **Revogar sessões:** encerra sessões do usuário; se for o próprio admin,
    avisar que precisará logar de novo.
- Não permitir que `servidor`/`consulta` chamem a Edge Function: a função
  valida o JWT do chamador com cliente user-scoped e chama `rpc('is_admin')`
  (que já exige admin + MFA `aal2`); se falso, 403. Service role só dentro da
  função.
- Edge Function `supabase/functions/admin-users/index.ts`:
  - CORS restrito às origens do site + localhost (`ALLOWED_ORIGINS` ou lista
    fixa configurável por secret), tratar `OPTIONS`;
  - ações POST JSON `{acao: 'listar'|'criar'|'alterar-papel'|'remover-acesso'|
    'gerar-link'|'revogar-sessoes', ...}`;
  - usar `SUPABASE_SERVICE_ROLE_KEY` de Secrets do projeto (nunca hardcode);
    `SUPABASE_URL`/`SUPABASE_ANON_KEY` do ambiente da função;
  - nunca retornar `service_role`, tokens internos ou dados sensíveis além do
    necessário; log de erro sem token;
  - deploy por ação do dono (Dashboard → Edge Functions ou CLI), documentado no
    handoff privado; testar via chamada autenticada e via chamada anônima
    (deve negar).
- `db.js` ganha cliente `DB.usuarios.*` chamando a função e normalizando
  `{ok, dados, erro}` (nunca lançar para a UI).

### 4.5 Configurações → Segurança e MFA (admin)

- Na seção `configuracoes` (já admin-only pelo `aplicarPermissoesUI`) adicionar
  bloco “Segurança”:
  - **Encerrar sessão por inatividade:** select 30 min / 1 h / 6 h (valores
    30/60/360), salvar via `DB.salvarSessaoInatividade` (tabela
    `app_seguranca`); texto explicando que é inatividade, não tempo total de
    uso; mostrar valor atualizado.
  - **Autenticação em dois fatores (admin):** status “Ativado”/“Não ativado”;
    botão “Cadastrar autenticador” (QR + segredo + confirmação) se não houver;
    lista de fatores TOTP com opção de remover (permitir cadastrar um segundo
    fator de backup com nome “backup”); aviso de que o Supabase não fornece
    códigos de recuperação e que a recuperação é pelo dono no Supabase.
  - **Exportar dados:** substituir botão antigo por “Baixar snapshot público
    (sem PII)” (ver Fase 2) com texto explicativo.
- Timer de inatividade (compartilhado index/admin):
  - carregar `inatividade_minutos` após login (default 360 se falhar);
  - registrar última atividade em `localStorage` (chave nova, ex.:
    `sisagri_ultima_atividade`, timestamp throttle ~30s) ouvindo
    `pointerdown`, `keydown`, `touchstart`, `focus` e `visibilitychange`;
    sincronizar entre abas; ao carregar, se `Date.now() - ultimaAtividade >
    limite`, fazer logout imediato limpando cache;
  - timer (check periódico ~30s + ao voltar à aba) chama
    `DB.logoutPorInatividade()`; mostrar no login “Sessão encerrada por
    inatividade.”; admin.html e index usam a mesma lógica/limite.
  - O backstop do Supabase Dashboard (Inactivity timeout) será configurado pelo
    dono em 360 min; se o admin reduzir no painel, o app desloga antes e limpa
    o cache local (o dashboard não precisa ser alterado a cada mudança de UI).
- MFA no banco: já descrito em 4.1.2/4.1.5; não esquecer que o `DB.adminLogout`
  deve continuar limpando `_acessoInterno`, `_podeVerRascunhos`, cache da
  identidade, `papel`, `usuarioAtual` e novos estados; `sair`/`logoutPorInatividade`
  usam o mesmo caminho.

### 4.6 Aceite da Fase 1
- Sem sessão: index e admin mostram só login (e mensagem offline se sem rede);
  nenhuma chamada de conteúdo com `anon`; URL direta sem login não renderiza
  dados.
- `admin`: obrigatório cadastrar MFA se ainda não tiver; depois login pede
  código; banco recusa `aal1` quando há fator verificado; `adminLogout` limpa
  tudo.
- `servidor`: login sem MFA; vê tudo; não exclui; não acessa Configurações/
  Usuários; não altera `app_admins`.
- `consulta`: login sem MFA; vê o que hoje é público; não vê PII, rascunho,
  escala, relatórios, acesso rápido, painel admin; não escreve; Storage
  publicado ok.
- Tela de usuários funciona (listar/criar/papel/link/revogar), protegida por
  `is_admin()` + MFA; papel registrado em auditoria.
- Inatividade configurável e logout limpa cache; redefinição de senha funciona
  (com SMTP ou link gerado pelo admin).
- Testes unit/e2e/SQL atualizados e verdes; probes `anon` negados.

---

## 5. Fase 2 — Privacidade, confiabilidade e offline

### 5.1 Export seguro (`dados.js`)
- Remover `exportar-dados` → `DB.exportarDadosJS()` do jeito atual (banco
  completo). Implementar `DB.exportarSnapshotPublicoJS()` (ou renomear com
  contrato documentado, preferindo manter `exportarDadosJS` como alias seguro
  para não quebrar chamadas antigas):
  - fonte: `_db` atual;
  - coleções permitidas: as mesmas do fallback público, com sanitização
    explícita por allowlist de colunas; no mínimo excluir sempre
    `cpf`, `telefone`, `email`, `chassi`, `renavam`, `matricula`? **Atenção:**
    `matricula` está em `CAMPOS_PUBLICOS` e o dono já decidiu que matrícula é
    pública; manter conforme `CAMPOS_PUBLICOS`. Excluir `escalaFerias`,
    `audit_log`/configurações e qualquer campo interno novo (ex.: campos de
    equipe/onboarding);
  - não incluir `arquivo_data`/URLs assinadas; manter apenas metadados/paths
    públicos;
  - gerar download `dados.js` com aviso no topo “snapshot público — sem dados
    pessoais” e timestamp;
  - botão no admin com rótulo “Baixar snapshot público (sem PII)” e explicação;
    teste unitário varre o JSON gerado e falha se aparecer chave proibida ou
    valor de PII conhecido; comparar com `scripts/gerar-dados-fallback.mjs`
    (que continua sendo o caminho para o fallback versionado).

### 5.2 Timeout de boot, selo de frescor e modo offline
- **Timeout:** constante `BOOT_TIMEOUT_MS = 9000` (ajustável) no caminho de
  carga do Supabase em `dbInit`; usar promessa com corrida/timeout e
  `AbortController`/`.abortSignal` quando o client suportar; proteger contra
  resposta atrasada sobrescrever `_db` (usar geração de boot/`_geracaoAuth`
  existente ou contador de boot). Em timeout:
  - se sessão local válida e existe cache da identidade → abrir em **modo
    cache/offline** com selo;
  - se sem sessão → tela de login + mensagem offline (sem dados);
  - se sessão aparente mas sem cache → mensagem de falha + “Tentar novamente”.
- **Selo persistente:** elemento no topo (index: dentro do header/sidebar
  visível também no mobile; admin: perto do status do banco, reaproveitar
  `#admin-db-status`/texto ou novo chip) com estados:
  - online: “Atualizado às HH:MM” (ou “Dados sincronizados às HH:MM”);
  - offline/cache: “Sem conexão — dados locais de DD/MM HH:MM” com botão
    “Tentar novamente”;
  - pendências: “N alteração(ões) pendente(s)” (se fila > 0);
  - não usar popup repetitivo; `role="status"`/`aria-live="polite"` sem
    atrapalhar leitor de tela; texto curto.
  - `DB.getStatus()` ganha campos `salvoEm`, `offline`, `pendentes` (aditivo);
    disparar `db:status-changed` nas transições. Ao voltar online
    (`window online`) e/ou foco/visibilidade, tentar revalidar; atualizar selo.
- **Cache por identidade:** manter chaves `smader_db_v1:<identidade>` e fila
  `...pendentes:<identidade>`. Adicionar metadados de cache (chave nova, ex.:
  `smader_db_meta_v1:<uid>`): `{salvoEm, papel, atualizadoEm}` para permitir
  abrir offline somente para quem já estava logado e limpar tudo no logout.
  Nunca gravar cache de produção sem sessão. `_limparCacheIdentidade` remove
  também a meta e chaves novas de sessão/PII; logout por inatividade usa isso.
- **Regras por estado:**

| Estado | Tela | Dados | Escrita |
|---|---|---|---|
| Sem sessão + online | Gate de login | Nenhum | — |
| Sem sessão + offline | Gate com aviso offline/retry | Nenhum (não ler `dados.js`/cache) | — |
| Logado + online | App normal | Supabase | Normal |
| Logado + falha/timeout + cache | App + selo offline “dados locais de HH:MM” | Cache da identidade | Permitida na fila existente, selo de pendências |
| Sessão expirada/inatividade | Gate de login + motivo | Limpa cache/DOM | — |
| Modo local/dev (sem Supabase) | Comportamento de desenvolvimento atual | Fallback local | Local |

- **Fila offline/conflito:** manter `_enfileirarPendente`, `_executarPendente`,
  `_reprocessarPendentes`, `flushPendingWrites`, `getPendingWrites`; no replay
  de `update`, enviar a checagem por `updated_at` anterior (hoje `_executarPendente`
  só faz `.update().eq('id', id)`); se 0 linhas atualizadas, tratar como
  conflito: não descartar silenciosamente, manter/avisar “Registro alterado por
  outro usuário; recarregue”, recarregar coleção quando online. Mostrar
  pendências no selo/status como já existe no admin; ao reconciliar, atualizar.
  Testes unitários novos para replay/conflito e timeout (mock de rede).
- **Anexos offline:** não prometer; o texto de ajuda do selo pode dizer
  “Anexos e imagens podem não abrir sem conexão”. URLs assinadas continuam só
  em memória (não persistir em `_db`/localStorage).

### 5.3 Retenção do `audit_log`, backup e documentação LGPD
- **Retenção do audit_log:** 12 meses (decisão já sugerida; confirmar no
  handoff). Como `limpar_audit_log()` exige `is_admin()`, criar função interna
  de agendamento (ex.: `public.limpar_audit_log_agendado()`, `security definer`,
  `revoke all` de `public/anon/authenticated`, executável só pelo owner) ou
  ajustar a checagem para permitir execução por `postgres`/`service_role` sem
  JWT, mantendo a RPC pública restrita a admin. Habilitar `pg_cron` no
  dashboard Supabase (extensão) e agendar mensal (ex.: dia 1, 03:00) via
  migration, ou, se o dono preferir não habilitar, documentar rotina manual
  mensal no repo privado. Nenhum cliente deve conseguir chamar a função de
  agendamento.
- **Backup/restauração:** documentar no repo privado que o plano Free do
  Supabase não tem backup baixável e pode pausar projeto com baixa atividade;
  definir procedimento do dono (export lógico via `pg_dump`/dashboard e cópia
  de objetos do Storage, guardados em local restrito) e um teste de restauração
  no projeto de teste. Não colocar credenciais de banco/serviço no repo.
- **Documentos LGPD internos** (repo privado): inventário de dados pessoais
  (campos de `funcionarios`/`veiculos`/arquivos, finalidade, quem acessa,
  retenção), política de funcionário desligado/anonymização, checklist de
  incidente, encarregado/canal de solicitação, avaliação do preview Office
  Online (terceiro). Não é código; registrar como anexos do handoff.
- **Auditoria de configurações/papéis:** já prevista na 0019/0020; conferir na
  tela de histórico a exibição dos novos eventos.

### 5.4 Aceite da Fase 2
- Timeout testado com Supabase lento/bloqueado; selo reflete online/offline/
  pendência; sem login offline não vaza cache/fallback.
- Export do admin não contém PII/escala; teste unitário verde.
- Replay offline respeita `updated_at` e conflito é visível; testes verdes.
- Retenção agendada ou rotina documentada; docs LGPD/backup no repo privado.

---

## 6. Fase 3 — UX e Admin “Hoje”

### 6.1 Busca global em todas as páginas (`Ctrl/Cmd+K`)
- Escopo: `index.html` (não alterar buscas internas do admin).
- Manter o campo de busca do dashboard como está, apenas com dica visual
  discreta (`<kbd>Ctrl K</kbd>` ou placeholder/ícone) sem redesenhar o layout.
- Listener global de teclado:
  - `Ctrl+K`/`Cmd+K` (sem Alt) abre/fecha a palette em qualquer página;
  - `/` abre somente quando o foco não está em `input`, `textarea`, `select`
    ou `contenteditable` e sem modificadores; não interferir em atalhos do
    navegador;
  - `Escape` fecha; foco volta ao elemento anterior.
- Palette: overlay/modal acessível (`role="dialog" aria-modal="true"`,
  `aria-label="Busca global"`), campo de busca, resultados agrupados por
  módulo, reaproveitando o índice global existente (`buildGlobalIndex`/
  `normalizarBusca`/ranking/highlight) e respeitando papel/publicado (consulta
  não pesquisa rascunho; staff busca o que está carregado conforme tela).
  Mínimo 2 caracteres como hoje. Setas cima/baixo navegam com
  `aria-activedescendant`, Enter abre o item (navega ao módulo e abre detalhe
  ou chama o handler existente), clique também; mostrar dica “Esc para fechar”
  e estado vazio. Limitar a ~20 resultados ou por grupo, com “Ver todos” se
  necessário. CSS vai em `css/03-header-search.css`/`08-responsive.css`
  (respeitar regra das 9 camadas; não criar `@import`/nova camada). Novo JS
  sem handlers inline (CSP), usar `addEventListener`/delegação.
- Testes: unit para parser/ranking se extraível; e2e para abrir com teclado em
  página não-dashboard, filtrar, abrir resultado, fechar e devolver foco.

### 6.2 Links profundos e “Copiar link”
- Estender o parser de hash/rota para `#/pagina` e `#/modulo/id` (ex.:
  `#/funcionarios/3`, `#/manuais/2`, `#/processos/1`, `#/arquivos/3`,
  `#/veiculos/1`, `#/sistemas/1`, `#/servicos/1`, `#/agenda/evento/3`,
  `#/agenda/aviso/2`; para Informações pode manter só `#/informacoes`).
  Hash inválido continua caindo no dashboard (comportamento atual).
- Ao abrir link profundo: navegar à página, garantir carga/revalidação do
  módulo e só então abrir o detalhe se o registro existir e for permitido
  (`isPublished` para consulta; staff conforme tela); se não existir/rascunho/
  sem permissão: não abrir e mostrar aviso discreto “Registro não encontrado ou
  indisponível”, mantendo a página do módulo. Nunca revelar existência de
  rascunho para consulta.
- Em cada painel de detalhe, botão “Copiar link” (ícone/link, com
  `navigator.clipboard` + fallback e feedback “Link copiado”); monta
  `location.origin + location.pathname + '#/<modulo>/<id>'` (ou rota de
  agenda correspondente). Funciona para staff/consulta/publicados; não copiar
  link de rascunho no index.
- Ao fechar o detalhe, se o hash aponta para o registro, normalizar para
  `#/pagina` com `replaceState` (sem criar entrada extra no histórico); ao
  navegar para registro pelo clique, atualizar hash se não for custoso, mas
  não quebrar voltar/avançar existentes; testar ambos.
- Atualizar `tests/unit/script-hash-routing.test.mjs` e e2e para os novos
  formatos e fallback.

### 6.3 PII mascarada com toggle “Revelar dados”
- Escopo: index para staff (`admin`/`servidor`) em fichas de funcionário e
  veículo e nos relatórios imprimíveis (onde hoje aparecem CPF, telefone,
  e-mail, chassi, RENAVAM). O admin de edição mantém inputs com valores reais
  (necessário para salvar). `consulta` nunca recebe PII para mascarar.
- Estado: `piiRevelado` em memória (default `false`). Toggle “Revelar dados” /
  “Ocultar dados” visível na ficha/detalhe e na barra do relatório; **não
  expira sozinho**; permanece no estado escolhido durante a navegação SPA até
  o usuário desligar, recarregar a página ou sair/logout (nesse caso limpar e
  voltar mascarado). Sincronizar o mesmo estado entre ficha e relatório na
  mesma sessão SPA (ex.: variável/estado global do script + re-render).
- Máscaras (funções puras em `js/core/utils.js` ou helper testado):
  - CPF: `***.***.***-**` (ou manter formatação com asteriscos; nunca dígitos);
  - telefone: `(**) ****-****`;
  - e-mail: `***@***` (ou primeira letra + `***@***.***`, escolher uma e
    testar);
  - chassi: `****************`;
  - RENAVAM: `***********`;
  - vazio/nulo: `—` como hoje.
  - Quando revelado, mostrar o valor original escapado com `escapeHtml`.
- Relatórios: barra de ferramentas ganha o toggle; impressão (`window.print`)
  e CSV usam o estado atual (mascarado se toggle off; completo se on). Botão
  deve ser acessível e com `aria-pressed`. Ao sair/logout/resetar relatório
  voltar padrão mascarado. Testes: garantir que HTML inicial não contém os
  valores crus de PII para staff quando mascarado; após toggle contém; CSV
  idem; logout limpa.

### 6.4 Saudação dinâmica
- `index.html` deixa o `<h1>` do dashboard com id (ex.: `#saudacao-dashboard`)
  em vez de texto fixo “Bom dia, equipe 🌿”.
- Ao carregar app autenticado, definir `Bom dia` (hora < 12), `Boa tarde`
  (< 18), `Boa noite` (resto) + `, <nome>`:
  - nome: `user_metadata.nome`/`name`/`full_name` se existir; senão derivar do
    e-mail (parte antes do `@`, trocar `.`/`_`/`-` por espaço, capitalizar
    palavras com regra pt-BR simples, sem inventar acento); se não houver,
    “equipe”.
- Recalcular ao voltar para a aba (`visibilitychange`) se o dia virou; não
  quebrar testes de título/heading (`h1` continua h1). Sem login, gate não
  mostra saudação.

### 6.5 Relatórios — CSV
- Adicionar botão “Baixar CSV” (`#relatorio-csv-btn`) na
  `.relatorio-toolbar` ao lado de Imprimir; visível apenas para quem vê
  relatórios (admin/servidor; consulta não acessa relatórios).
- Implementar geração de CSV a partir dos mesmos dados/filtros/ordenação que o
  relatório atual usa. Para relatórios de tabela/blocos:
  - funcionários/veículos/serviços/agenda/histórico/escala: colunas iguais às
    do relatório (incluindo PII mascarada conforme 6.3); blocos (secretaria/
    município/órgãos) viram linhas “Bloco;Campo;Valor”.
  - Escape CSV: aspas duplas quando contiver `;`, `"`, quebra de linha;
    duplicar `"`; separador `;`; BOM UTF-8 (`\uFEFF`) para Excel pt-BR;
    quebra de linha `\r\n`; nome `relatorio-<tipo>-AAAA-MM-DD.csv`.
- Testes unitários para montagem/escape e para PII mascarada; e2e baixando o
  arquivo (Playwright download) ou testando função exposta.

### 6.6 Calendário `.ics` + compartilhamento
- Criar helper puro (ex.: `js/core/ical.js` ou dentro de `utils.js`, testado)
  que gera `.ics` RFC 5545 para um evento/vencimento:
  - `BEGIN:VCALENDAR`/`VERSION:2.0`/`PRODID:-//SisAgri SMADER//PT-BR`,
    `CALSCALE:GREGORIAN`, `BEGIN:VEVENT`, `UID` estável
    (`sisagri-evento-<id>@cidadeocidental` ou tipo+id), `DTSTAMP` UTC,
    `DTSTART`/`DTEND`: se sem hora, all-day (`VALUE=DATE`, DTEND dia seguinte);
    se com hora, usar `America/Sao_Paulo` com `VTIMEZONE` ou horário local
    flutuante consistente (documentar; preferir TZID com VTIMEZONE); `SUMMARY`
    título, `LOCATION` local, `DESCRIPTION` descrição, `URL` deep link quando
    houver; escapar `\`, `,`, `;`, quebras de linha e dobrar linhas longas
    (75 octetos) conforme RFC; CRLF.
  - Botão “Adicionar ao calendário” no painel de detalhe do evento (e, na
    Fase 5, no vencimento) e onde fizer sentido na agenda. Gera Blob
    `text/calendar;charset=utf-8` com `download="evento-<id>.ics"`; abrir no
    celular/Outlook/Google Calendar oferece adicionar.
- Compartilhar por WhatsApp:
  - Implementar “Copiar link” (deep link `#/agenda/evento/<id>`) no detalhe do
    evento; o destinatário abre o app (faz login se precisar), vê o evento e
    toca “Adicionar ao calendário”. É o caminho recomendado e preserva o site
    fechado.
  - Deixar **registrado como opcional/backlog** um endpoint Edge Function que
    devolva `.ics` direto por link público/assinado; se implementado depois,
    exigir token/expiração ou decisão explícita do dono sobre expor evento
    publicado; não bloquear a Fase 3 por isso.
- Testes unitários para conteúdo/escape/CRLF do `.ics`, all-day vs com hora,
  e e2e para existência do botão/download.

### 6.7 Admin “Hoje” (substitui `renderOverview`/contadores)
- Manter `data-section="overview"` e `#section-overview` (não quebrar nav);
  alterar título visível para “Hoje”/“Visão geral” e conteúdo renderizado por
  `renderOverview()` dentro de `#overview-grid` (ou container novo). Layout em
  cards responsivos usando CSS admin existente/pequenas regras em `admin.css`.
- Cards V1 (todos com estado vazio amigável, contagem e links/botões de ação):
  1. **Atalhos:** Novo aviso, Novo evento, Abrir histórico (auditoria), Abrir
     relatórios (link para index `#/relatorios`? admin não tem rota; usar
     `index.html#/relatorios` ou omitir se inviável), Novo vencimento (Fase 5).
     Botões usam ações existentes ou `data-acao`.
  2. **Rascunhos pendentes:** percorrer as coleções de conteúdo carregadas;
     usar o critério de rascunho existente (`isDraftRecord`/`publish_status
     !== 'published'`, sem tratar ausência como publicado indevidamente — na
     dúvida, rascunho). Mostrar total e lista (até ~5) com coleção, rótulo
     (`titulo`/`nome`/`assunto`), data e botão “Revisar” que navega à seção
     correspondente (`renderSection(colecao)`/libera nav). Se 0: “Nenhum
     rascunho pendente.”
  3. **Conteúdo desatualizado (> 6 meses):** usar `updated_at` quando existir
     (comparar com `Date.now() - 180 dias`); agrupar/top itens com título,
     coleção, data; link para seção. Ignorar registros sem `updated_at` (dados
     antigos/fallback) ou mostrar como “sem data” em contagem separada (não
     acusar erro). Não rodar em dados que o papel não pode ver (admin page é
     staff).
  4. **Cadastro incompleto (regras explícitas, sem falso positivo):**
     - `arquivos`: sem origem (`!storage_path && !url && !arquivo_data`);
       arquivo sem tags (`!tags?.length`);
     - `sistemas`: sem `url` ou sem `descricao`;
     - `servicos`: sem `descricao` ou sem `como_solicitar`;
     - links (`sistemas`, `acessoRapido`, `arquivos.url`): URL preenchida que
       não começa com `https://` (ou `http://`? regra decidida: sinalizar fora
       de `https://`);
     - `agenda_eventos`/`processos`/`manuais`: data fim anterior à data
       inicial quando aplicável; **não** sinalizar evento passado como erro
       (eventos passados publicados alimentam o Histórico de Eventos de
       propósito); sinalizar evento sem título ou sem data quando o tipo
       exigir? manter regra simples: sem `titulo` ou `data` inválida.
     - Mostrar contagem por regra + lista curta com link para a seção/edição;
       se 0, “Cadastro em dia”.
  5. **Próximos 7 dias:** eventos ativos/futuros (reaproveitar lógica de datas
     do script/`parseEventoDateTime` ou helper equivalente no admin) com data
     entre hoje e +7 dias; mostrar título, data/hora, local; link para Agenda.
     (Se Fase 5 já existir, incluir vencimentos vencendo em 7 dias.)
  6. **Equipe de férias hoje:** `escalaFerias` com `periodo_inicio <= hoje <=
     periodo_fim`; mostrar `nome`/`cargo` e data fim; se 0, “Ninguém de férias
     hoje.” (Usa campos já existentes: `funcionario_id, nome, cargo,
     periodo_inicio, periodo_fim, status, publish_status`.)
  7. **Últimas alterações:** chamar `DB.auditoria.listar({limite: 5})` (somente
     se `DB.podeExcluir()`? audit é `pode_editar` → admin/servidor; admin page
     só staff; tratar erro/ocultar card se falhar); mostrar data, tabela,
     operação, rótulo, usuário; botão “Ver histórico” muda para seção
     `auditoria` (`renderSection('auditoria')`/nav).
- Acessibilidade: headings corretos, listas com `aria-label`, botões com
  rótulos claros, contadores não depender só de cor; evitar HTML sem escape
  (usar `escHtml`/`escUrl`).
- Atualizar `renderOverview()` chamado em init/salvar/excluir; cuidado com
  async do audit (não sobrescrever card após troca de seção? aceitável, mas
  guardar se `#section-overview` existe). Atualizar testes
  `admin-listas-painel.test.mjs`/outros que esperem contadores antigos; criar
  testes unitários para funções puras de regras do “Hoje” (rascunhos, >6m,
  cadastro incompleto, férias hoje, eventos 7d) se extraídas para helpers
  testáveis.
- V2 (não fazer agora, deixar registrado): prazos vencendo, ciências
  pendentes, lembrete de backup, verificação de links externos, responsável/
  revisão por item.

### 6.8 Aceite da Fase 3
- `Ctrl+K` funciona em todas as páginas do index; dashboard sem mudança
  visual além da dica; acessível por teclado.
- Links profundos abrem registro correto, respeitam rascunho/papel, copiam
  link; rotas antigas continuam.
- PII mascarada por padrão em ficha/relatório/CSV; toggle não expira sozinho,
  persiste na sessão SPA, volta mascarado em reload/logout; `consulta` nunca
  recebe PII.
- Saudação dinâmica com nome/hora; relatórios baixam CSV correto; `.ics`
  gera arquivo válido e botão de copiar link do evento.
- Admin “Hoje” funcional com os 7 cards, sem contadores mortos; testes verdes.

---

## 7. Fase 4 — Guardrails e higiene técnica (P2)

### 7.1 Uploads e integridade
- **MIME/servidor:** configurar `allowed_mime_types` nos 3 buckets via
  migration/dashboard (preferir migration versionada se o schema de Storage
  permitir `update storage.buckets set allowed_mime_types = array[...]`):
  - `arquivos-smader`: `application/pdf`, `application/msword`,
    `application/vnd.openxmlformats-officedocument.wordprocessingml.document`,
    `application/vnd.ms-excel`,
    `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`,
    `application/vnd.ms-powerpoint`,
    `application/vnd.openxmlformats-officedocument.presentationml.presentation`,
    `text/plain`, `application/zip`, `image/jpeg`, `image/png` (manter
    `image/webp` se aceito); **bloquear** `text/html`, `image/svg+xml`,
    `application/javascript`, executáveis;
  - `funcionarios-fotos-smader` e `manuais-imagens-smader`: `image/jpeg`,
    `image/png`, `image/webp` (e `image/gif` se já usado; conferir dados reais
    antes de restringir para não quebrar uploads existentes);
  - manter limite 10 MB (ou alinhar `maxMB=10` do admin).
- **Cliente:** adicionar `accept` nos inputs de arquivo/foto/imagem; validar
  extensão/MIME e tamanho antes de subir com mensagem clara (toast/erro
  inline) e sem apagar o arquivo pendente; erros do Storage traduzidos
  (“Tipo de arquivo não permitido”, “Arquivo maior que 10 MB”).
- **Exclusão com vínculos:** criar helper de dependências (testável) e chamar
  em `confirmarDelecao` antes de abrir confirmação; listar referências:
  - `funcionarios`: `escalaFerias.funcionario_id`, `veiculos.motorista_ids`
    (e futuros `responsavel_id`/atribuições);
  - `arquivos`: `manuais.documentos`/passos? (conferir formato real:
    `manual.documentos[].arquivo_id`/`arquivo_id`), `veiculos.arquivo_ids`,
    `servicos.documentos` (se referenciam arquivo_id);
  - `manuais`: `processos.etapas[].manuais_ids`/`manuais_ids` do processo,
    `sistemas.manuais_ids`, `servicos.manuais_ids` (conferir nomes reais no
    código antes);
  - `processos`: `servicos.processos_ids`, `sistemas.processos_ids`;
  - `veiculos`: sem referências inversas relevantes;
  - `vencimentos` (Fase 5): vínculos `vinculo_tipo/id`.
  Comportamento: mostrar modal “Este item é usado em: …” com botão “Cancelar”
  e, ou bloquear, ou oferecer “Remover referências e excluir” somente admin
  (decisão segura: bloquear exclusão quando houver vínculo e orientar remover
  antes; se o dono quiser massa, oferecer limpeza explícita). Não deixar id
  órfão silencioso. Testes unitários para o detector e para obter o rótulo.
- **Validações de formulário (admin):**
  - URLs (`sistemas.url`, `acessoRapido.url`, `arquivos.url` quando não houver
    upload): exigir `https://` (ou http? decidir: `https://` apenas para novos;
    não bloquear legado sem aviso); validar comprimento razoável; mensagem
    inline no padrão `validarObrigatorioV2`;
  - eventos: se `data_fim` preenchida e `data_fim < data`, bloquear com toast/
    erro inline; se `tipo === 'prazo'` manter regra atual de data final/hora
    final; avisar (não bloquear?) quando publicar evento já encerrado?
    Decisão: não bloquear porque eventos passados podem ser histórico; apenas
    confirmar se o usuário quiser; manter simples: validar ordem das datas;
  - duplicidade: ao salvar novo registro em coleções com título/nome forte
    (avisos, manuais, processos, sistemas, serviços, agenda, arquivos),
    detectar mesmo título/nome normalizado (trim/case/acento) na mesma coleção
    e avisar “Já existe um registro com este nome. Salvar mesmo assim?” com
    confirmação; não bloquear dados legados;
  - tamanho máximo de campos textuais (ex.: 10.000 chars para descrições,
    500 para títulos/URLs) via `maxlength`/validação para evitar lixo; escolher
    limites e documentar.
- Testes: unit para validações/escape; e2e/unit para exclusão bloqueada.

### 7.2 Higiene de CI/suprimentos/observabilidade
- Pinar GitHub Actions (`checkout`, `setup-node`, `upload-artifact`,
  `configure-pages`, `upload-pages-artifact`, `deploy-pages`) no SHA do commit
  correspondente (manter comentário com versão); Dependabot para GitHub
  Actions e npm (config em `.github/dependabot.yml`).
- Incluir `npm audit --audit-level=high` no CI (ou job separado) e rotina
  documentada para atualizar `vendor/supabase-js` quando necessário, mantendo
  hash/SRI testado (`tests/e2e/cdn.spec`/testes existentes).
- Cache busting: adicionar query string de versão (`?v=2.x.x` derivada de
  `package.json`/constante) nos `<link>` CSS/JS locais ou aviso de nova versão
  no boot; se optar por constante, atualizar teste que confere HTML/URLs;
  cuidado com `src` de `db.js`/`dados.js` e CSP (continua `'self'`).
- Auditoria de `app_settings`/`app_admins`: já na Fase 1; se não entrou,
  garantir agora.
- CI/E2E: criar uma conta `consulta` de teste (ação do dono/SQL) e usá-la nos
  testes de leitura; manter credenciais admin/servidor apenas onde o teste
  exige papel elevado; secrets continuam só no GitHub Actions. Não gravar
  credenciais no repo.
- Cabeçalhos HTTP (frame-ancestors/X-Frame-Options/Referrer-Policy/
  Permissions-Policy/HSTS): GitHub Pages não suporta; registrar como
  “quando/se migrar hospedagem”; não é bloqueio agora.
- Instagram: sem ação técnica agora; dono resolve acesso ao celular/token;
  quando publicar a Edge Function, definir `IG_ALLOWED_ORIGINS` e testar
  fallback do widget.

### 7.3 Aceite da Fase 4
- Buckets rejeitam MIME fora da allowlist e cliente avisa antes; uploads
  legados válidos continuam abrindo.
- Excluir item referenciado mostra aviso/bloqueia sem corromper vínculos.
- Validações inline ativas; duplicidade avisa; testes verdes.
- Actions pinadas, Dependabot/audit ativos, cache busting funcionando;
  credenciais de CI com menor privilégio.

---

## 8. Fase 5 — Negócio aprovado (5.1 a 5.4)

### 8.1 5.1 — Painel “Saúde do Portal” / governança de conteúdo
- Reutilizar as regras do Admin “Hoje” (6.7) como base. Adicionar nesta fase,
  se ainda não estiver no “Hoje”:
  - rascunhos parados, conteúdo sem atualização > 6 meses, cadastro
    incompleto, links fora de https, duplicidades por nome (contagem/lista);
  - numa segunda etapa (se o dono pedir), campos `revisado_em` e
    `responsavel_id` nas coleções para “Revisado em / Responsável” e alerta de
    revisão vencida; não criar colunas agora sem necessidade.
- Exibir também um selo “Revisado em/Atualizado em” em fichas públicas/admin
  usando `updated_at` read-only (não inventar data de revisão).
- Aceite: admin vê pendências acionáveis com links; nenhuma rotina nova
  depende de dados inexistentes; testes das regras.

### 8.2 5.2 — Central de Prazos e Vencimentos
- **Objetivo:** controlar datas que vencem (licenciamento/seguro/manutenção
  de veículos, contratos/convênios, CAF/SIM, relatórios, cursos, outros) com
  responsável, alerta e recorrência, separada dos eventos de agenda.
- **Banco:** nova migration (continuação da numeração; ex. `0021_vencimentos.sql`)
  criando `public.vencimentos`:
  - `id bigint generated by default as identity primary key` (ou identity,
    seguir padrão das outras; sincronizar sequence se necessário como 0012);
  - `titulo text not null`;
  - `tipo text` (allowlist no app: `veiculo`, `contrato`, `caf`, `sim`,
    `relatorio`, `curso`, `outro`);
  - `data_vencimento date not null`;
  - `antecedencia_dias integer not null default 30 check (antecedencia_dias
    between 0 and 365)`;
  - `recorrencia_meses integer check (recorrencia_meses is null or
    recorrencia_meses > 0)`;
  - `responsavel_id bigint references public.funcionarios(id) on delete set
    null`;
  - `vinculo_tipo text` (`veiculo`/`funcionario`/`arquivo`/`processo`/null) e
    `vinculo_id bigint` (sem FK genérica; app resolve rótulo);
  - `concluido boolean not null default false`; `concluido_em timestamptz`;
  - `observacao text`;
  - `publish_status text not null default 'published' check
    (publish_status in ('published','draft'))` (para reutilizar o padrão do
    app/admin; dashboard/index só mostram `published`);
  - `updated_at timestamptz not null default now()` com trigger no padrão
    0014; trigger de auditoria no padrão 0016; RLS ligada; policies:
    SELECT/INSERT/UPDATE para `pode_editar()` (admin/servidor), DELETE para
    `is_admin()`; **sem acesso de `consulta`/anon** (é interno). Grants
    mínimos. Incluir no `replace_collection` allowlist? Opcional; se o
    export/import usar, incluir e testar (atenção: delete+insert exige
    admin? `replace_collection` usa policy DELETE que é is_admin; servidor
    não usa isso hoje; manter coerente).
- **`db.js`:** adicionar `vencimentos: 'vencimentos'` em `SUPABASE_TABLES`;
  `COLECOES_INTERNAS.add('vencimentos')` (não carregar para consulta/anon);
  normalização/payload padrão; `DB` continua genérico; atualizar testes de
  normalização/fallback (dados.js não precisa de vencimentos no fallback;
  `_ensureAppConfig`/normalize deve tolerar ausência).
- **Admin:** novo item de nav `data-section="vencimentos"` + seção; CRUD
  seguindo padrão `list-controller`/modal v2; colunas Título, Tipo, Vencimento,
  Responsável, Situação (Atrasado / Vence hoje / Em X dias / Concluído),
  Ações; busca por título/responsável; filtros rápidos por status; ordenação
  padrão por data crescente (não usar default nome); formulário com os campos
  acima (select de funcionário para responsável; select de vínculo opcional
  com busca/algo simples; checkbox concluído ou botão “Concluir” na lista);
  “Concluir” define `concluido=true`, `concluido_em=now`; se recorrente,
  oferecer criar o próximo registro com data + `recorrencia_meses` (pré-preencher
  modal/form; confirmação explícita; não duplicar automaticamente sem aviso).
  Validações: título obrigatório, data obrigatória, antecedência 0–365,
  recorrência >0, data coerente; duplicidade de título opcional.
- **Index (staff):** item de nav “Vencimentos” visível apenas admin/servidor
  (como relatórios); página `#/vencimentos` com lista ordenada dos não
  concluídos (atrasados primeiro), badge de situação, filtros simples
  (todos/próximos 30 dias/atrasados/concluídos), link direto para o item
  (`#/vencimentos/<id>` se adotar deep link) e botão “Adicionar ao calendário”
  (`.ics`); card “Próximos vencimentos” no dashboard (staff, próximo do card
  de férias ou bloco adequado) com top 5 vencendo em até 30 dias/atrasados;
  relatório imprimível/CSV “Vencimentos” em Relatórios (staff) se couber no
  padrão atual — opcional mas desejável.
- **Testes:** SQL de RLS (consulta/anon negados, servidor lê/escreve, admin
  exclui), unit de situação/ordenação/recorrência, e2e/CRUD sem escrever em
  produção (usar projeto de teste ou mocks; não rodar escrita em prod),
  `.ics` de vencimento.
- **Aceite:** admin cria/edita/conclui vencimento; dashboard/index mostra
  próximos/atrasados só para staff; consulta não vê; `.ics` funciona; dados
  persistem no Supabase.

### 8.3 5.3 — “Quem faz o quê” + trilha de integração
- **Objetivo:** página interna que mostra por funcionário suas
  responsabilidades/referências, substituto, onde solicitar acesso aos sistemas
  (nunca senha) e roteiro de integração; evita bus factor.
- **Banco (staff-only):** duas peças simples:
  1. `public.funcionarios` ganhar colunas internas (não entram em
     `CAMPOS_PUBLICOS`/views nem no export público!):
     `onboarding text` (roteiro/checklist em linhas, editável no admin; v1 não
     persiste “check” por item, apenas imprime/marca na tela) e
     `substituto_id bigint references public.funcionarios(id) on delete set
     null` (opcional). Conferir `create table`/migration e `_normalize` para
     não perder os campos ao salvar; nunca incluir no snapshot público/fallback.
     Alternativa aceitável se o dono preferir: colocar `substituto_id` na
     tabela nova de atribuições; neste plano fica em `funcionarios` para ser
     único por pessoa.
  2. Nova tabela `public.equipe_atribuicoes` (staff-only, sem
     `publish_status`? para simplificar o admin genérico, usar as mesmas
     colunas padrão do admin ou CRUD próprio simples; decisão: criar com
     `publish_status`? **Não** é conteúdo público; melhor coleção própria
     staff-only fora de `SUPABASE_TABLES`? Porém o admin CRUD genérico espera
     DB.get/save. Para reduzir risco, modelar como tabela staff-only com
     `id`, `funcionario_id bigint not null references funcionarios(id) on
     delete cascade`, `item_tipo text` (`servico`/`processo`/`sistema`/
     `outro`), `item_id bigint`, `descricao text`, `substituto_id bigint
     references funcionarios(id) on delete set null`, `onde_solicitar_acesso
     text`, `updated_at`, e RLS `pode_editar()` para SELECT/INSERT/UPDATE,
     `is_admin()` para DELETE; adicionar em `SUPABASE_TABLES`? Se o admin for
     usar o motor genérico, incluir mapeamento e tratar como interno; como
     não precisa aparecer no index público, apenas carregar no admin/equipe
     via papel staff. Documentar claramente no `db.js` que a coleção é
     interna (sem coluna `publish_status` pode exigir ajuste no normalize;
     se o motor exigir, adicionar `publish_status default 'published'` e
     ignorar no index/consulta). **Decisão prática:** incluir
     `publish_status text not null default 'published'` para reutilizar o
     motor sem alterar contrato, mantendo RLS sem consulta/anon; filtrar por
     `published` na página interna.)
  - Triggers `updated_at`/auditoria no padrão; grants/RLS; sem acesso de
    `consulta`/anon. Se `funcionarios` ganhar colunas, verificar que a view
    `funcionarios_publico` e `CAMPOS_PUBLICOS` continuam sem elas e que
    `_toSupabasePayload`/export não as vazam para não-staff.
- **Admin:** campos novos no formulário de funcionário (Substituto select,
  Onboarding textarea “uma etapa por linha”); seção/nav “Atribuições” ou
  gerenciamento dentro do modal do funcionário (v1 mais simples: tabela
  `equipe_atribuicoes` editável via seção admin com lista por funcionário,
  CRUD; se preferir, modal do funcionário com lista dinâmica — escolher o que
  seguir o padrão existente com menos código). Botão no modal do funcionário
  “Ver responsabilidades” pode abrir; preservar contratos.
- **Index (staff):** novo item de nav/página “Equipe e Responsabilidades”
  visível só admin/servidor (como relatórios); cartões por funcionário com:
  foto/nome, cargo, contato institucional (telefone/e-mail se houver, com
  respeito ao toggle PII? contatos institucionais podem ser exibidos; PII
  pessoal mascarada conforme 6.3), responsabilidades/atribuições (com links
  para serviço/processo/sistema quando `item_tipo`/`item_id` existirem e o
  item estiver publicado; staff pode ver mesmo rascunho? preferir publicado
  ou abrir seção correspondente), substituto (nome), “Onde solicitar acesso”
  (texto), e botão “Imprimir trilha de integração” que imprime o
  onboarding/checklist em linhas com caixas para marcar (v1 em papel/tela,
  sem persistir check). Busca por nome/cargo/responsabilidade.
  - Deep link opcional `#/equipe/<id>`.
- **Testes:** RLS (consulta/anon não leem atribuições/novas colunas; view
  pública sem novas colunas), unit para agrupamento/render, admin salvar
  campos sem vazar. Aceite: página lista responsabilidades e imprime trilha;
  admin gerencia; nenhum dado sensível vaza para consulta/export público.

### 8.4 5.4 — Fichas/checklists de atendimento por serviço
- **Sem migration obrigatória** (usa `servicos`, `processos`, `manuais`,
  `arquivos` existentes; se posteriormente quiser FAQ, adicionar campo
  opcional).
- No detalhe do serviço (`openServico`/`servico-detail-content`, index),
  adicionar seção “Ficha de atendimento” com:
  - dados do serviço (nome, categoria, público, descrição, prazo,
    como_solicitar, obs);
  - lista de documentos necessários derivada de `servico.documentos` (nomes e
    links de arquivo se houver `arquivo_id`);
  - links para processos/manuais relacionados já existentes no modelo do
    serviço (conferir campos reais `processos_ids`/`manuais_ids` no formServico;
    usar os vínculos que já existem);
  - checklist interno com caixas interativas na tela (estado local do modal,
    não persistido) para o servidor marcar durante o atendimento;
  - botão **“Copiar texto para WhatsApp”**: monta texto limpo (título, o que é,
    público, documentos em lista, como solicitar, prazo, onde/contato
    institucional se disponível; sem PII de cidadão, sem markdown quebrado) e
    copia via `navigator.clipboard` com fallback; feedback “Texto copiado”;
  - botão **“Imprimir ficha”**: gera/imprime layout limpo (reaproveitar
    mecanismo de impressão dos relatórios ou criar container de impressão com
    CSS `@media print` na camada adequada `css/07-pages.css`/`09`; não
    imprimir sidebar/app), com checkboxes e data de emissão; respeitar acesso
    (consulta vê só o que já é público no serviço; botões de atendimento
    interno/checklist podem ser staff-only; decidir: “Copiar WhatsApp”/imprimir
    ficha úteis para todos, checklist interno visível só staff ou sem
    diferença de dado).
- Testes unitários para o texto da ficha/escape e e2e para botões; aceite:
  ficha reflete dados do serviço e vínculos, imprime limpo, copia texto.
- Nota: gerador de ofícios (5.8) e portal do cidadão (5.9) ficam no backlog;
  não implementar agora.

---

## 9. Backlog registrado (não implementar nesta rodada)

| Item | Status/decisão | Observação para o futuro |
|---|---|---|
| 5.5 Mural com “ciente”/notificações | Backlog; parece complexo, precisaria PWA/push ou e-mail | Confirmar leitura por funcionário, seleção de destinatários; sem PWA agora. |
| 5.6 Diário/Reserva de Frota | Aguardando o dono trazer as planilhas de abastecimento | Depois definir modelo (abastecimento/uso/manutenção), importação CSV e alertas; provavelmente ferramenta própria, não só planilha. |
| 5.7 Central de Solicitações/protocolo | Backlog | Interno primeiro; cidadão depois; cuidado com LGPD. |
| 5.8 Gerador de ofícios/requerimentos | Backlog | Validar com quem redige; começar por PDF/impressão. |
| 5.9 Portal do Cidadão separado | Backlog; ideia aprovada para avaliar com calma | Área pública enxuta e curada, separada da intranet fechada; revisão LGPD antes. |
| 5.10 Caderno de campo offline | Backlog | Snapshot HTML/PDF com data/hora; sem PWA. |
| 5.11 Visitas técnicas MAPEA Campo | Backlog | LGPD by design (dados de produtor), acesso restrito. |
| Conteúdo/fallback | Ação do dono | Higienizar dados em produção; revisar ficha do município/duplicidades; depois regenerar `dados.js` com `scripts/gerar-dados-fallback.mjs`. |
| Instagram | Ação do dono (acesso ao celular/token) | Widget já degrada; sem ação técnica agora. |
| Endpoint `.ics` público direto | Backlog opcional | Só se o dono quiser link de um clique; exige decisão sobre exposição/token. |
| PWA/service worker/manifest | Descartado | Não criar. |
| Mobile admin | Fora de prioridade | Ajustes pontuais (`100dvh`, scroll) só de carona. |

---

## 10. Mapa de arquivos e contratos

| Arquivo | Fases | O que muda | Preservar |
|---|---|---|---|
| `docs/` (privado após Fase 0) | 0+ | move para repo privado; este plano e handoff | conteúdo/histórico |
| `supabase/README.md`, `tests/00a_seed_auth.sql` | 0 | move privado | — |
| `.github/workflows/pages.yml` | 0, 4 | novo deploy allowlist; depois SHA pin | `ci.yml` intacto |
| `README.md`, `AGENTS.md` | 0 | referências ao repo privado | regras de trabalho |
| `supabase/migrations/0017+` | 1, 2, 5 | papel consulta, views, MFA, fechar anon/grants, Storage, `app_seguranca`, auditoria config, retenção, vencimentos/equipe | migrations antigas não editar |
| `supabase/tests/*.sql` | 1, 2, 5 | testes de personas/policies/novas tabelas; atualizar antigos | transações revertidas |
| `supabase/functions/admin-users/index.ts` | 1 | nova Edge Function (service role server-side) | padrão da função instagram |
| `scripts/check-draft-leak.mjs` | 1 | continua aceitando 401/403; ajustar mensagem se preciso | leitura anon key |
| `index.html` | 1, 2, 3, 5 | gate de login, saudação id, selo, palette, toggle PII, botões ficha, nav vencimentos/equipe (staff) | IDs/rotas/hooks existentes |
| `admin.html` | 1, 3, 5 | MFA/reset/forgot, nav usuários/vencimentos/atribuições, seções | boot/login/admin-app/IDs |
| `script.js` | 1, 2, 3, 5 | login/consulta, saudação, PII, busca global, CSV, ICS, deep links, offline badge, páginas staff | `isPublished`, DB.*, chaves persistidas |
| `admin.js` | 1, 3, 4, 5 | MFA/login, usuários, segurança, export seguro, “Hoje”, validações, exclusão com vínculo, CRUDs novos | boot/admin IDs, list-controller, modais |
| `db.js` | 1, 2, 3, 5 | métodos auth/MFA/reset/usuários, papel/views, timeout/cache/meta, fila conflito, export seguro, mapeamentos | contratos `DB.*` aditivos, chaves, fallback local |
| `js/core/utils.js` (e novos `js/core/*.js` se necessário) | 1, 3 | helpers puros: máscara PII, CSV, ICS, auth comum; carregar nos HTMLs/testes | CSP self, sem build |
| `css/03-header-search.css`, `css/08-responsive.css`, `css/05-detail.css`, `css/07-pages.css`, `css/09-forms-preview.css`, `admin.css` | 1, 3, 5 | estilos novos localizados (gate, palette, selo, toggle, admin Hoje, fichas) | ordem das 9 camadas; não mover @media; tokens |
| `dados.js` | 0/2 | não editar à mão; regenerar após limpeza pelo gerador | sem PII; fallback |
| `package.json` | 4 | se precisar versão/cache busting/scripts | sem bundler |

Regras de UI/segurança para qualquer arquivo: usar `escapeHtml`/`escapeAttr`,
não introduzir handler inline (`onclick` etc.), usar `data-acao`/delegação,
não expor dados antes de auth, nunca confiar em esconder botão como segurança
(RLS é a garantia), não colocar PII em `console.log`, URL ou `dados.js`.

---

## 11. Verificação e provas (por fase)

- Sempre: `npm run check` (exit 0; baseline de warnings não piorar sem
  justificar), `npm run test:e2e` (com credenciais quando aplicável), checagem
  manual no navegador via `npm run serve`; guarda de `innerHTML` abaixo do
  baseline.
- Banco: rodar testes SQL no projeto de teste; em produção, probes somente
  leitura (anon key deve retornar 401/403 em todo conteúdo; nunca testar
  escrita em prod). Usar `scripts/check-draft-leak.mjs` e, se útil, script
  novo de probe autenticado em projeto de teste.
- `supabase-teste`: aplicar migrations na ordem e validar roldback/verificação;
  produção só pelo dono no SQL Editor, registrando a versão em
  `schema_migrations`.
- Prova manual mínima de cada fase no navegador (desktop e mobile quando
  aplicável): login deslogado, cada papel, MFA, logout/inatividade, offline
  (DevTools Offline/bloqueio de rede), importação/upload, exclusão bloqueada,
  busca/atalhos, export/CSV/ICS/impressão, páginas novas.
- Documentar no handoff privado: arquivos tocados, commits, provas
  (comandos/saídas/URLs), pendências do dono e próximo passo. Não afirmar
  concluído sem rodar e ver a saída.

---

## 12. Ações do dono (dependências externas)

1. Criar repositório privado vazio `sisagri-operacao` e autorizar push/migração
   da Fase 0; trocar GitHub Pages para Source = GitHub Actions quando o
   workflow estiver pronto.
2. No Supabase Dashboard: configurar Redirect URLs/Site URL de recuperação de
   senha (`https://josemelao.github.io/sisagri/admin.html` e localhost);
   configurar SMTP próprio se quiser e-mail automático de recuperação (sem
   SMTP, usar link gerado pelo admin); ativar MFA na conta do Supabase
   (dashboard) e enxergar o Inactivity timeout (teto 360 min); manter signup
   desabilitado.
3. Autorizar/aplicar migrations em produção (SQL Editor; registrar versão),
   publicar a Edge Function `admin-users` (e secrets/CORS) e, na Fase 2,
   habilitar `pg_cron` se concordar com a limpeza mensal automática do
   `audit_log` (ou confirmar rotina manual).
4. Decidir sobre purgar histórico antigo do repo público (default: não).
5. Fornecer/registrar as planilhas de frota quando chegar o 5.6; resolver
   acesso ao celular/token do Instagram; fazer a higienização dos dados em
   produção antes de regenerar `dados.js`.
6. Prover credenciais/contas de teste no projeto de teste ou secrets do CI
   para `consulta`/`servidor`/`admin` conforme os testes exigirem (nunca
   commitar senhas).

---

## 13. Riscos e cuidados permanentes

- **Lockout do admin:** MFA obrigatório + única conta admin; documentar
  recuperação pelo Supabase dashboard; não permitir auto-rebaixamento na tela;
  backup do fator TOTP em segundo dispositivo é recomendado.
- **Ordem de deploy:** 0017 aditiva antes do código; 0018 destrutiva só depois
  do código novo validado; sempre manter rollback SQL documentado.
- **Rascunho nunca vaza:** `isPublished` fail-closed, views públicas só
  publicados, Storage só publicado para consulta, deep links/busca/palette
  nunca abrem rascunho para não-staff; prévia de rascunho atual continua
  restrita a staff e não vai para rede/localStorage.
- **PII:** não gravar em `dados.js`, logs, CSV/print quando mascarado, cache de
  não autenticado; logout limpa cache/DOM; edição admin continua real; toggle
  é conveniência, não substitui RLS.
- **Offline:** sem login não mostra dados; timeout evita boot congelado;
  respostas atrasadas não sobrescrevem boot novo; fila não perde conflito
  silenciosamente; não prometer anexos offline.
- **Repositório:** depois do split, atualizar links em README/AGENTS; não
  commitar segredos/planos privados no público; lembrar do histórico antigo.
- **Custo/escopo:** manter vanilla, sem bundler/PWA; não refatorar monólitos de
  passagem; cada fase é patch local testado e documentado.

---

## 14. Ordem sugerida de sessões

1. **Fase 0** — repo privado + mudança de docs + workflow Pages + Settings.
2. **Fase 1a** — migrations aditivas (0017/0019 + auditoria) no projeto de
   teste; código de login gate/roles/MFA/reset/inatividade/usuários; deploy
   validado; depois 0018 em produção.
3. **Fase 2** — export seguro, timeout/selo/offline/cache/fila, retenção LGPD
   e docs de backup.
4. **Fase 3** — busca global, links profundos, PII toggle, saudação, CSV,
   `.ics`, Admin “Hoje”.
5. **Fase 4** — uploads/vínculos/validações + higiene de CI/suprimentos.
6. **Fase 5** — 5.1 (consolidação), 5.2 Vencimentos, 5.3 Equipe/Atribuições,
   5.4 Fichas de serviço.
