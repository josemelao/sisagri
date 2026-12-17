/**
 * Edge Function `admin-users` — gestao de contas e papeis do SisAgri.
 *
 * Segredo: a FUNCAO usa SUPABASE_SERVICE_ROLE_KEY (injetada pelo Supabase nas
 * Edge Functions). O navegador NUNCA ve essa chave; ele chama esta funcao com
 * a sessao do admin. A funcao valida o JWT e chama `is_admin()` (que exige
 * admin + MFA aal2) antes de qualquer operacao.
 *
 * Acoes POST:
 *   { acao: "listar" }
 *   { acao: "criar", email, papel }
 *   { acao: "alterar-papel", userId, papel }
 *   { acao: "remover-acesso", userId }
 *   { acao: "gerar-link", email }
 *   { acao: "revogar-sessoes", userId }
 *
 * Deploy:
 *   supabase functions deploy admin-users
 *   (nao e necessario expor service_role em Secrets do frontend)
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SITE_URL = (Deno.env.get("ADMIN_USERS_SITE_URL") ?? "https://josemelao.github.io/sisagri").replace(/\/+$/, "");

const PAPEIS = new Set(["admin", "servidor", "consulta"]);

const ORIGENS = (Deno.env.get("ADMIN_USERS_ALLOWED_ORIGINS")
  ?? "https://josemelao.github.io,http://localhost:5173")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

function cors(origem: string | null): Record<string, string> {
  const permitida = origem && ORIGENS.includes(origem) ? origem : null;
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (permitida) headers["Access-Control-Allow-Origin"] = permitida;
  return headers;
}

function json(corpo: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { ...headers, "content-type": "application/json; charset=utf-8" },
  });
}

function ehPapelValido(papel: unknown): papel is "admin" | "servidor" | "consulta" {
  return typeof papel === "string" && PAPEIS.has(papel);
}

async function usuarioPorEmail(admin: ReturnType<typeof createClient>, email: string) {
  let page = 1;
  while (page <= 10) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const achado = data?.users?.find((u) => (u.email ?? "").toLowerCase() === email.toLowerCase());
    if (achado) return achado;
    if ((data?.users?.length ?? 0) < 200) break;
    page++;
  }
  return null;
}

Deno.serve(async (req) => {
  const headers = cors(req.headers.get("origin"));
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return json({ ok: false, erro: "Metodo nao permitido." }, 405, headers);
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
    return json({ ok: false, erro: "Funcao sem configuracao do Supabase." }, 500, headers);
  }

  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) {
    return json({ ok: false, erro: "Sessao ausente." }, 401, headers);
  }

  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData?.user) {
    return json({ ok: false, erro: "Sessao invalida." }, 401, headers);
  }

  // is_admin() ja exige admin + aal2 quando ha fator MFA verificado.
  const { data: ehAdmin, error: adminError } = await userClient.rpc("is_admin");
  if (adminError || ehAdmin !== true) {
    return json({ ok: false, erro: "Acesso restrito ao admin." }, 403, headers);
  }

  let corpo: Record<string, unknown> = {};
  try {
    corpo = await req.json();
  } catch {
    return json({ ok: false, erro: "JSON invalido." }, 400, headers);
  }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const acao = String(corpo.acao || "");
    const origemSite = SITE_URL;
    const redirectParaPapel = (papel: string | null | undefined) =>
      `${origemSite}/${papel === "consulta" ? "index.html" : "admin.html"}`;

    if (acao === "listar") {
      const { data: lista, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
      if (error) throw error;
      const { data: papeis, error: erroPapeis } = await admin
        .from("app_admins")
        .select("user_id, role");
      if (erroPapeis) throw erroPapeis;
      const mapa = new Map((papeis ?? []).map((p) => [p.user_id, p.role]));
      const usuarios = (lista?.users ?? []).map((u) => ({
        user_id: u.id,
        email: u.email,
        created_at: u.created_at,
        last_sign_in_at: u.last_sign_in_at ?? null,
        papel: mapa.get(u.id) ?? null,
      })).sort((a, b) => String(a.email ?? "").localeCompare(String(b.email ?? "")));
      return json({ ok: true, usuarios }, 200, headers);
    }

    if (acao === "criar") {
      const email = String(corpo.email || "").trim().toLowerCase();
      const papel = String(corpo.papel || "");
      if (!email || !email.includes("@") || !ehPapelValido(papel)) {
        return json({ ok: false, erro: "Informe e-mail e papel validos." }, 400, headers);
      }
      const senhaTemporaria = crypto.randomUUID() + crypto.randomUUID();
      const { data: criado, error } = await admin.auth.admin.createUser({
        email,
        password: senhaTemporaria,
        email_confirm: true,
        user_metadata: { must_change_password: true },
      });
      if (error) throw error;
      const { error: erroPapel } = await admin
        .from("app_admins")
        .upsert({ user_id: criado.user.id, role: papel }, { onConflict: "user_id" });
      if (erroPapel) throw erroPapel;

      let link = "";
      try {
        const { data: recuperacao, error: erroLink } = await admin.auth.admin.generateLink({
          type: "recovery",
          email,
          options: { redirectTo: redirectParaPapel(papel) },
        });
        if (!erroLink) link = recuperacao?.properties?.action_link ?? "";
      } catch {
        // O usuario existe; o admin ainda pode usar "gerar-link" depois.
      }
      return json({ ok: true, usuario: { user_id: criado.user.id, email, papel }, link }, 200, headers);
    }

    if (acao === "alterar-papel") {
      const userId = String(corpo.userId || "");
      const papel = corpo.papel === null ? null : String(corpo.papel || "");
      if (!userId || (papel !== null && !ehPapelValido(papel))) {
        return json({ ok: false, erro: "Usuario ou papel invalido." }, 400, headers);
      }
      if (userId === userData.user.id && papel !== "admin") {
        return json({ ok: false, erro: "Nao e permitido rebaixar a propria conta." }, 400, headers);
      }
      if (papel !== "admin") {
        const { data: admins } = await admin.from("app_admins").select("user_id").eq("role", "admin");
        if ((admins ?? []).length <= 1) {
          return json({ ok: false, erro: "Mantenha pelo menos um admin ativo." }, 400, headers);
        }
      }
      if (papel === null) {
        const { error } = await admin.from("app_admins").delete().eq("user_id", userId);
        if (error) throw error;
      } else {
        const { error } = await admin
          .from("app_admins")
          .upsert({ user_id: userId, role: papel }, { onConflict: "user_id" });
        if (error) throw error;
      }
      return json({ ok: true }, 200, headers);
    }

    if (acao === "remover-acesso") {
      const userId = String(corpo.userId || "");
      if (!userId) return json({ ok: false, erro: "Usuario invalido." }, 400, headers);
      if (userId === userData.user.id) {
        return json({ ok: false, erro: "Nao e permitido remover a propria conta." }, 400, headers);
      }
      const { error } = await admin.from("app_admins").delete().eq("user_id", userId);
      if (error) throw error;
      // Remover o papel ja bloqueia a RLS imediatamente (meu_papel/pode_*).
      // Nao ha API admin de signOut por user_id; a sessao perde o acesso.
      return json({ ok: true }, 200, headers);
    }

    if (acao === "gerar-link") {
      const email = String(corpo.email || "").trim().toLowerCase();
      if (!email) return json({ ok: false, erro: "Informe o e-mail." }, 400, headers);
      const usuario = await usuarioPorEmail(admin, email);
      let papelUsuario: string | null = null;
      if (usuario) {
        const { data: vinculo } = await admin
          .from("app_admins")
          .select("role")
          .eq("user_id", usuario.id)
          .maybeSingle();
        papelUsuario = vinculo?.role ?? null;
      }
      const { data, error } = await admin.auth.admin.generateLink({
        type: "recovery",
        email,
        options: { redirectTo: redirectParaPapel(papelUsuario) },
      });
      if (error) throw error;
      return json({ ok: true, link: data?.properties?.action_link ?? "" }, 200, headers);
    }

    if (acao === "revogar-sessoes") {
      // O Supabase Admin API exige o JWT da sessao, nao o user_id. Remover o
      // papel e a forma suportada de cortar o acesso imediatamente.
      return json({ ok: false, erro: "Remova o acesso do usuario; a sessao perde a permissao na hora." }, 400, headers);
    }

    return json({ ok: false, erro: "Acao desconhecida." }, 400, headers);
  } catch (e) {
    console.error("[admin-users] falha:", e instanceof Error ? e.message : String(e));
    return json({ ok: false, erro: "Falha ao executar a operacao." }, 500, headers);
  }
});
