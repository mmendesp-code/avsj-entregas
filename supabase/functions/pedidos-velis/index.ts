// Lê os pedidos recentes do Velis. SOMENTE CONSULTA (GET) no Velis; grava só em pedidos_velis e velis_clientes, no banco do app.
// Manual (gestor, aba Cargas (teste)): lê tudo desde a data pedida.
// Automática ({auto:true}: montar carga, pesagem, TV, faturamento): no máximo 1 vez a cada 4 min, últimos 7 dias, e só busca itens de pedido
// aberto novo ou alterado, de pedido faturado enviado há até 48 h que ainda não foi lido, e de cliente sem endereço guardado (vai no romaneio).
// A primeira leitura de um pedido recente fica em itens_originais, porque o Velis regrava a quantidade depois do faturamento.
import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const BASE = "https://avicola.ajili.com.br";
const semAcento = (s: string) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();
const horaLocal = (ms: number) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 16).replace("T", " "); // horário de Brasília, como o sendTime
const obsPedido = (o: any) => [o.notes, o.notesErp].map((x: any) => String(x || "").replace(/\s+/g, " ").trim()).filter(Boolean).join(" / ");
// Depois de faturar, o Velis às vezes devolve a lista de itens repetida (cópias exatas, em qualquer ordem): tira as cópias
// só quando TODO par produto+quantidade aparece exatamente duas vezes.
const semCopias = (l: any[]) => {
  if (l.length < 2 || l.length % 2) return l;
  const k = (i: any) => i.productId + "|" + i.quantity, c = new Map<string, number>();
  for (const i of l) c.set(k(i), (c.get(k(i)) || 0) + 1);
  if (![...c.values()].every(n => n === 2)) return l;
  const visto = new Set<string>();
  return l.filter(i => { const x = k(i); if (visto.has(x)) return false; visto.add(x); return true; });
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return resp({ erro: "método" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u, error: eu } = await admin.auth.getUser(token);
  if (eu || !u?.user) return resp({ erro: "Sessão inválida" }, 401);
  const { data: quem } = await admin.from("pessoas").select("papel,ativo").eq("auth_user_id", u.user.id).maybeSingle();
  const body = await req.json().catch(() => ({}));
  const auto = body?.auto === true;
  const podem = auto ? ["gestor", "logistica", "operador", "tv"] : ["gestor", "logistica"];
  if (!quem || !quem.ativo || !podem.includes(quem.papel)) return resp({ erro: "Sem permissão" }, 403);
  const chave = Deno.env.get("VELIS_API_KEY");
  if (!chave) return resp({ erro: "Falta o segredo VELIS_API_KEY" }, 500);
  const agora = () => new Date().toISOString();
  if (auto) { // só um aparelho por vez dispara a leitura
    const { data: vez, error } = await admin.from("sincronizacoes").update({ ultima_tentativa: agora() }).eq("nome", "pedidos_velis_auto")
      .or(`ultima_tentativa.is.null,ultima_tentativa.lt.${new Date(Date.now() - 4 * 60e3).toISOString()}`).select("nome");
    if (error) return resp({ erro: error.message }, 500);
    if (!vez?.length) return resp({ ok: true, recente: true });
  }
  const desde: string = auto ? horaLocal(Date.now() - 7 * 864e5)
    : /^\d{4}-\d{2}-\d{2}/.test(body?.desde || "") ? String(body.desde).slice(0, 16).replace("T", " ") : horaLocal(Date.now() - 4 * 864e5).slice(0, 10);
  const limiteFoto = horaLocal(Date.now() - 36 * 3600e3); // pedido mais velho que isso pode já ter sido faturado: não vale como foto original
  const registrar = (ok: boolean, resultado: string) => admin.from("sincronizacoes").upsert({ nome: "pedidos_velis", ultima_tentativa: agora(), ...(ok ? { ultima_ok: agora() } : {}), resultado });
  const get = async (caminho: string) => {
    const r = await fetch(BASE + caminho + (caminho.includes("?") ? "&" : "?") + "api_key=" + encodeURIComponent(chave), { method: "GET", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error("Velis HTTP " + r.status + " em " + caminho.split("?")[0]);
    return await r.json();
  };
  const { data: s } = await admin.from("sincronizacoes").select("resultado").eq("nome", "pedidos_velis").maybeSingle();
  let cursor = Number((s?.resultado || "").match(/cursor (\d+)/)?.[1] || 101300);
  try {
    // 1) Pedidos: anda pelas páginas a partir do último índice conhecido
    let ini = Math.max(0, cursor - 300), pagina = await get(`/api/pedidos/from-${ini}`), completo = false;
    for (let volta = 0; volta < 8 && pagina.length && pagina[0].sendTime > desde && ini > 0; volta++) { ini = Math.max(0, ini - 500); pagina = await get(`/api/pedidos/from-${ini}`); }
    const alcancou = pagina.length > 0 && pagina[0].sendTime <= desde;
    const pedidos: any[] = [];
    let i = ini;
    for (let n = 0; n < 40; n++) {
      const p = n === 0 ? pagina : await get(`/api/pedidos/from-${i}`);
      if (!Array.isArray(p) || !p.length) { completo = Array.isArray(p); break; }
      pedidos.push(...p); i += p.length;
      if (p.length < 100) { completo = true; break; }
    }
    cursor = i;
    const janela = pedidos.filter(o => (o.sendTime || "") >= desde);
    // 2) O que já está guardado, e quais pedidos precisam ter os itens lidos
    const guardado = new Map<number, any>();
    for (let k = 0; k < janela.length; k += 300) {
      const { data, error } = await admin.from("pedidos_velis").select("id,id_erp,valor,status_aprovacao,obs,sumiu_em,cliente_velis_id,forma_pgto").in("id", janela.slice(k, k + 300).map(o => o.id));
      if (error) throw new Error(error.message);
      for (const g of data || []) guardado.set(g.id, g);
    }
    // Forma de pagamento (PIX): vem só o código no pedido. Pedido aberto guardado antes de existir este campo é relido uma vez, para trazer também o preço dos itens
    const formas = new Map<number, string>();
    for (const x of await get("/api/paymentForms")) formas.set(x.id, String(x.name || "").trim());
    const forma = (o: any) => formas.get(o.paymentFormsId) || "";
    const mudou = (o: any) => { const g = guardado.get(o.id); return !g || g.sumiu_em || (g.id_erp || null) !== (o.idErp || null) || g.obs == null || g.cliente_velis_id == null || g.obs !== obsPedido(o) || (o.approvalStatus === 102 && g.forma_pgto !== forma(o)) || g.status_aprovacao !== o.approvalStatus || Math.abs(Number(g.valor || 0) - Number(o.value || 0)) > 0.011; };
    const semEndereco = new Set<number>(), recente = horaLocal(Date.now() - 48 * 3600e3);
    if (auto) {
      const ids = [...new Set(janela.filter(o => o.approvalStatus === 102).map(o => o.customerId))];
      for (let k = 0; k < ids.length; k += 300) {
        const { data, error } = await admin.from("velis_clientes").select("id").is("endereco", null).in("id", ids.slice(k, k + 300));
        if (error) throw new Error(error.message);
        for (const c of data || []) semEndereco.add(c.id);
      }
    }
    const entra = (o: any) => o.approvalStatus === 102 || guardado.has(o.id) || (o.approvalStatus === 103 && (o.sendTime || "") >= recente);
    const ler = auto ? janela.filter(o => entra(o) && (mudou(o) || (o.approvalStatus === 102 && semEndereco.has(o.customerId)))) : janela;
    const P = new Map<number, any>();
    const C = new Map<number, any>();
    if (ler.length) {
      for (const p of await get("/api/products")) P.set(p.id, p);
      const ids = [...new Set(ler.map(o => o.customerId))];
      for (let k = 0; k < ids.length; k += 300) {
        const { data } = await admin.from("velis_clientes").select("id,cnpj,nome,cidade,uf,bairro").in("id", ids.slice(k, k + 300));
        for (const c of data || []) C.set(c.id, c);
      }
    }
    // 3) Itens de cada pedido (8 por vez); o cliente vem junto no detalhe
    const itensDe = new Map<number, any[]>(), cliNovos = new Map<number, any>();
    for (let k = 0; k < ler.length; k += 8) {
      await Promise.all(ler.slice(k, k + 8).map(async o => {
        const d = await get(`/api/pedidos/${o.id}`);
        itensDe.set(o.id, semCopias(d.items || []).map((it: any) => { const p = P.get(it.productId) || {}; return { codigo: p.code ? String(p.code).trim() : String(it.productId), descricao: p.name || null, unidade: (p.presentation || "").toUpperCase().trim() || null, qtd: it.quantity, preco: it.unitValue ?? null, qtd_faturada: it.billedQuantity, pesavel: !!p.weighable, obs: String(it.notes || "").replace(/\s+/g, " ").trim() || null, obs_produto: String(p.salesNote || "").replace(/\s+/g, " ").trim() || null }; }));
        const c = d.order?.customer;
        if (c?.id) {
          const a = c.shippingAddress || c.billingAddress || {};
          const l = { id: c.id, cnpj: (c.federalId || "").replace(/\D/g, "") || null, nome: c.corporateName || c.name || null, cidade: semAcento(a.city || "") || null, uf: (a.state || "").toUpperCase() || null, bairro: a.district || null,
            endereco: [a.street, a.number].map((x: any) => String(x || "").trim()).filter(Boolean).join(", "), cep: String(a.zip || "").replace(/\D/g, ""), atualizado_em: agora() }; // vazio = já lido, sem rua no Velis
          cliNovos.set(c.id, l); C.set(c.id, l);
        }
      }));
    }
    if (cliNovos.size) { const { error } = await admin.from("velis_clientes").upsert([...cliNovos.values()]); if (error) throw new Error(error.message); }
    // 4) Grava: pedido novo e recente guarda também a primeira leitura (itens_originais); pedido já guardado nunca perde a foto
    const linha = (o: any) => { const c: any = C.get(o.customerId) || {}; return { id: o.id, id_erp: o.idErp || null, enviado_em: o.sendTime, cliente_velis_id: o.customerId, cnpj: c.cnpj || null, cliente_nome: c.nome || null, cidade: c.cidade || null, uf: c.uf || null, bairro: c.bairro || null, vendedor_velis_id: o.salesmanId, valor: o.value, status_aprovacao: o.approvalStatus, status_entrega: o.shippingStatus, itens: itensDe.get(o.id) || [], obs: obsPedido(o), forma_pgto: forma(o), sumiu_em: null, atualizado_em: agora() }; };
    const novos = ler.filter(o => !guardado.has(o.id)).map(o => ({ ...linha(o), itens_originais: (o.sendTime || "") >= limiteFoto && o.approvalStatus !== 103 ? (itensDe.get(o.id) || []) : null }));
    const velhos = ler.filter(o => guardado.has(o.id)).map(linha);
    if (novos.length) { const { error } = await admin.from("pedidos_velis").upsert(novos); if (error) throw new Error(error.message); }
    if (velhos.length) { const { error } = await admin.from("pedidos_velis").upsert(velhos); if (error) throw new Error(error.message); }
    // 5) Pedido aberto que não veio mais na lista completa: cancelado ou apagado no Velis
    let sumiram = 0;
    if (auto && completo && alcancou && janela.length) {
      const vieram = new Set(pedidos.map(o => o.id));
      const { data: ab } = await admin.from("pedidos_velis").select("id").eq("status_aprovacao", 102).is("sumiu_em", null).gte("enviado_em", desde);
      const fora = (ab || []).map(x => x.id).filter(id => !vieram.has(id));
      if (fora.length && fora.length <= 30) { await admin.from("pedidos_velis").update({ sumiu_em: agora() }).in("id", fora); sumiram = fora.length; }
    }
    const fotos = novos.filter(n => n.itens_originais).length;
    const resumo = `cursor ${cursor} · ${janela.length} pedidos desde ${desde} (${novos.length} novos, ${fotos} com foto antes de faturar)`;
    await registrar(true, resumo);
    if (auto) await admin.from("sincronizacoes").update({ ultima_ok: agora(), resultado: `${ler.length} pedidos lidos ou relidos, ${sumiram} saíram do Velis` }).eq("nome", "pedidos_velis_auto");
    return resp({ ok: true, resumo, pedidos: janela.length, novos: novos.length, lidos: ler.length + sumiram });
  } catch (e) {
    const m = "Velis não respondeu: " + String((e as Error).message).slice(0, 150);
    if (auto) await admin.from("sincronizacoes").update({ resultado: m }).eq("nome", "pedidos_velis_auto");
    else await registrar(false, `cursor ${cursor} · ` + m);
    return resp({ erro: m }, 502);
  }
});
