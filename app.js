// App de entregas da Avícola São José (piloto).
// Motorista marca as entregas; vendedor e gestores recebem o aviso de não entrega.
// Os dados ficam no Supabase, protegidos pelas regras de acesso do banco.
{
const sb = supabase.createClient(CONFIG.url, CONFIG.chave, { auth: { persistSession: true, autoRefreshToken: true } });
const RAIZ = new URL(".", document.currentScript?.src || location.href).href; // o treino usa este mesmo arquivo, de outra pasta
const $ = s => document.querySelector(s);
const tela = $("#tela");
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const brl = v => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// Entrega que nasceu do pedido só tem número de nota depois de faturada
const temNota = e => !!(e.nota_k2 || e.faturado_em); // faturado no Velis já vale: o número só chega com o XML
const docEnt = e => e?.nota_k2 ? "NF " + e.nota_k2 : e?.velis_pedido_id || e?.pedido_k2 ? "pedido " + (e.pedido_k2 || "V" + e.velis_pedido_id) : "sem nota";
const docCurto = e => e?.nota_k2 || docEnt(e);
const diaDoc = e => e.emissao || (e.pedido_em ? new Date(e.pedido_em).toLocaleDateString("sv", { timeZone: "America/Sao_Paulo" }) : "");
const dataBR = s => s ? s.slice(0, 10).split("-").reverse().join("/") : "";
const horaBR = s => s ? new Date(s).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
const NOME_STATUS = { pendente: "Pendente", entregue: "Entregue", nao_entregue: "Não entregue", parcial: "Parcial", retornar: "Retornar", retirado: "Cliente retirou", com_vendedor: "Com o vendedor" };
const NOME_EVENTO = { retirada_vendedor: "Vendedor retirou com o motorista", retirada_desfeita: "Retirada desfeita", devolvida_motorista: "Vendedor devolveu ao motorista", devolvida_empresa: "Vendedor deixou a devolução na empresa" };
// Mercadoria que o vendedor retirou com o motorista e ainda não entregou ao cliente
const comVendedor = e => !!e?.retirada_em && ["pendente", "retornar"].includes(e.status);
// Recusa registrada pelo vendedor: com quem está a mercadoria que voltou
const devolucaoCom = e => !e?.devolucao_com ? "" : "Mercadoria " + { vendedor: `com ${eu?.id === e.retirada_por ? "você" : e.retirada_nome || "o vendedor"}, a devolver`, motorista: "devolvida ao motorista", empresa: "deixada na empresa" }[e.devolucao_com];
const sitEntrega = e => comVendedor(e) ? "com_vendedor" : e.status;
const NOME_PAPEL = { motorista: "Motorista", vendedor: "Vendedor", gestor: "Gestor", logistica: "Logística", operador: "Operador da pesagem", ...(CONFIG.etapas ? { conferente: "Conferente" } : {}), tv: "TV do pátio" };
const NOME_ACAO = { ligou: "Ligou", visitou: "Visitou", remarcou: "Remarcou", cancelou: "Cancelou", outro: "Outro" };

let eu = null, minhasEmpresas = [], empresas = [], motivos = [], aba = null, canalAvisos = null;

function toast(msg, ms = 3500) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, ms); }
function abrirModal(html) { $("#modal-caixa").innerHTML = html; $("#modal").hidden = false; }
function fecharModal() { $("#modal").hidden = true; $("#modal-caixa").innerHTML = ""; }
$("#modal").addEventListener("click", e => { if (e.target.id === "modal") fecharModal(); });

// ---------- Fila para quando o motorista está sem sinal ----------
const FILA = "entregas_fila_v1";
function lerFila() { try { return JSON.parse(localStorage.getItem(FILA) || "[]"); } catch { return []; } }
function gravarFila(f) { try { localStorage.setItem(FILA, JSON.stringify(f)); } catch { toast("Celular sem espaço para guardar a marcação. Tente de novo com sinal."); } }
let enviando = null, recusada = null;
async function enviarFila(quieto) {
  if (enviando) return enviando;
  enviando = (async () => {
    const f = lerFila(); if (!f.length || !navigator.onLine || !eu) return 0;
    let ok = 0;
    for (const item of f) { if (item.por && item.por !== eu.id) continue; // de outro acesso neste mesmo aparelho
      // em ordem; para no primeiro erro para não inverter marcações
      try { await gravarParada(item); ok++; const k = JSON.stringify(item); gravarFila(lerFila().filter(x => JSON.stringify(x) !== k)); }
      catch (e) { console.warn(e);
        if (e.recusada) { const k = JSON.stringify(item); gravarFila(lerFila().filter(x => JSON.stringify(x) !== k)); recusada = item; toast(e.aviso || "Uma marcação sua não foi gravada: a carga passou para outro motorista ou o vendedor já retirou a mercadoria. Avise a logística.", 9000); continue; }
        break; }
    }
    if (ok && !quieto) { toast(`${ok} marcação(ões) enviada(s).`); if (aba === "rota" || aba === "hoje") desenhar(); }
    return ok;
  })();
  try { return await enviando; } finally { enviando = null; }
}
addEventListener("online", () => enviarFila()); // sem passar o evento: ele valia como "quieto" e a tela seguia dizendo "aguardando sinal"
setInterval(() => { if (eu?.papel === "motorista" && aba === "rota" && navigator.onLine && $("#modal").hidden && !document.hidden) desenhar(); }, 120000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && eu?.papel === "motorista" && aba === "rota" && navigator.onLine && $("#modal").hidden) desenhar(); });
setInterval(enviarFila, 60000);

// ---------- Login ----------
const DOMINIO_USUARIO = "entregas.avsj.invalid";
const emailLogin = v => { v = v.trim().toLowerCase(); return v.includes("@") ? v : `${v}@${DOMINIO_USUARIO}`; };
function telaLogin(msg = "") {
  $("#abas").innerHTML = ""; $("#sair").hidden = true;
  tela.innerHTML = `
  <h1>Pesou, Partiu</h1>
  <p class="sub">Entregas da Avícola São José. Entre com o e-mail ou o usuário que o Marcelo cadastrou para você.</p>
  <form id="f-login" class="cartao">
    <label for="l-email">E-mail ou usuário</label><input id="l-email" type="text" autocomplete="username" autocapitalize="none" required>
    <label for="l-senha">Senha</label><input id="l-senha" type="password" autocomplete="current-password" required minlength="6">
    <p class="erro" id="l-msg">${esc(msg)}</p>
    <div class="fila"><button class="bt" type="submit">Entrar</button><button class="bt sec" type="button" id="l-novo">Primeiro acesso</button></div>
    <p><button class="link" type="button" id="l-esqueci">Esqueci a senha</button></p>
  </form>`;
  $("#f-login").addEventListener("submit", async e => {
    e.preventDefault();
    const { error } = await sb.auth.signInWithPassword({ email: emailLogin($("#l-email").value), password: $("#l-senha").value });
    if (error) $("#l-msg").textContent = error.message.includes("Email not confirmed") ? "Confirme o e-mail: abra o link que chegou na sua caixa de entrada." : "E-mail ou senha não conferem.";
  });
  $("#l-novo").addEventListener("click", async () => {
    const email = $("#l-email").value.trim(), senha = $("#l-senha").value;
    if (!email || senha.length < 6) { $("#l-msg").textContent = "Escreva seu e-mail e crie uma senha com pelo menos 6 caracteres."; return; }
    const { error } = await sb.auth.signUp({ email, password: senha, options: { emailRedirectTo: location.origin + location.pathname } });
    $("#l-msg").textContent = error ? "Não deu certo: " + error.message : "Pronto. Abra o e-mail de confirmação que enviamos e depois entre aqui.";
  });
  $("#l-esqueci").addEventListener("click", async () => {
    const email = $("#l-email").value.trim();
    if (!email) { $("#l-msg").textContent = "Escreva seu e-mail primeiro."; return; }
    await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    $("#l-msg").textContent = "Se o e-mail estiver cadastrado, chega um link para criar outra senha.";
  });
}

function telaNovaSenha() {
  tela.innerHTML = `<h1>Criar nova senha</h1><form id="f-ns" class="cartao"><label for="ns">Nova senha</label><input id="ns" type="password" minlength="6" required autocomplete="new-password"><p class="erro" id="ns-msg"></p><button class="bt">Salvar</button></form>`;
  $("#f-ns").addEventListener("submit", async e => {
    e.preventDefault();
    const { error } = await sb.auth.updateUser({ password: $("#ns").value });
    if (error) $("#ns-msg").textContent = error.message; else { toast("Senha alterada."); iniciar(); }
  });
}

$("#sair").addEventListener("click", async () => { await sb.auth.signOut(); eu = null; document.body.classList.remove("na-tv"); telaLogin(); });

async function iniciar() {
  let session = null;
  try { ({ data: { session } } = await comPrazo(sb.auth.getSession(), 8000)); } catch (e) { console.warn(e); }
  if (!session) { // sem internet e com o acesso vencido: o motorista continua com a rota guardada
    let guardada = null; try { guardada = JSON.parse(localStorage.getItem(`sb-${new URL(CONFIG.url).hostname.split(".")[0]}-auth-token`) || "null"); } catch {}
    const uid = guardada?.user?.id; let perfil = null; try { perfil = uid && JSON.parse(localStorage.getItem("perfil_v1:" + uid) || "null"); } catch {}
    if (perfil && !navigator.onLine) { session = { user: guardada.user }; }
    else return telaLogin();
  }
  const PERFIL = "perfil_v1:" + session.user.id;
  let perfil = null; try { perfil = JSON.parse(localStorage.getItem(PERFIL) || "null"); } catch {}
  let p = null, error = null;
  try { ({ data: p, error } = await comPrazo(sb.rpc("vincular_pessoa"), 10000)); } catch (e) { error = e; }
  if ((error || !p) && perfil && (!navigator.onLine || !error?.code)) { // sem internet: usa o perfil guardado
    eu = perfil.eu; empresas = perfil.empresas; motivos = perfil.motivos; minhasEmpresas = perfil.minhasEmpresas;
    $("#sair").hidden = false; aba = abasDoPapel()[0][0]; montarAbas(); desenhar(); return;
  }
  if (location.hash.includes("error=")) history.replaceState(null, "", location.pathname);
  if (error || !p || !p.id) {
    tela.innerHTML = `<h1>Acesso ainda não liberado</h1><p class="sub">O e-mail ${esc(session.user.email)} não está cadastrado no app. Peça ao Marcelo para cadastrar você.</p>`;
    $("#sair").hidden = false; return;
  }
  eu = p;
  const [emp, mot, pe] = await Promise.all([
    sb.from("empresas").select("*").order("id"),
    sb.from("motivos").select("*").eq("ativo", true).order("ordem"),
    sb.from("pessoa_empresas").select("empresa_id").eq("pessoa_id", eu.id)
  ]);
  empresas = emp.data || []; motivos = mot.data || []; minhasEmpresas = (pe.data || []).map(x => x.empresa_id);
  try { localStorage.setItem(PERFIL, JSON.stringify({ eu, empresas, motivos, minhasEmpresas })); } catch {}
  $("#sair").hidden = false;
  const abas = abasDoPapel();
  aba = abas[0][0];
  montarAbas();
  ouvirAvisos();
  enviarFila();
  setTimeout(talvezSincronizarPesaveis, 4000);
  desenhar();
}

// ---------- Mapa dos entregadores (mapa.js; só onde a configuração liga) ----------
let mapaMod = null;
function carregarMapa() {
  return mapaMod ||= new Promise((ok, no) => { const e = document.createElement("script"); e.src = RAIZ + "mapa.js"; e.onload = ok; e.onerror = () => { mapaMod = null; no(new Error("Não carregou o mapa. Confira a internet.")); }; document.head.append(e); })
    .then(() => window.criarMapa({ sb, $, esc, tela, toast, comPrazo, eu: () => eu, aba: () => aba, raiz: RAIZ, treino: CONFIG.mapa.treino || null }));
}
const comTempos = l => CONFIG.tempos && eu.papel === "gestor" ? l.flatMap(a => a[0] === "romaneio" ? [a, ["tempos", "Tempo parado"]] : [a]) : l;
const comMapa = l => CONFIG.mapa?.primeiro ? [["mapa", "TV do mapa"], ...l] : CONFIG.mapa ? l.flatMap(a => a[0] === "tv" ? [a, ["mapa", "TV do mapa"]] : [a]) : l;

function abasDoPapel() {
  if (eu.papel === "motorista") return [["rota", "Minha rota"], ...(CONFIG.etapas ? [["carregar", "Conferir carga"]] : [])];
  if (eu.papel === "operador") return [["pesagem", "Pesagem"], ["tv", "TV do pátio"]];
  if (eu.papel === "conferente") return [["carregar", "Conferir carga"], ["volta", "Volta"]];
  if (eu.papel === "tv") return comMapa([["tv", "TV do pátio"]]);
  if (eu.papel === "vendedor") return [...(CONFIG.retirada ? [["hoje", "Acompanhar"], ["clientes", "Histórico"]] : [["clientes", "Entregas"]]), ["avisos", "Avisos"], ["conta", "Minha conta"]];
  return comTempos(comMapa([["painel", "Painel"], ["importar", "Importar notas"], ["montar", "Montar carga"], ["rotas", "Rotas"], ["romaneio", "Romaneio"], ["pesagem", "Pesagem"], ["tv", "TV do pátio"], ["faturar", "Pode faturar"], ...(CONFIG.etapas ? [["carregar", "Conferir carga"], ["volta", "Volta"]] : []), ["pesos", "Veículos e pesos"], ...(eu.papel === "gestor" ? [["custos", "Custos"]] : []), ["cargasteste", "Cargas (teste)"], ["avisos", "Avisos"], ["pessoas", "Pessoas"], ["conta", "Minha conta"]]));
}
async function montarAbas() {
  let pend = 0;
  if (!["motorista", "operador", "conferente", "tv"].includes(eu.papel)) { const { count } = await sb.from("avisos").select("id", { count: "exact", head: true }).eq("pessoa_id", eu.id).neq("situacao", "lido"); pend = count || 0; }
  $("#abas").innerHTML = abasDoPapel().map(([k, n]) => `<button data-aba="${k}" class="${k === aba ? "ativo" : ""}">${esc(n)}${k === "avisos" && pend ? `<span class="bolinha">${pend}</span>` : ""}</button>`).join("");
  $("#abas").querySelectorAll("button").forEach(b => b.addEventListener("click", () => { aba = b.dataset.aba; montarAbas(); desenhar(); }));
}
function ouvirAvisos() {
  if (canalAvisos || ["motorista", "operador", "conferente", "tv"].includes(eu.papel)) return;
  canalAvisos = sb.channel("avisos-" + eu.id)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "avisos", filter: `pessoa_id=eq.${eu.id}` }, () => {
      toast("Nova não entrega registrada. Veja em Avisos.", 6000); montarAbas();
      if (aba === "avisos") desenhar();
      if ("Notification" in window && Notification.permission === "granted") try { new Notification("Pesou, Partiu", { body: "Nova não entrega registrada." }); } catch {}
    }).subscribe();
}

function desenhar() {
  const f = { rota: telaRota, hoje: telaVendedor, avisos: telaAvisos, clientes: telaClientesVendedor, painel: telaPainel, romaneio: telaRomaneio, importar: telaImportar, montar: telaMontar, rotas: telaRotas, pesos: telaPesos, custos: telaCustos, cargasteste: telaCargasTeste, pessoas: telaPessoas, conta: telaConta, pesagem: telaPesagem, tv: telaTv, faturar: telaFaturar, carregar: telaCarregar, volta: telaVolta, tempos: telaTempos, mapa: async () => (await carregarMapa()).tv() }[aba];
  document.body.classList.toggle("na-tv", aba === "tv" || aba === "mapa"); document.body.classList.toggle("largo", aba === "hoje");
  // a rota já aberta fica na tela até a nova chegar: apagar antes fazia o celular voltar ao topo a cada marcação
  if (!(aba === "rota" && $("#paradas") || aba === "hoje" && $("#vd"))) tela.innerHTML = `<p class="carregando">Carregando…</p>`;
  f().catch(e => { console.error(e); tela.innerHTML = `<p class="erro">Não consegui carregar: ${esc(e.message || e)}</p>`; });
}

// ---------- Rota do motorista (funciona sem internet) ----------
const ROTA_CACHE = () => "rota_cache_v1:" + eu.id;
function lerRotaCache() { try { return JSON.parse(localStorage.getItem(ROTA_CACHE()) || "null"); } catch { return null; } }
function comPrazo(p, ms) { return Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error("sem resposta")), ms))]); }
async function baixarRota() {
  const { data: cargas, error } = await comPrazo(sb.from("cargas").select("*").eq("motorista_id", eu.id).gte("data", addDias(hoje(), -7)).order("data", { ascending: false }).limit(15), 10000);
  if (error) throw error;
  let entregas = [];
  if (cargas?.length) {
    const r = await comPrazo(sb.from("entregas").select("*, clientes(*), empresas(sigla,nome), entrega_itens(n_item,codigo,descricao,unidade,quantidade,peso_kg)").in("carga_id", cargas.map(c => c.id)).order("ordem"), 15000);
    if (r.error) throw r.error; entregas = r.data || [];
  }
  const situ = CONFIG.etapas && cargas?.length ? await rpcDados("carga_situacao", { p_ids: cargas.map(c => c.id) }) : null;
  const regs = CONFIG.tempos && cargas?.length ? (await comPrazo(sb.from("paradas_rota").select("id,carga_id,tipo,entregas,inicio,fim,desfeita_em").in("carga_id", cargas.map(c => c.id)), 10000)).data || [] : [];
  const pacote = { em: new Date().toISOString(), cargas: cargas || [], entregas, situ, regs };
  try { localStorage.setItem(ROTA_CACHE(), JSON.stringify(pacote)); } catch { /* sem espaço: segue só com a memória */ }
  return pacote;
}
function aplicarFila(entregas) {
  const porId = new Map(entregas.map(e => [e.id, e]));
  for (const it of lerFila()) {
    if (["saida", "chegada", "parada"].includes(it.tipo) || it.por) continue;
    if (it.tipo === "ordem") { for (const u of it.ups) if (porId.has(u.id)) porId.get(u.id).ordem = u.ordem; continue; }
    for (const id of it.ids) { const e = porId.get(id); if (!e) continue;
      Object.assign(e, { status: it.status, marcado_em: it.em, motivo_id: it.motivo_id, observacao: it.observacao, devolucao: it.dev?.[id] ?? null, peso_devolvido_kg: it.dev?.[id] ? somaDev(it.dev[id]) : null, _naFila: true }); }
  }
  return entregas;
}
// ---------- Devolução por item ----------
function somaDev(l) { return Math.round((l || []).reduce((t, x) => t + Number(x.kg || 0), 0) * 1000) / 1000; }
function qtdTxt(q, un) { return num(q, q % 1 ? 3 : 0) + " " + (un || ""); }
function textoDevolucao(e, curto) { // "Voltou: 2 CX Goiabada; 10 KG Batata · 24 kg"
  const l = e?.devolucao; if (!l?.length) return "";
  const sem = l.some(x => x.kg == null), kg = somaDev(l);
  const itens = l.map(x => `${qtdTxt(Number(x.qtd), x.unidade)} ${x.descricao || x.codigo}`);
  return `Voltou${l.every(x => Number(x.qtd) === Number(x.qtd_nota)) && e.status === "nao_entregue" ? " tudo" : ""}: ${curto && itens.length > 3 ? itens.slice(0, 3).join("; ") + ` e mais ${itens.length - 3}` : itens.join("; ")} · ${num(kg, kg % 1 ? 1 : 0)} kg${sem ? " (sem o peso de item sem cadastro)" : ""}`;
}
function linhaDev(it, qtd) { // item da nota -> linha da devolução; kg proporcional ao peso calculado da nota (KG = a própria quantidade)
  const q = Number(it.quantidade || 0), un = (it.unidade || "").toUpperCase().trim();
  const kg = un === "KG" ? qtd : it.peso_kg != null && q ? Math.round(qtd * Number(it.peso_kg) / q * 1000) / 1000 : null;
  return { n_item: it.n_item, codigo: it.codigo, descricao: it.descricao, unidade: it.unidade, qtd_nota: q, qtd, kg };
}
async function telaRota() {
  const vez = telaRota.vez = (telaRota.vez || 0) + 1, primeira = !$("#paradas");
  let pacote, offline = false;
  if (navigator.onLine) { try { await enviarFila(); pacote = await baixarRota(); } catch (e) { console.warn(e); offline = true; } } else offline = true;
  if (vez !== telaRota.vez) return; // já há uma atualização mais nova a caminho
  if (offline) pacote = lerRotaCache();
  if (!pacote) { tela.innerHTML = `<h1>Minha rota</h1><p class="vazio">Sem internet e a rota ainda não foi baixada neste celular. Abra o app uma vez com sinal (ou Wi-Fi) antes de sair.</p>`; return; }
  const cargas = pacote.cargas;
  if (!cargas.length) { tela.innerHTML = `<h1>Minha rota</h1><p class="vazio">Nenhuma carga para você ainda.</p>`; return; }
  const hj = hoje();
  const futuras = cargas.filter(c => c.data >= hj);
  const sel = cargas.find(c => c.id === telaRota.sel) || futuras[futuras.length - 1] || cargas[0];
  telaRota.sel = sel.id;
  const ents = aplicarFila(pacote.entregas.filter(e => e.carga_id === sel.id).map(e => ({ ...e }))).sort((a, b) => (a.ordem ?? 9999) - (b.ordem ?? 9999));
  const fila = lerFila();
  const paradas = agruparParadas(ents);
  const feitas = paradas.filter(p => ["entregue", "nao_entregue", "parcial", "com_vendedor"].includes(p.status)).length;
  const voltar = paradas.filter(p => p.status === "retornar").length;
  const pendFila = fila.filter(f => !["ordem", "saida", "chegada", "parada"].includes(f.tipo)).length;
  const saida = sel.saiu_em || fila.find(f => f.tipo === "saida" && f.carga === sel.id)?.em || null;
  const etapa = CONFIG.etapas ? pacote.situ?.[sel.id] || { travas: [] } : null, travas = etapa?.travas || [];
  const chegou = etapa && (sel.chegou_em || fila.find(f => f.tipo === "chegada" && f.carga === sel.id)?.em), fechada = etapa && sel.fechada_em;
  const tp = CONFIG.tempos && saida && !chegou && !fechada ? TP.abrir(sel, paradas, pacote.regs || [], saida) : TP.fechar();
  tela.innerHTML = `
    <div class="fila"><h1 style="flex:3">Rota de ${dataBR(sel.data)}</h1>
      ${cargas.length > 1 ? `<select id="sel-carga" aria-label="Escolher carga" style="flex:1">${cargas.map(c => `<option value="${c.id}" ${c.id === sel.id ? "selected" : ""}>${dataBR(c.data)} ${esc(c.placa || "")}</option>`).join("")}</select>` : ""}</div>
    ${sel.ajudante ? `<p class="pequeno">Ajudante: <b>${esc(sel.ajudante)}</b></p>` : ""}<p class="sub">${feitas} de ${paradas.length} paradas resolvidas${voltar ? ` · <b>${voltar} para retornar</b>` : ""}${pendFila ? ` · <b>${pendFila} marcação(ões) aguardando sinal</b>` : ""}</p>
    <p class="pequeno">${offline ? "Sem internet: usando a lista guardada no celular" : "Lista atualizada"} (baixada em ${horaBR(pacote.em)}). As marcações são enviadas sozinhas quando o celular pega sinal ou Wi-Fi.</p>
    <div class="barra"><i style="width:${paradas.length ? feitas / paradas.length * 100 : 0}%;background:var(--ok)"></i></div>
    ${saida ? `<p class="pequeno">Saiu da empresa às <b>${horaBR(saida)}</b>. Ainda pode mudar a ordem, mas a mudança fica registrada para a logística.</p>`
      : `<div class="cartao"><p class="pequeno" style="margin-top:0">Acerte a ordem das paradas <b>antes de carregar</b> (a primeira entrega entra por último no caminhão). Use as setas ou escolha a posição. Quando sair, toque abaixo.</p>${travas.length ? `<p class="erro"><b>Ainda não pode sair:</b></p><ul class="travas">${travas.map(t => `<li>${esc(t.texto)}</li>`).join("")}</ul><p class="pequeno">Resolva, ou peça para a logística liberar.</p><div class="fila">${travas.some(t => ["conferencia", "contagem"].includes(t.chave)) ? `<button class="bt" id="r-conf">Conferir a carga</button>` : ""}<button class="bt sec" id="r-atu">Ver se já liberou</button></div>` : `${etapa?.liberacao ? `<p class="pequeno">Liberada por <b>${esc(etapa.liberacao.nome)}</b>: ${esc(etapa.liberacao.motivo)}.</p>` : ""}<button class="bt" id="r-saiu">Saí da empresa</button>`}</div>`}
    ${etapa && saida ? fechada ? `<p><b>Viagem fechada</b> em ${horaBR(sel.fechada_em)}.</p>` : chegou ? `<p><b>Você chegou na empresa às ${horaBR(chegou)}.</b> ${paradas.length - feitas ? "Marque as paradas que faltam. " : ""}Entregue o que voltou para conferência.</p>` : `<div class="cartao">${feitas === paradas.length ? `<p style="margin-top:0"><b>Todas as paradas resolvidas.</b></p>` : ""}<button class="bt ${feitas === paradas.length ? "" : "sec"}" id="r-chegou">Cheguei na empresa</button></div>` : ""}
    ${tp ? `<div id="outra-parada"></div>` : ""}
    <div id="paradas">${paradas.map((p, i) => cartaoParada(p, i, paradas.length, fechada, tp)).join("")}</div>`;
  if (tp) TP.pintar();
  const mapa = CONFIG.mapa && saida && !chegou && !fechada && carregarMapa().then(m => { if (aba === "rota" && telaRota.sel === sel.id && $("#paradas") && !$("#gps-cartao")) m.motorista({ carga: sel.id, saida, rota: sel.regiao || "" }); }).catch(e => console.warn(e));
  const de = telaRota.marcou; telaRota.marcou = null;
  if (de || (primeira && saida && feitas + voltar)) { // marcou uma parada, ou reabriu o app no meio da rota: para na próxima entrega
    const ir = () => tp && TP.fora() ? TP.mostrar() : irParaProxima(paradas, de); ir();
    const y = scrollY; if (mapa) mapa.then(() => { if (vez === telaRota.vez && Math.abs(scrollY - y) < 5) ir(); }); // o cartão da localização entra depois e empurra a lista
  }
  $("#sel-carga")?.addEventListener("change", e => { telaRota.sel = Number(e.target.value); desenhar(); });
  $("#r-saiu")?.addEventListener("click", async () => { if (!confirm("Confirmar que saiu da empresa agora? Depois disso a ordem ainda pode mudar, mas fica registrada.")) return;
    const em = new Date().toISOString(), f = lerFila().filter(x => !(x.tipo === "saida" && x.carga === sel.id)); f.push({ tipo: "saida", carga: sel.id, em, ...(etapa && !navigator.onLine ? { sem_sinal: true } : {}) }); gravarFila(f); recusada = null;
    await enviarFila(true);
    if (etapa) gravarFila(lerFila().map(x => x.tipo === "saida" && x.em === em ? { ...x, sem_sinal: true } : x)); // não chegou ao banco: o caminhão sai, e a pendência que houver fica à vista da gestão
    if (recusada?.em !== em) toast("Saída registrada. Boa viagem!"); desenhar(); });
  $("#r-atu")?.addEventListener("click", desenhar);
  $("#r-conf")?.addEventListener("click", () => { CG.aberta = sel.id; aba = "carregar"; montarAbas(); desenhar(); });
  $("#r-chegou")?.addEventListener("click", async () => { if (!confirm(feitas < paradas.length ? `Ainda há ${plural(paradas.length - feitas, "parada sem marcar", "paradas sem marcar")}. Confirmar que chegou na empresa?` : "Confirmar que chegou na empresa?")) return;
    const f = lerFila(); f.push({ tipo: "chegada", carga: sel.id, em: new Date().toISOString() }); gravarFila(f);
    if (CONFIG.mapa) carregarMapa().then(m => m.encerrar(sel.id)).catch(e => console.warn(e));
    await enviarFila(true); toast("Chegada registrada."); desenhar(); });
  tela.querySelectorAll("[data-pos]").forEach(s => s.addEventListener("change", () => acaoParada("pos", paradas[Number(s.dataset.pos)], paradas, Number(s.dataset.pos), Number(s.value))));
  tela.querySelectorAll("[data-acao]").forEach(b => b.addEventListener("click", () => acaoParada(b.dataset.acao, paradas[Number(b.dataset.i)], paradas, Number(b.dataset.i))));
}
function irParaProxima(paradas, de) { // a pendente seguinte; se não houver, a primeira pendente que ficou para trás; depois, as de retornar; senão, o topo
  const i = de ? paradas.findIndex(p => p.entregas.some(e => e.id === de)) : -1;
  let k = paradas.findIndex((p, j) => j > i && p.status === "pendente");
  if (k < 0) k = paradas.findIndex(p => p.status === "pendente");
  if (k < 0) k = paradas.findIndex(p => p.status === "retornar");
  const el = tela.querySelectorAll("#paradas > .parada")[k];
  scrollTo(0, el ? el.getBoundingClientRect().top + scrollY - ($("header")?.offsetHeight || 0) - 8 : 0);
}
function travarRota(sim = true) { const l = $("#paradas"); if (l) { l.inert = sim; l.style.opacity = sim ? .5 : ""; } } // evita toque dobrado enquanto grava
function agruparParadas(ents) {
  const m = new Map();
  for (const e of ents) {
    const k = e.cliente_id || "nota" + e.id;
    if (!m.has(k)) m.set(k, { cliente: e.clientes || {}, entregas: [], ordem: e.ordem ?? 9999 });
    const p = m.get(k); p.entregas.push(e); p.ordem = Math.min(p.ordem, e.ordem ?? 9999);
  }
  const ps = [...m.values()].sort((a, b) => a.ordem - b.ordem);
  for (const p of ps) {
    const st = new Set(p.entregas.map(sitEntrega));
    p.status = st.size === 1 ? [...st][0] : (st.has("pendente") ? "pendente" : st.has("retornar") ? "retornar" : st.has("com_vendedor") ? "com_vendedor" : "parcial");
    p.valor = p.entregas.reduce((s, e) => s + Number(e.valor || 0), 0);
  }
  return ps;
}
function enderecoTexto(c) { return [c.endereco, c.bairro, c.cidade && `${c.cidade}/${c.uf || ""}`].filter(Boolean).join(" · "); }
function cartaoParada(p, i, n, fechada, tp) {
  const c = p.cliente, naFila = p.entregas.some(e => e._naFila);
  const mapa = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent([c.endereco, c.bairro, c.cidade, c.uf].filter(Boolean).join(", "));
  const doVend = p.entregas.filter(e => e.retirada_em), minhas = p.entregas.filter(e => !e.retirada_em); // o que o vendedor levou sai da mão do motorista
  const e0 = minhas[0] || p.entregas[0];
  const mot = e0.motivo_id ? motivos.find(m => m.id === e0.motivo_id)?.descricao : "";
  return `<div class="cartao parada ${p.status}">
    <div class="cab"><span class="num">${i + 1}</span><div class="tit"><h3>${esc(c.nome || "Cliente")}</h3>
      <div class="end">${esc(enderecoTexto(c))} · <a href="${mapa}" target="_blank" rel="noopener">mapa</a></div></div>
      <div class="ordem"><button data-acao="sobe" data-i="${i}" aria-label="Subir" ${i === 0 ? "disabled" : ""}>↑</button> <button data-acao="desce" data-i="${i}" aria-label="Descer" ${i === n - 1 ? "disabled" : ""}>↓</button>
        ${n > 2 ? `<select data-pos="${i}" aria-label="Levar para a posição" title="Levar para a posição" style="width:auto;padding:.2em;margin-top:.3em">${Array.from({ length: n }, (_, k) => `<option value="${k}" ${k === i ? "selected" : ""}>${k === i ? "posição " : "ir p/ "}${k + 1}</option>`).join("")}</select>` : ""}</div></div>
    <div class="notas">${p.entregas.map(e => `${e.empresas?.sigla ? esc(e.empresas.sigla) + " " : ""}${esc(docEnt(e))}${e.reentrega_de ? " (nova tentativa)" : ""}`).join(", ")} · ${brl(p.valor)}</div>
    ${p.status === "pendente" && minhas.some(e => !temNota(e)) ? `<p class="pequeno alerta"><b>Ainda sem nota.</b> Confira com a logística antes de sair.</p>` : ""}
    ${p.status !== "pendente" ? `<p><span class="selo ${p.status}">${NOME_STATUS[p.status]}</span> ${horaBR(p.status === "com_vendedor" ? doVend[0]?.retirada_em : e0.marcado_em)}${mot ? " · " + esc(mot) : ""}${e0.observacao ? " · " + esc(e0.observacao) : ""}</p>` : ""}
    ${doVend.length ? `<p><b>${esc(doVend[0].retirada_nome || "O vendedor")}</b> retirou ${minhas.length ? esc(doVend.map(docEnt).join(", ")) : "a mercadoria"} em ${horaBR(doVend[0].retirada_em)}.${doVend.every(e => e.status === "entregue") ? " Já entregou ao cliente." : ""}${doVend[0].devolucao_com ? `${doVend.some(e => e.status === "parcial" || e.status === "entregue") ? " O cliente ficou com uma parte." : " O cliente recusou."} ${doVend[0].devolucao_com === "motorista" ? "<b>A mercadoria voltou para você: leve para a empresa.</b>" : esc(devolucaoCom(doVend[0])) + "."}` : ""}${minhas.length ? "" : " Você não precisa passar aqui."}</p>` : ""}
    ${p.entregas.filter(e => e.devolucao?.length).map(e => `<p class="pequeno"><b>${esc(docEnt(e))}</b> · ${esc(textoDevolucao(e, true))}</p>`).join("")}
    ${naFila ? `<p class="pequeno">Guardado no celular: vai ser enviado quando tiver sinal.</p>` : ""}
    ${!minhas.length || fechada ? "" : `${p.status !== "pendente" ? `<p class="pequeno">Para corrigir, toque na opção certa.</p>` : ""}
    ${tp ? TP.linhaCliente(p, i) : ""}
    <div class="fila" style="margin-top:10px">
      <button class="bt ok" data-acao="entregue" data-i="${i}">Entregue</button>
      <button class="bt ret" data-acao="retornar" data-i="${i}">Retornar</button>
      <button class="bt nao" data-acao="nao_entregue" data-i="${i}">Não entregue</button>
    </div>
    <p class="pequeno" style="margin:6px 0 0"><button class="link" data-acao="parcial" data-i="${i}">Entregou só uma parte?</button></p>`}</div>`;
}
async function pegarGPS() {
  const sim = mapaMod && (await mapaMod.catch(() => null))?.posicaoSim?.(); if (sim) return sim;
  return new Promise(r => {
    if (!navigator.geolocation) return r(null);
    navigator.geolocation.getCurrentPosition(p => r({ lat: p.coords.latitude, lng: p.coords.longitude }), () => r(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
  });
}
async function acaoParada(acao, p, paradas, i, pos) {
  if (acao === "sobe" || acao === "desce" || acao === "pos") {
    const j = acao === "pos" ? pos : acao === "sobe" ? i - 1 : i + 1; if (j < 0 || j >= paradas.length || j === i) return;
    if (acao === "pos") { const [x] = paradas.splice(i, 1); paradas.splice(j, 0, x); } else [paradas[i], paradas[j]] = [paradas[j], paradas[i]];
    const ups = []; paradas.forEach((pp, k) => pp.entregas.forEach(e => ups.push({ id: e.id, ordem: (k + 1) * 10 })));
    const f = lerFila().filter(x => x.tipo !== "ordem" || x.carga !== telaRota.sel); f.push({ tipo: "ordem", carga: telaRota.sel, ups }); gravarFila(f);
    travarRota(); await enviarFila(true); return desenhar();
  }
  p = { ...p, entregas: p.entregas.filter(e => !e.retirada_em) }; if (!p.entregas.length) return;
  if (acao === "cheguei") return TP.cheguei(p);
  if (acao === "naocheguei") return TP.desfazer(p);
  if (acao === "entregue") {
    if (p.status === "entregue") { toast("Já está como entregue."); return; }
    travarRota(); const gps = await pegarGPS();
    return salvarParada({ ids: p.entregas.map(e => e.id), status: "entregue", motivo_id: null, observacao: null, foto: null, gps, em: new Date().toISOString() });
  }
  formularioFalha(acao, p);
}
// Foto obrigatória em toda não entrega (CONFIG.fotoRecusa). Se não der para tirar, a pessoa diz por quê e segue: ninguém fica preso na porta do cliente
const SEM_FOTO = ["a câmera não funcionou", "o cliente não deixou fotografar", "não era seguro fotografar"];
const exigeFoto = m => !!CONFIG.fotoRecusa || !!m?.exige_foto;
const blocoSemFoto = id => CONFIG.fotoRecusa ? `<div id="${id}" hidden><label for="${id}-m">Não deu para tirar a foto?</label><select id="${id}-m"><option value="">Escolha só se não deu</option>${SEM_FOTO.map(t => `<option value="${t}">${t[0].toUpperCase() + t.slice(1)}</option>`).join("")}</select></div>` : "";
const porqueSemFoto = (id, foto) => !foto && !$("#" + id)?.hidden && $(`#${id}-m`)?.value || "";
const obsSemFoto = (pq, obs) => (pq ? `Sem foto: ${pq}.${obs ? " " + obs : ""}` : obs) || null;
function avisarFoto(rot, id, exige, foto) { $("#" + rot).textContent = exige ? (CONFIG.fotoRecusa ? "(obrigatória)" : "(obrigatória para este motivo)") : "(opcional)"; if ($("#" + id)) $("#" + id).hidden = !exige || !!foto; }
const pedeFoto = () => CONFIG.fotoRecusa ? "Tire a foto. Se não deu, escolha o porquê logo abaixo dela." : "Esse motivo pede uma foto do local.";
function formularioFalha(status, p) {
  const titulo = { parcial: "Entrega parcial", retornar: "Retornar depois", nao_entregue: "Não entregue" }[status];
  const pedeMot = status === "nao_entregue" || CONFIG.etapas && status === "parcial", temItens = p.entregas.some(e => e.entrega_itens?.length);
  const obsLabel = { parcial: "O que voltou?", retornar: "Observação (ex.: abre às 14h)", nao_entregue: "Observação" }[status];
  abrirModal(`<h2>${titulo}: ${esc(p.cliente.nome || "")}</h2>
    <form id="f-falha">
      ${status === "retornar" ? `<p class="pequeno">A parada continua na rota para você passar de novo. Quando voltar, marque Entregue ou Não entregue.</p>` : ""}
      <label for="ff-mot">Motivo${pedeMot ? "" : " (opcional)"}</label>
      <select id="ff-mot" ${pedeMot ? "required" : ""}><option value="">Escolha…</option>${motivos.map(m => `<option value="${m.id}">${esc(m.descricao)}</option>`).join("")}</select>
      ${status === "parcial" ? blocoItensDev(p) : status === "nao_entregue" ? resumoTudoVolta(p) : ""}
      <label for="ff-obs">${status === "parcial" ? "Observação" : obsLabel}${status === "parcial" && !(CONFIG.etapas && temItens) ? ' <span class="pequeno">(obrigatória se não marcar itens)</span>' : ""}</label>
      <textarea id="ff-obs"></textarea>
      <label for="ff-foto">Foto <span id="ff-fobr">(opcional)</span></label>
      <input id="ff-foto" type="file" accept="image/*" capture="environment">
      <div class="prev" id="ff-prev"></div>${blocoSemFoto("ff-sem")}
      <p class="erro" id="ff-msg"></p>
      <div class="fila"><button class="bt sec" type="button" id="ff-canc">Cancelar</button><button class="bt ${status === "parcial" ? "par" : status === "retornar" ? "ret" : "nao"}" type="submit">Salvar</button></div>
    </form>`);
  let foto = null;
  const exige = () => status === "nao_entregue" && exigeFoto(motivos.find(m => m.id === Number($("#ff-mot").value)));
  const rotFoto = () => avisarFoto("ff-fobr", "ff-sem", exige(), foto); rotFoto(); $("#ff-mot").addEventListener("change", rotFoto);
  $("#ff-canc").addEventListener("click", fecharModal);
  const lerDev = () => { const dev = {}; tela.ownerDocument.querySelectorAll("#f-falha [data-dv]").forEach(inp => {
      const v = Number(String(inp.value).replace(",", ".")); if (!(v > 0)) return;
      const [eid, n] = inp.dataset.dv.split("|"), e = p.entregas.find(x => String(x.id) === eid), it = (e?.entrega_itens || []).find(x => String(x.n_item) === n); if (!it) return;
      (dev[eid] = dev[eid] || []).push(linhaDev(it, Math.min(v, Number(it.quantidade || 0)))); }); return dev; };
  const totalDev = () => { const d = lerDev(), l = Object.values(d).flat(); const el = $("#ff-dtot"); if (el) el.textContent = l.length ? `Voltam ${l.length} item(ns), ${num(somaDev(l), 1)} kg${l.some(x => x.kg == null) ? " + item sem peso" : ""}.` : "Nenhum item marcado."; };
  document.querySelectorAll("#f-falha [data-dv]").forEach(i => i.addEventListener("input", totalDev));
  document.querySelectorAll("#f-falha [data-tudo]").forEach(b => b.addEventListener("click", () => { const i = document.querySelector(`#f-falha [data-dv="${b.dataset.tudo}"]`); i.value = i.max; totalDev(); }));
  totalDev();
  $("#ff-foto").addEventListener("change", async e => {
    const f = e.target.files[0]; if (!f) return;
    foto = null; $("#ff-prev").textContent = "Preparando a foto…";
    try { foto = await reduzirFoto(f); if ($("#ff-prev")) $("#ff-prev").innerHTML = `<img alt="Foto anexada" src="${foto}">`; } catch { if ($("#ff-prev")) $("#ff-prev").textContent = "Não consegui ler esta foto. Tire outra."; }
    if ($("#ff-fobr")) rotFoto();
  });
  $("#f-falha").addEventListener("submit", async e => {
    e.preventDefault();
    const semFoto = porqueSemFoto("ff-sem", foto);
    if (exige() && !foto && !semFoto) { $("#ff-msg").textContent = pedeFoto(); return; }
    let dev = null;
    if (status === "parcial") { dev = lerDev(); if (!Object.keys(dev).length) { dev = null; if (CONFIG.etapas && temItens) { $("#ff-msg").textContent = "Marque o que voltou."; return; } if (!$("#ff-obs").value.trim()) { $("#ff-msg").textContent = "Marque o que voltou ou escreva na observação."; return; } } }
    // Etapas: numa parada com várias notas, a que não teve sobra foi entregue e a que voltou inteira não foi
    const st = {};
    if (CONFIG.etapas && dev && status === "parcial") {
      for (const e of p.entregas) if (e.entrega_itens?.length) st[e.id] = sitParcial(e, (dev[e.id] || []).map(x => ({ n: x.n_item, qtd: x.qtd })));
      if (p.entregas.every(e => st[e.id] === "nao_entregue")) { $("#ff-msg").textContent = "Voltou tudo: cancele e marque Não entregue."; return; } }
    if (status === "nao_entregue") { dev = {}; for (const e of p.entregas) if (e.entrega_itens?.length) dev[e.id] = e.entrega_itens.map(it => linhaDev(it, Number(it.quantidade || 0))); if (!Object.keys(dev).length) dev = null; }
    const btn = e.submitter; btn.disabled = true; btn.textContent = "Salvando…";
    const gps = await pegarGPS();
    await salvarParada({ ids: p.entregas.map(x => x.id), status, motivo_id: Number($("#ff-mot").value) || null, observacao: obsSemFoto(semFoto, $("#ff-obs").value.trim()), foto, gps, em: new Date().toISOString(), dev, ...(Object.keys(st).length ? { st } : {}) });
    fecharModal();
  });
}
// volta: [{ n: item, qtd }]
function sitParcial(e, volta) { return !volta.length ? "entregue" : e.entrega_itens.every(it => Number(volta.find(x => x.n === it.n_item)?.qtd || 0) >= Number(it.quantidade || 0)) ? "nao_entregue" : "parcial"; }
function blocoItensDev(p) {
  const comItens = p.entregas.filter(e => e.entrega_itens?.length);
  if (!comItens.length) return `<p class="pequeno">Esta nota veio sem a lista de itens: escreva na observação o que voltou.</p>`;
  return `<fieldset class="devol"><legend>O que voltou? <span class="pequeno">(deixe vazio o que foi entregue)</span></legend>
    ${comItens.map(e => `${p.entregas.length > 1 ? `<p class="pequeno" style="margin:.4em 0 0"><b>${e.empresas?.sigla ? esc(e.empresas.sigla) + " " : ""}${esc(docEnt(e))}</b></p>` : ""}
      ${[...e.entrega_itens].sort((a, b) => a.n_item - b.n_item).map(it => { const k = e.id + "|" + it.n_item, un = (it.unidade || "").toUpperCase().trim(), q = Number(it.quantidade || 0);
        return `<div class="dv-linha"><label for="dv-${esc(k)}">${esc(it.descricao || it.codigo)}<span class="pequeno">na nota: ${esc(qtdTxt(q, it.unidade))}${un === "KG" ? " · escreva os kg da etiqueta" : ""}</span></label>
        <div class="dv-ent"><input id="dv-${esc(k)}" data-dv="${esc(k)}" type="number" inputmode="decimal" min="0" max="${q}" step="${un === "KG" ? "0.001" : "1"}" placeholder="0"${(() => { const ja = e.status === "parcial" && (e.devolucao || []).find(x => x.n_item === it.n_item); return ja ? ` value="${Number(ja.qtd)}"` : ""; })()}><span>${esc(un)}</span><button type="button" class="bt sec mini" data-tudo="${esc(k)}">tudo</button></div></div>`; }).join("")}`).join("")}
    <p class="pequeno" id="ff-dtot" role="status"></p></fieldset>`;
}
function resumoTudoVolta(p) {
  const l = p.entregas.flatMap(e => (e.entrega_itens || []).map(it => linhaDev(it, Number(it.quantidade || 0))));
  return l.length ? `<p class="pequeno">Volta a nota inteira: ${l.length} item(ns), ${num(somaDev(l), 1)} kg${l.some(x => x.kg == null) ? " + item sem peso" : ""}.</p>` : "";
}
function reduzirFoto(file) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 1280, k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      res(c.toDataURL("image/jpeg", 0.7));
    };
    img.onerror = rej; img.src = url;
  });
}
function dataUrlParaBlob(d) { const [cab, b64] = d.split(","); const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: cab.match(/:(.*?);/)[1] }); }
// Recusa das regras das etapas: sai da fila com o motivo na tela, em vez de segurar as marcações seguintes
function recusaEtapa(error) { if (!CONFIG.etapas || !["P0001", "42501"].includes(error.code)) return error; const e = new Error(error.message); e.recusada = true; e.aviso = error.message + "."; return e; }
async function gravarParada(item) {
  if (item.por) { // registros do vendedor: só pelas funções do banco, que conferem se o cliente é dele
    let foto = null;
    if (item.foto) { foto = `${item.ids[0]}/${Date.parse(item.em)}.jpg`;
      const { error } = await comPrazo(sb.storage.from(CONFIG.bucket).upload(foto, dataUrlParaBlob(item.foto), { contentType: "image/jpeg" }), 30000);
      if (error && !/exists|duplicate/i.test(error.message + error.error) && String(error.statusCode) !== "409") { // já enviada numa tentativa anterior: segue
        if (String(error.statusCode) !== "403") throw error;
        const e = new Error(error.message); e.recusada = true; e.aviso = "Não foi gravado: a foto não foi aceita, porque a mercadoria não consta com você. Atualize a tela."; throw e; } }
    const extra = { vendedor_retirar: { p_em: item.em }, vendedor_entregar: { p_em: item.em, p_recebeu: item.recebeu }, vendedor_recusa: { p_em: item.em, p_motivo: item.motivo_id, p_obs: item.obs, p_foto: foto, p_com: item.com }, vendedor_parcial: { p_em: item.em, p_motivo: item.motivo_id, p_obs: item.obs, p_foto: foto, p_com: item.com, p_itens: item.itens }, vendedor_devolveu: { p_com: item.com } }[item.tipo];
    const { error } = await comPrazo(sb.rpc(item.tipo, { p_ids: item.ids, ...extra }), 15000);
    if (error && ["P0001", "42501"].includes(error.code)) { const e = new Error(error.message); e.recusada = true; e.aviso = "Não foi gravado: " + error.message + "."; throw e; }
    if (error) throw error; return;
  }
  if (CONFIG.etapas && (item.tipo === "saida" || item.tipo === "chegada")) {
    const { error } = await comPrazo(item.tipo === "saida" ? sb.rpc("carga_sair", { p_carga: item.carga, p_em: item.em, p_sem_sinal: !!item.sem_sinal }) : sb.rpc("carga_chegar", { p_carga: item.carga, p_em: item.em }), 15000);
    if (error) throw recusaEtapa(error); return;
  }
  if (item.tipo === "saida") {
    const { error } = await comPrazo(sb.from("cargas").update({ saiu_em: item.em, saiu_por: eu.id }).eq("id", item.carga).is("saiu_em", null), 15000);
    if (error) throw error; return;
  }
  if (item.tipo === "parada") {
    const { error } = await comPrazo(sb.rpc("parada_registrar", { p: item.p }), 15000);
    if (error) throw recusaEtapa(error); return;
  }
  if (item.tipo === "ordem") {
    const rs = await comPrazo(Promise.all(item.ups.map(u => sb.from("entregas").update({ ordem: u.ordem }).eq("id", u.id))), 20000);
    const er = rs.find(r => r.error); if (er) throw er.error; return;
  }
  let foto_path = null;
  if (item.foto) {
    foto_path = `${item.ids[0]}/${Date.parse(item.em)}.jpg`;
    const { error } = await comPrazo(sb.storage.from(CONFIG.bucket).upload(foto_path, dataUrlParaBlob(item.foto), { contentType: "image/jpeg", upsert: true }), 30000);
    if (error) throw error;
  }
  const dados = { status: item.status, marcado_em: item.em, motivo_id: item.motivo_id, observacao: item.observacao, latitude: item.gps?.lat ?? null, longitude: item.gps?.lng ?? null };
  if (foto_path) dados.foto_path = foto_path;
  let gravadas = [];
  if (item.dev) { // devolução é por nota: um update por nota
    for (const id of item.ids) { const l = item.dev[id] || null;
      const { data, error } = await comPrazo(sb.from("entregas").update({ ...dados, ...(item.st?.[id] ? { status: item.st[id], ...(item.st[id] === "entregue" ? { motivo_id: null, observacao: null } : {}) } : {}), devolucao: l, peso_devolvido_kg: l ? somaDev(l) : null }).eq("id", id).select("id"), 15000);
      if (error) throw recusaEtapa(error); gravadas.push(...(data || [])); }
  } else {
    const { data, error } = await comPrazo(sb.from("entregas").update({ ...dados, devolucao: null, peso_devolvido_kg: null }).in("id", item.ids).select("id"), 15000);
    if (error) throw recusaEtapa(error); gravadas = data || [];
  }
  if (gravadas.length < item.ids.length) { const e = new Error("carga de outro motorista"); e.recusada = true; throw e; }
}
async function salvarParada(item) {
  telaRota.marcou = item.ids[0]; travarRota();
  const f = lerFila(); f.push(item); gravarFila(f); recusada = null;
  const enviadas = await enviarFila(true);
  if (recusada?.em !== item.em) toast(enviadas ? NOME_STATUS[item.status] + " registrado." : "Sem sinal: ficou guardado no celular e vai ser enviado sozinho quando tiver sinal.", enviadas ? 3500 : 6000);
  desenhar();
}

// ---------- Tempo parado (só onde CONFIG.tempos liga) ----------
// No cliente: de "Cheguei no cliente" até a marcação da entrega. Fora dele: de "Outra parada" até "Voltei à rota". O GPS só confere e pergunta.
const MOT_PARADA = { almoco: "Almoço", abastecimento: "Abastecimento", descanso: "Descanso", transito: "Trânsito ou estrada", veiculo: "Problema no veículo", posto_fiscal: "Posto fiscal", outro: "Outro motivo" };
const horaCurta = s => new Date(s).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const durTxt = m => m < 60 ? `${Math.round(m)} min` : `${Math.floor(Math.round(m) / 60)} h ${String(Math.round(m) % 60).padStart(2, "0")} min`;
const TP = {
  carga: null, paradas: [], regs: [], saida: null, pergunta: null,
  fechar() { TP.carga = null; TP.pergunta = null; return false; },
  abrir(sel, paradas, regs, saida) {
    const m = new Map(regs.filter(r => r.carga_id === sel.id).map(r => [r.id, { ...r }]));
    for (const { tipo, p } of lerFila()) if (tipo === "parada" && p.carga === sel.id) { const a = m.get(p.id) || {}; m.set(p.id, { ...a, id: p.id, tipo: p.tipo, entregas: p.entregas || [], inicio: p.inicio, fim: a.fim || p.fim || null, desfeita_em: p.desfeita || a.desfeita_em }); }
    Object.assign(TP, { carga: sel.id, paradas, saida, regs: [...m.values()].filter(r => !r.desfeita_em).sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio)) });
    return true;
  },
  marca: r => Math.max(0, ...TP.paradas.flatMap(p => p.entregas).filter(e => r.entregas.includes(e.id) && e.marcado_em).map(e => Date.parse(e.marcado_em)).filter(t => t >= Date.parse(r.inicio))),
  // o último registro sem fim; um registro posterior já mostra que o anterior acabou, mesmo sem hora
  aberta() { const r = TP.regs[TP.regs.length - 1]; if (!r) return null; const t = Date.parse(r.inicio);
    return r.tipo === "cliente" ? (TP.marca(r) ? null : r) : r.fim || TP.paradas.some(p => p.entregas.some(e => e.marcado_em && Date.parse(e.marcado_em) > t)) ? null : r; },
  fora: () => { const a = TP.aberta(); return !!a && a.tipo !== "cliente"; },
  mostrar() { const el = $("#outra-parada"); if (el) scrollTo(0, el.getBoundingClientRect().top + scrollY - ($("header")?.offsetHeight || 0) - 8); }, // o botão de voltar e a pergunta ficam no alto da lista
  doCliente(p) { const a = TP.aberta(); return a?.tipo === "cliente" && p.entregas.some(e => a.entregas.includes(e.id)) ? a : null; },
  linhaCliente(p, i) {
    const a = TP.doCliente(p);
    if (a) return `<p style="margin:8px 0 0"><b>No cliente desde ${horaCurta(a.inicio)}.</b> Marque o resultado na hora de sair. <button class="link" data-acao="naocheguei" data-i="${i}">Toquei errado</button></p>`;
    return p.status === "pendente" || p.status === "retornar" ? `<button class="bt" data-acao="cheguei" data-i="${i}" style="width:100%;margin-top:10px">Cheguei no cliente</button>` : "";
  },
  async mandar(p, msg) { const f = lerFila(); f.push({ tipo: "parada", em: new Date().toISOString(), p: { carga: TP.carga, ...p } }); gravarFila(f); recusada = null; const em = f[f.length - 1].em; travarRota(); await enviarFila(true); if (recusada?.em !== em) toast(msg); desenhar(); },
  cheguei(p) { return TP.mandar({ id: crypto.randomUUID(), tipo: "cliente", entregas: p.entregas.map(e => e.id), inicio: new Date().toISOString() }, "Chegada registrada. Marque o resultado na hora de sair."); },
  desfazer(p) { const a = TP.doCliente(p); if (a) return TP.mandar({ id: a.id, tipo: "cliente", entregas: a.entregas, inicio: a.inicio, desfeita: true }, "Chegada desfeita."); },
  // o mapa avisa quando o GPS vê o veículo no mesmo lugar há bastante tempo; só pergunta se nada explica a parada
  parado(d) {
    if (d.carga !== TP.carga || TP.aberta()) return TP.limparPergunta();
    const ult = Math.max(Date.parse(TP.saida), ...TP.regs.flatMap(r => [Date.parse(r.fim || r.inicio), TP.marca(r)]), ...TP.paradas.flatMap(p => p.entregas).map(e => Date.parse(e.marcado_em) || 0)), desde = Math.max(ult, d.desde);
    if (Date.now() - desde < CONFIG.tempos.perguntar * 60000 || desde <= Number(localStorage.getItem("parada_vista_v1:" + eu.id) || 0)) return TP.limparPergunta();
    if (TP.pergunta === desde) return; TP.pergunta = desde; TP.pintar(); if ($("#modal").hidden) TP.mostrar(); toast("O veículo está parado há um tempo. Qual o motivo?", 6000); navigator.vibrate?.(300);
  },
  limparPergunta() { if (TP.pergunta) { TP.pergunta = null; TP.pintar(); } },
  pintar() {
    const d = $("#outra-parada"); if (!d) return; const a = TP.aberta();
    if (a && a.tipo !== "cliente") { d.innerHTML = `<div class="cartao"><p style="margin-top:0"><b>${MOT_PARADA[a.tipo]}</b> desde ${horaCurta(a.inicio)}.</p><div class="fila"><button class="bt" id="tp-voltei">${a.tipo === "almoco" ? "Voltei do almoço" : "Voltei à rota"}</button><button class="bt sec" id="tp-errado">Toquei errado</button></div></div>`;
      const base = { id: a.id, tipo: a.tipo, inicio: a.inicio };
      $("#tp-voltei").addEventListener("click", () => TP.mandar({ ...base, fim: new Date(Math.max(Date.now(), Date.parse(a.inicio))).toISOString() }, a.tipo === "almoco" ? "Volta do almoço registrada." : "Boa viagem!"));
      $("#tp-errado").addEventListener("click", () => TP.mandar({ ...base, desfeita: true }, "Parada desfeita.")); return; }
    if (a) { d.innerHTML = ""; return; }
    if (TP.pergunta) { d.innerHTML = `<div class="cartao"><p style="margin-top:0"><b>O veículo está no mesmo lugar desde ${horaCurta(TP.pergunta)}.</b> Qual o motivo da parada?</p><div class="fila"><button class="bt" id="tp-abre">Dizer o motivo</button><button class="bt sec" id="tp-nao">Não estou parado</button></div><p class="pequeno" style="margin-bottom:0">Se está num cliente, toque em <b>Cheguei no cliente</b> na lista.</p></div>`;
      $("#tp-nao").addEventListener("click", () => { localStorage.setItem("parada_vista_v1:" + eu.id, String(TP.pergunta)); TP.limparPergunta(); }); }
    else { d.innerHTML = `<div class="fila" style="margin:0 0 12px">${TP.regs.some(r => r.tipo === "almoco" && r.fim) ? "" : `<button class="bt sec" id="tp-almoco">Saí para almoçar</button>`}<button class="bt sec" id="tp-abre">Outra parada</button></div>`; // o almoço não é obrigatório (Marcelo, 31/12): sem lembrete, cobrança nem trava
      $("#tp-almoco")?.addEventListener("click", () => TP.mandar({ id: crypto.randomUUID(), tipo: "almoco", inicio: new Date().toISOString() }, "Bom almoço!")); }
    $("#tp-abre").addEventListener("click", TP.escolher);
  },
  escolher() {
    const desde = TP.pergunta;
    abrirModal(`<h2>Outra parada</h2><p class="pequeno">${desde ? `Conta desde ${horaCurta(desde)}.` : "Conta a partir de agora."} Quando sair, toque em <b>Voltei à rota</b>.</p>
      <div class="motivos-parada">${Object.entries(MOT_PARADA).filter(([k]) => desde || k !== "almoco").map(([k, n]) => `<button class="bt sec" data-mp="${k}">${n}</button>`).join("")}</div>
      <form id="f-mp" hidden><label for="mp-obs">Qual?</label><input id="mp-obs" maxlength="200" required><button class="bt" style="width:100%;margin-top:10px">Registrar parada</button></form>
      <div class="fila" style="margin-top:10px"><button class="bt sec" id="mp-canc">Cancelar</button></div>`);
    const ir = (tipo, obs) => { fecharModal(); TP.pergunta = null; TP.mandar({ id: crypto.randomUUID(), tipo, obs, inicio: new Date(desde || Date.now()).toISOString(), origem: desde ? "pergunta" : "toque" }, "Parada registrada."); };
    $("#mp-canc").addEventListener("click", fecharModal);
    document.querySelectorAll("[data-mp]").forEach(b => b.addEventListener("click", () => { if (b.dataset.mp !== "outro") return ir(b.dataset.mp); $("#f-mp").hidden = false; $("#mp-obs").focus(); }));
    $("#f-mp").addEventListener("submit", e => { e.preventDefault(); const t = $("#mp-obs").value.trim(); if (t) ir("outro", t); });
  }
};
addEventListener("gps-parado", e => { if (CONFIG.tempos && aba === "rota" && $("#outra-parada")) TP.parado(e.detail); });

// Junta o que o motorista registrou com o que o GPS viu. O GPS nunca muda a hora registrada: só aponta diferença e parada sem registro.
function linhasTempos(v) {
  const ms = Date.parse, min = (a, b) => (b - a) / 60000, junto = (g, a, b) => ms(g.de) < b && ms(g.ate) > a, gps = (v.gps?.paradas || []).map(g => ({ ...g })), l = [];
  const evs = [...v.paradas.map(p => ms(p.inicio)), ...v.sem_chegada.map(m => ms(m.marcou_em)), v.chegou_em && ms(v.chegou_em)].filter(Boolean);
  for (const p of v.paradas) {
    const a = ms(p.inicio), prox = evs.filter(t => t > a).sort((x, y) => x - y)[0], b = p.fim ? ms(p.fim) : null, aberta = !b && !prox, ate = b || prox || ms(v.agora);
    const meus = gps.filter(g => junto(g, a, ate)); meus.forEach(g => g.usado = true); const notas = [];
    const sem = meus.reduce((t, g) => t + g.sem_min, 0), vao = sem ? `, com ${durTxt(sem)} sem sinal no meio` : ""; const ini = Math.min(...meus.map(g => ms(g.de))), fim = Math.max(...meus.map(g => ms(g.ate)));
    if (meus.length && min(ini, a) > 5) notas.push(`o GPS já via o veículo parado aí às ${horaCurta(ini)}`);
    if (meus.length && b && min(b, fim) > 5) notas.push(`o GPS viu o veículo parado aí até ${horaCurta(fim)}, ${durTxt(min(b, fim))} depois ${p.tipo === "cliente" ? "da marcação" : "do toque"}${vao}`);
    if (p.origem === "pergunta") notas.push("motivo informado quando o app perguntou; início visto pelo GPS");
    l.push({ a, b, cliente: p.tipo === "cliente", almoco: p.tipo === "almoco", nome: p.tipo === "cliente" ? p.cliente || "Cliente" : MOT_PARADA[p.tipo] + (p.obs ? ": " + p.obs : ""), cidade: p.cidade, status: p.status, notas,
      min: b ? min(a, b) : null, txt: b ? durTxt(min(a, b)) : aberta ? "em andamento" : p.tipo === "cliente" ? "sem hora de saída" : "sem hora de volta" });
  }
  for (const m of v.sem_chegada) { const t = ms(m.marcou_em), g = gps.find(g => ms(g.de) - 12e4 <= t && ms(g.ate) + 12e4 >= t); if (g) g.usado = true;
    l.push({ a: t, b: null, cliente: true, nome: m.cliente || "Cliente", cidade: m.cidade, status: m.status, min: null, txt: "sem hora de chegada", marca: true, notas: g ? [`o GPS viu o veículo parado aí de ${horaCurta(g.de)} a ${horaCurta(g.ate)}${g.sem_min ? `, com ${durTxt(g.sem_min)} sem sinal no meio` : ""}`] : [] }); }
  const soltas = gps.filter(g => !g.usado), longas = soltas.filter(g => g.min + g.sem_min >= CONFIG.tempos.perguntar), curtas = soltas.filter(g => !longas.includes(g));
  for (const g of longas) l.push({ a: ms(g.de), b: ms(g.ate), gps: true, nome: "Parada sem motivo informado", lat: g.lat, lng: g.lng, min: g.min, txt: durTxt(g.min), notas: [`vista só pelo GPS${g.sem_min ? `; mais ${durTxt(g.sem_min)} sem sinal, com o veículo no mesmo lugar antes e depois` : ""}`] });
  for (const g of v.gps?.vazios || []) l.push({ a: ms(g.de), b: ms(g.ate), vazio: true, nome: "Sem sinal do GPS", min: min(ms(g.de), ms(g.ate)), txt: durTxt(min(ms(g.de), ms(g.ate))), notas: [] });
  // dois clientes no mesmo endereço ao mesmo tempo não contam em dobro
  const soma = f => { let t = 0, ate = 0; for (const x of l.filter(x => x.b && f(x)).sort((x, y) => x.a - y.a)) { t += Math.max(0, x.b - Math.max(x.a, ate)); ate = Math.max(ate, x.b); } return t / 60000; };
  return { l: l.sort((x, y) => x.a - y.a), curtas, cli: soma(x => x.cliente), almoco: soma(x => x.almoco), fora: soma(x => !x.cliente && !x.almoco && !x.gps && !x.vazio), semMotivo: longas.reduce((t, g) => t + g.min, 0), vazio: soma(x => x.vazio) };
}
async function telaTempos() {
  const dia = telaTempos.dia ||= hoje(), [vs, coord] = await Promise.all([rpcDados("tempos_viagens", { p_data: dia }), mapaCoord().catch(() => new Map())]);
  if (aba !== "tempos") return;
  const perto = x => { let d = 1e9, n = ""; for (const [c, k] of coord) { const q = Math.hypot((k.lon - x.lng) * Math.cos(x.lat * Math.PI / 180), k.lat - x.lat) * 111; if (q < d) { d = q; n = c; } } return d < 25 ? "perto de " + n : ""; };
  const viagem = v => { const t = linhasTempos(v);
    return `<div class="cartao tempos"><h3 style="margin-top:0">${esc(v.placa || "Sem placa")} · ${esc(v.rota || "Sem rota")}${v.exemplo ? ` <span class="selo">inventada</span>` : v.gps?.simulado ? ` <span class="selo">percurso simulado</span>` : ""}</h3>
      <p class="pequeno">Saiu às ${horaCurta(v.saiu_em)}${v.chegou_em ? ` · chegou às ${horaCurta(v.chegou_em)}` : " · ainda na rua"}${v.gps ? "" : " · sem GPS nesta viagem"}</p>
      <p><b>Em clientes: ${durTxt(t.cli)}</b>${t.almoco ? ` · Almoço: ${durTxt(t.almoco)}` : ""} · Outras paradas: ${durTxt(t.fora)}${t.semMotivo ? ` · Sem motivo informado: ${durTxt(t.semMotivo)}` : ""}${t.vazio ? ` · Sem sinal: ${durTxt(t.vazio)}` : ""}</p>
      ${t.l.length ? `<div style="overflow-x:auto"><table><thead><tr><th>Hora</th><th>Local</th><th>Tempo</th></tr></thead><tbody>${t.l.map(x => `<tr class="${x.vazio ? "vazio" : ""}"><td>${x.marca ? "marcou " + horaCurta(x.a) : horaCurta(x.a) + (x.b ? " a " + horaCurta(x.b) : "")}</td><td><b>${esc(x.nome)}</b>${x.cidade ? " · " + esc(x.cidade) : ""}${x.gps && perto(x) ? " · " + esc(perto(x)) : ""}${x.status ? ` · ${NOME_STATUS[x.status] || ""}` : ""}${x.notas.map(n => `<br><span class="pequeno">${esc(n)}</span>`).join("")}</td><td>${x.min == null ? `<span class="pequeno">${x.txt}</span>` : `<b>${x.txt}</b>`}</td></tr>`).join("")}</tbody></table></div>` : `<p class="vazio">Nenhuma parada registrada.</p>`}
      ${t.curtas.length ? `<p class="pequeno">Mais ${plural(t.curtas.length, "parada curta vista", "paradas curtas vistas")} pelo GPS, de 5 a ${CONFIG.tempos.perguntar} min.</p>` : ""}</div>`; };
  tela.innerHTML = `<h1>Tempo parado</h1><p class="sub">Quanto tempo cada veículo ficou em cada local, pelo que o motorista registrou.</p>
    <div class="cartao fila"><label style="flex:1">Data da viagem <input type="date" id="tp-dia" value="${dia}"></label>${CONFIG.treino ? `<button class="bt sec" id="tp-ex">${telaTempos.ex ? "Esconder a viagem de exemplo" : "Treino: ver uma viagem de exemplo"}</button>` : ""}</div>
    ${telaTempos.ex ? viagem(telaTempos.ex) : ""}${vs.map(viagem).join("") || (telaTempos.ex ? "" : `<p class="vazio">Nenhum veículo saiu nesta data.</p>`)}
    <p class="pequeno">No cliente, o tempo vai de “Cheguei no cliente” até a marcação da entrega. Quando falta um toque, a hora fica em branco: o app não estima. O GPS do celular só confere, e para de informar com a tela apagada ou outro app na frente.</p>`;
  $("#tp-dia").addEventListener("change", e => { telaTempos.dia = e.target.value || hoje(); desenhar(); });
  $("#tp-ex")?.addEventListener("click", async () => { try { telaTempos.ex = telaTempos.ex ? null : await rpcDados("treino_tempos_exemplo"); desenhar(); } catch (e) { toast("Não abriu o exemplo: " + (e.message || e)); } });
}

// ---------- Avisos (vendedor e gestores) ----------
async function urlFoto(path) { if (!path) return null; const { data } = await sb.storage.from(CONFIG.bucket).createSignedUrl(path, 3600); return data?.signedUrl || null; }
async function telaAvisos() {
  const { data: avs } = await sb.from("avisos").select("*, entregas(*, clientes(nome,cidade,uf,bairro,endereco), motivos(descricao), empresas(nome), cargas(data,placa))").eq("pessoa_id", eu.id).order("criado_em", { ascending: false }).limit(100);
  const lista = avs || [];
  if ("Notification" in window && Notification.permission === "default") tela.dataset.notif = "1";
  const ids = [...new Set(lista.map(a => a.entrega_id))];
  const { data: acoes } = ids.length ? await sb.from("acoes_vendedor").select("*").in("entrega_id", ids).order("criado_em") : { data: [] };
  const fotos = await Promise.all(lista.map(a => urlFoto(a.entregas?.foto_path)));
  tela.innerHTML = `<h1>Avisos de não entrega</h1>
    <p class="sub">${lista.filter(a => a.situacao !== "lido").length} sem ler · ${eu.papel === "vendedor" ? "só dos seus clientes" : "todas as empresas em que você atua"}</p>
    ${"Notification" in window && Notification.permission === "default" ? `<button class="bt sec" id="b-notif">Receber alerta no celular enquanto o app estiver aberto</button>` : ""}
    ${lista.length ? lista.map((a, i) => {
      const e = a.entregas || {}, c = e.clientes || {}, ac = (acoes || []).filter(x => x.entrega_id === a.entrega_id);
      return `<div class="cartao aviso ${a.situacao === "lido" ? "lido" : ""}">
        <div class="fila" style="align-items:flex-start"><div style="flex:3"><b>${esc(c.nome)}</b> <span class="selo ${e.status}">${NOME_STATUS[e.status] || ""}</span>
        <div class="end">${esc(enderecoTexto(c))}</div>
        <div class="notas">${esc(e.empresas?.nome || "")} · ${esc(docEnt(e))} · ${brl(e.valor)} · viagem ${dataBR(e.cargas?.data)} · ${horaBR(e.marcado_em)}${eu.papel === "vendedor" ? "" : e.vendedor_nota ? " · vendedor " + esc(e.vendedor_nota) : ""}</div>
        <p>Motivo: <b>${esc(e.motivos?.descricao || "não informado")}</b>${e.observacao ? `<br>${esc(e.observacao)}` : ""}${e.devolucao?.length ? `<br>${esc(textoDevolucao(e))}` : ""}${e.devolucao_com ? `<br><b>${esc(devolucaoCom(e))}</b>` : ""}</p>
        ${ac.length ? `<p class="pequeno">${ac.map(x => `${horaBR(x.criado_em)}: ${NOME_ACAO[x.tipo]}${x.nova_data ? " para " + dataBR(x.nova_data) : ""}${x.descricao ? " · " + esc(x.descricao) : ""}`).join("<br>")}</p>` : ""}
        </div>${fotos[i] ? `<img class="foto" alt="Foto do local" src="${fotos[i]}" data-grande="${i}">` : ""}</div>
        <div class="fila">
        ${a.situacao !== "lido" ? `<button class="bt sec" data-lido="${a.id}">Marcar como lido</button>` : ""}</div></div>`;
    }).join("") : `<p class="vazio">Nenhum aviso.</p>`}`;
  $("#b-notif")?.addEventListener("click", async () => { await Notification.requestPermission(); desenhar(); });
  tela.querySelectorAll("[data-lido]").forEach(b => b.addEventListener("click", async () => { await sb.from("avisos").update({ situacao: "lido", lido_em: new Date().toISOString() }).eq("id", b.dataset.lido); montarAbas(); desenhar(); }));
  tela.querySelectorAll("[data-grande]").forEach(im => im.addEventListener("click", () => abrirModal(`<img alt="Foto do local" style="width:100%;border-radius:12px" src="${im.src}"><p><button class="bt sec" id="fx">Fechar</button></p>`) || $("#fx")?.addEventListener("click", fecharModal)));
  tela.querySelectorAll("[data-acao-v]").forEach(b => b.addEventListener("click", () => formularioAcao(lista[Number(b.dataset.acaoV)])));
}
function formularioAcao(a) {
  abrirModal(`<h2>O que você fez?</h2><form id="f-ac">
    <label for="ac-tipo">Ação</label><select id="ac-tipo" required>${Object.entries(NOME_ACAO).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
    <label for="ac-data">Nova data de entrega (se remarcou)</label><input id="ac-data" type="date">
    <label for="ac-desc">Detalhes</label><textarea id="ac-desc"></textarea>
    <p class="erro" id="ac-msg"></p>
    <div class="fila"><button class="bt sec" type="button" id="ac-c">Cancelar</button><button class="bt">Salvar</button></div></form>`);
  $("#ac-c").addEventListener("click", fecharModal);
  $("#f-ac").addEventListener("submit", async e => {
    e.preventDefault();
    const { error } = await sb.from("acoes_vendedor").insert({ entrega_id: a.entrega_id, vendedor_id: eu.id, tipo: $("#ac-tipo").value, nova_data: $("#ac-data").value || null, descricao: $("#ac-desc").value.trim() || null });
    if (error) { $("#ac-msg").textContent = error.message; return; }
    await sb.from("avisos").update({ situacao: "lido", lido_em: new Date().toISOString() }).eq("id", a.id);
    fecharModal(); toast("Registrado."); montarAbas(); desenhar();
  });
}

// ---------- Vendedor: acompanhar as entregas e registrar a retirada e a entrega ----------
// Só os clientes dele. Da rota do motorista ele vê todas as paradas, mas das dos outros só cliente, cidade, ordem e situação.
const VD = { sit: "", abertas: null, html: "" };
const VD_CACHE = () => "vend_cache_v1:" + eu.id;
async function baixarVendedor() {
  const cols = "*, clientes(nome,cidade,uf,bairro,endereco,cnpj), empresas(sigla,nome), motivos(descricao), entrega_itens(n_item,descricao,unidade,quantidade)", d = addDias(hoje(), -15);
  const rs = await comPrazo(Promise.all([
    sb.from("entregas").select(cols + ", cargas!inner(data,placa)").gte("cargas.data", d).order("ordem").limit(1000),
    sb.from("entregas").select(cols).is("carga_id", null).eq("status", "pendente").or(`emissao.gte.${addDias(hoje(), -7)},and(emissao.is.null,pedido_em.gte.${addDias(hoje(), -7)})`).order("id").limit(500),
    sb.rpc("vendedor_cargas")]), 15000);
  const er = rs.find(r => r.error); if (er) throw er.error;
  const pacote = { em: new Date().toISOString(), entregas: [...rs[0].data, ...rs[1].data], cargas: rs[2].data || {} };
  try { localStorage.setItem(VD_CACHE(), JSON.stringify(pacote)); } catch { /* sem espaço: segue só com a memória */ }
  return pacote;
}
function aplicarFilaVendedor(ents) {
  const porId = new Map(ents.map(e => [e.id, e]));
  for (const it of lerFila()) { if (it.por !== eu.id) continue;
    for (const id of it.ids) { const e = porId.get(id); if (!e) continue; e._naFila = true;
      if (it.tipo === "vendedor_retirar") Object.assign(e, { retirada_em: it.em, retirada_por: eu.id, retirada_nome: eu.nome });
      else if (it.tipo === "vendedor_entregar") Object.assign(e, { status: "entregue", marcado_em: it.em, marcado_por: eu.id, observacao: it.recebeu ? "Recebido por " + it.recebeu : null });
      else if (it.tipo === "vendedor_recusa") Object.assign(e, { status: "nao_entregue", marcado_em: it.em, marcado_por: eu.id, motivo_id: it.motivo_id, motivos: motivos.find(m => m.id === it.motivo_id) || null, observacao: it.obs, devolucao_com: it.com });
      else if (it.tipo === "vendedor_parcial") Object.assign(e, { marcado_em: it.em, marcado_por: eu.id, status: it.st[id] }, it.st[id] === "entregue" ? {} : { motivo_id: it.motivo_id, motivos: motivos.find(m => m.id === it.motivo_id) || null, observacao: it.obs, devolucao_com: it.com });
      else if (it.tipo === "vendedor_devolveu") e.devolucao_com = it.com;
      else if (["entregue", "nao_entregue", "parcial"].includes(e.status)) Object.assign(e, { status: "pendente", marcado_em: null, observacao: null, motivos: null, devolucao_com: null });
      else Object.assign(e, { retirada_em: null, retirada_por: null, retirada_nome: null }); } }
  return ents;
}
function secaoVendedor(e) {
  if (!e.carga_id || !e.retirada_em && e.status === "pendente" && e.cargas?.data > hoje()) return "espera";
  if (e.devolucao_com === "vendedor" && e.retirada_por === eu.id) return "devolver";
  if (comVendedor(e)) return e.retirada_por === eu.id ? "comigo" : "rua";
  return ["pendente", "retornar"].includes(e.status) ? "rua" : e.status === "entregue" ? "entregue" : "problema";
}
const VD_SECOES = [["comigo", "Comigo, para entregar"], ["devolver", "Comigo, para devolver"], ["rua", "Com o motorista"], ["problema", "Não entregues e parciais"], ["entregue", "Entregues hoje"], ["espera", "Aguardando caminhão"]];
async function telaVendedor() {
  const vez = telaVendedor.vez = (telaVendedor.vez || 0) + 1;
  let pacote = null, offline = !navigator.onLine;
  if (!offline) try { await enviarFila(true); pacote = await baixarVendedor(); } catch (e) { console.warn(e); if (e.code) throw e; offline = true; }
  if (vez !== telaVendedor.vez || aba !== "hoje") return;
  if (offline) try { pacote = JSON.parse(localStorage.getItem(VD_CACHE()) || "null"); } catch {}
  if (!pacote) { tela.innerHTML = `<h1>Acompanhar entregas</h1><p class="vazio">Sem internet e nada guardado neste aparelho ainda. Abra o app uma vez com sinal.</p>`; return; }
  const hj = hoje(), diaDe = s => s ? new Date(s).toLocaleDateString("sv", { timeZone: "America/Sao_Paulo" }) : "";
  const grupos = new Map();
  for (const e of aplicarFilaVendedor(pacote.entregas)) { const s = secaoVendedor(e);
    if (["entregue", "problema"].includes(s) && e.cargas?.data !== hj && diaDe(e.marcado_em) !== hj) continue; // os outros dias ficam no Histórico
    const k = [s, e.carga_id, e.cliente_id || "n" + e.id, e.retirada_por || "", s === "problema" ? e.status + (e.devolucao_com || "") : ""].join("|");
    if (!grupos.has(k)) grupos.set(k, { s, k, c: e.clientes || {}, carga: pacote.cargas[e.carga_id], l: [] }); grupos.get(k).l.push(e); }
  const gs = [...grupos.values()], de = s => gs.filter(g => g.s === s), nFila = lerFila().filter(x => x.por === eu.id).length;
  const rotas = Object.entries(pacote.cargas).filter(([, c]) => c.data === hj || c.data < hj && c.paradas.some(p => p.minha && ["pendente", "retornar", "com_vendedor"].includes(p.status))).sort((a, b) => !!b[1].saiu_em - !!a[1].saiu_em || b[1].data.localeCompare(a[1].data) || (a[1].placa || "").localeCompare(b[1].placa || ""));
  VD.abertas ||= new Set(innerWidth >= 1000 ? rotas.map(r => r[0]) : []); VD.grupos = grupos;
  const mostra = VD_SECOES.filter(([s]) => (!VD.sit || VD.sit === s) && de(s).length);
  const html = `<h1>Acompanhar entregas</h1>
    <p class="sub">Só os seus clientes. ${offline ? "Sem internet: lista guardada" : "Atualizado"} em ${horaBR(pacote.em)}.${nFila ? ` <b>${plural(nFila, "registro aguardando", "registros aguardando")} sinal.</b>` : ""}</p>
    <div class="resumo">${VD_SECOES.filter(([s]) => s !== "devolver" || de(s).length).map(([s, n]) => `<button class="rbox ${s === "problema" ? "nao" : ""} ${VD.sit === s ? "ativo" : ""}" data-vs="${s}" aria-pressed="${VD.sit === s}"><b>${de(s).length}</b>${n.toLowerCase()}</button>`).join("")}</div>
    <div class="vd-corpo"><div>${mostra.map(([s, n]) => `<section><h2>${n}</h2><div class="lista-ent">${de(s).map(cartaoVendedor).join("")}</div></section>`).join("") || `<p class="vazio">${VD.sit ? "Nada nesta situação agora." : "Nenhuma entrega dos seus clientes hoje. As anteriores estão em Histórico."}</p>`}</div>
    ${rotas.length ? `<aside><h2>Rota do motorista</h2>${rotas.map(([id, c]) => rotaVendedor(id, c)).join("")}</aside>` : ""}</div>`;
  if ($("#vd") && VD.html === html.replace(/em \d\d\/\d\d,? \d\d:\d\d\./, "")) { $("#vd .sub").innerHTML = html.match(/<p class="sub">([\s\S]*?)<\/p>/)[1]; return; } // nada mudou: não mexe no que a pessoa está lendo
  VD.html = html.replace(/em \d\d\/\d\d,? \d\d:\d\d\./, "");
  tela.innerHTML = `<div id="vd">${html}</div>`;
  tela.querySelectorAll("[data-vs]").forEach(b => b.addEventListener("click", () => { VD.sit = VD.sit === b.dataset.vs ? "" : b.dataset.vs; desenhar(); }));
  tela.querySelectorAll("details[data-rota]").forEach(d => d.addEventListener("toggle", () => VD.abertas[d.open ? "add" : "delete"](d.dataset.rota)));
  tela.querySelectorAll("[data-vac]").forEach(b => b.addEventListener("click", () => acaoVendedor(b.dataset.vac, VD.grupos.get(b.dataset.g))));
  tela.querySelectorAll("[data-vver]").forEach(b => b.addEventListener("click", () => { const e = VD.grupos.get(b.dataset.g).l.find(x => String(x.id) === b.dataset.vver);
    detalheEntrega({ ...e, sit: e.carga_id ? sitEntrega(e) : "aguardando" }, { aguardando: "Aguardando caminhão", ...NOME_STATUS, pendente: "Na rota" }).catch(() => { fecharModal(); toast("Sem internet para abrir os detalhes."); }); }));
}
const ABERTA = p => p.status === "pendente" || p.status === "retornar";
function cartaoVendedor(g) {
  const { c, carga, l } = g, s = g.s === "devolver" ? "problema" : g.s, e = l[0], bt = (a, n, cls = "") => `<button class="bt ${cls}" data-vac="${a}" data-g="${esc(g.k)}">${n}</button>`;
  const ps = carga?.paradas || [], i = ps.findIndex(p => p.minha && p.cliente_id === e.cliente_id), antes = ps.slice(0, Math.max(i, 0)).filter(ABERTA).length;
  const mot = carga ? `${esc(carga.motorista || "motorista a definir")}${carga.placa ? " · " + esc(carga.placa) : ""}` : "";
  const txt = { comigo: `Retirada em ${horaBR(e.retirada_em)} com ${mot}.`,
    rua: e.retirada_em ? `Está com ${esc(e.retirada_nome || "outro vendedor")} desde ${horaBR(e.retirada_em)}.` : `${mot}<br>${carga?.saiu_em ? `Saiu ${horaBR(carga.saiu_em)}. ${e.status === "retornar" ? "O motorista vai voltar a passar." : i < 0 ? "" : antes ? `Faltam ${plural(antes, "parada", "paradas")} antes desta.` : "É a próxima parada."}` : `Ainda não registrou a saída.${i < 0 ? "" : ` Parada ${i + 1} de ${ps.length}.`}`}`,
    problema: `${horaBR(e.marcado_em)} · ${mot}${e.motivos ? `<br>Motivo: <b>${esc(e.motivos.descricao)}</b>` : ""}${e.observacao ? `<br>${esc(e.observacao)}` : ""}${e.status === "parcial" ? l.filter(x => x.devolucao?.length).map(x => `<br>${esc(textoDevolucao(x))}`).join("") : ""}${e.devolucao_com ? `<br><b>${esc(devolucaoCom(e))}.</b>` : ""}`,
    entregue: `${horaBR(e.marcado_em)} · ${e.retirada_em ? "entregue por " + esc(e.retirada_nome || "vendedor") : mot}${e.observacao ? `<br>${esc(e.observacao)}` : ""}`,
    espera: carga ? `Carga de ${dataBR(carga.data)} · ${mot}` : `${e.nota_k2 ? "Nota emitida" : "Pedido na empresa"}, ainda sem caminhão definido. A retirada abre quando ele entrar numa carga.` }[s];
  return `<div class="cartao ent ${s === "comigo" ? "com_vendedor" : s === "espera" ? "" : sitEntrega(e)}">
    <h3>${esc(c.nome || "Cliente")}</h3><div class="end">${esc(s === "comigo" ? enderecoTexto(c) : [c.bairro, c.cidade].filter(Boolean).join(" · "))}</div>
    <p>${txt}</p>
    <p class="notas">${l.map(x => `<button class="link" data-vver="${x.id}" data-g="${esc(g.k)}">${x.empresas?.sigla ? esc(x.empresas.sigla) + " " : ""}${esc(docEnt(x))}</button>`).join(" ")} ${brl(l.reduce((t, x) => t + Number(x.valor || 0), 0))}</p>
    ${l.some(x => x._naFila) ? `<p class="pequeno">Guardado neste aparelho: vai ser enviado quando tiver sinal.</p>` : ""}
    ${s === "comigo" ? `<div class="fila">${bt("entregar", "Entreguei ao cliente", "ok")}${bt("recusa", "Cliente recusou", "nao")}</div>${CONFIG.etapas ? `<p class="pequeno" style="margin:6px 0"><button class="link" data-vac="parcial" data-g="${esc(g.k)}">Entregou só uma parte?</button></p>` : ""}<button class="link" data-vac="desfazer" data-g="${esc(g.k)}">Desfazer retirada</button>` : ""}
    ${s === "problema" && e.devolucao_com === "vendedor" && e.retirada_por === eu.id ? bt("devolveu", "Devolvi a mercadoria") : ""}
    ${s === "rua" && !e.retirada_em ? bt("retirar", "Retirei com o motorista") : ""}
    ${(s === "entregue" || s === "problema") && e.marcado_por === eu.id && e.retirada_por === eu.id && Date.now() - Date.parse(e.marcado_em) < 864e5 ? `<button class="link" data-vac="desfazer" data-g="${esc(g.k)}">Marquei errado</button>` : ""}</div>`;
}
function rotaVendedor(id, c) {
  const ps = c.paradas || [], ab = ps.filter(ABERTA).length, prox = c.saiu_em ? ps.findIndex(p => p.status === "pendente") : -1;
  return `<details class="cartao" data-rota="${id}" ${VD.abertas.has(id) ? "open" : ""}><summary><b>${esc(c.motorista || "Motorista a definir")}${c.placa ? " · " + esc(c.placa) : ""}</b>
    <span class="pequeno">${esc(c.regiao || "")}${c.data !== hoje() ? " · " + dataBR(c.data) : ""} · ${c.saiu_em ? "saiu " + horaBR(c.saiu_em) : "ainda não saiu"} · ${ps.length - ab} de ${plural(ps.length, "parada resolvida", "paradas resolvidas")}</span></summary>
    <ol class="vd-rota">${ps.map((p, i) => `<li class="${p.minha ? "minha" : ""}"><span><b>${esc(p.cliente)}</b>${p.minha ? ` <span class="pequeno">seu cliente</span>` : ""}<br><span class="pequeno">${esc(p.cidade || "")}${p.em && !ABERTA(p) && p.status !== "com_vendedor" ? " · " + horaBR(p.em) : ""}</span></span><span class="selo ${p.status}">${i === prox ? "Próxima" : NOME_STATUS[p.status]}</span></li>`).join("")}</ol></details>`;
}
function acaoVendedor(acao, g) {
  if (!g) return;
  const { c, l } = g, varias = l.length > 1 && acao !== "parcial", falha = acao === "recusa" || acao === "parcial";
  const tit = { retirar: "Retirar com o motorista", entregar: "Entrega ao cliente", recusa: "Cliente recusou", parcial: "Entrega parcial", devolveu: "Devolver a mercadoria", desfazer: g.s !== "comigo" ? "Corrigir o registro" : "Desfazer a retirada" }[acao];
  const txt = { retirar: "Confira a mercadoria antes de confirmar. A partir daí ela fica com você e sai da rota do motorista.", entregar: "Confirme só depois de deixar a mercadoria com o cliente.", recusa: "Volta a nota inteira. A logística recebe o aviso na hora.", parcial: "Informe o que não ficou com o cliente. A logística recebe o aviso na hora.", devolveu: "Registre quando a mercadoria sair da sua mão.", desfazer: g.s !== "comigo" ? "A entrega volta a ficar como “Comigo, para entregar”." : "Use se a mercadoria voltou para o motorista. A parada volta para a rota dele." }[acao];
  abrirModal(`<h2>${tit}</h2><p><b>${esc(c.nome || "")}</b><br><span class="pequeno">${esc(enderecoTexto(c))}</span></p><p>${txt}</p>
    <form id="f-vd">${acao === "parcial" ? blocoItensDev({ entregas: l }) : l.map(e => `<fieldset class="devol"><legend>${varias ? `<label class="chk" style="margin:0"><input type="checkbox" data-nv="${e.id}" checked> ` : ""}${e.empresas?.sigla ? esc(e.empresas.sigla) + " " : ""}${esc(docEnt(e))}${varias ? "</label>" : ""}</legend>
      ${acao === "retirar" && !temNota(e) ? `<p class="pequeno alerta"><b>Ainda sem nota.</b> Confira com a logística antes de levar.</p>` : ""}
      ${(e.entrega_itens || []).sort((a, b) => a.n_item - b.n_item).map(it => `<div class="dv-linha"><span>${esc(it.descricao)}</span><b style="white-space:nowrap;flex:none">${esc(qtdTxt(Number(it.quantidade || 0), it.unidade))}</b></div>`).join("") || `<p class="pequeno">Sem a lista de itens.</p>`}</fieldset>`).join("")}
    ${acao === "entregar" ? `<label for="vd-rec">Quem recebeu (opcional)</label><input id="vd-rec" maxlength="80" autocomplete="off">` : ""}
    ${falha ? `<label for="vd-mot">Motivo</label><select id="vd-mot" required><option value="">Escolha…</option>${motivos.map(m => `<option value="${m.id}">${esc(m.descricao)}</option>`).join("")}</select>
      <label for="vd-obs">Observação</label><textarea id="vd-obs"></textarea>
      <label for="vd-foto">Foto <span id="vd-fobr">(opcional)</span></label><input id="vd-foto" type="file" accept="image/*" capture="environment"><div class="prev" id="vd-prev"></div>${blocoSemFoto("vd-sem")}` : ""}
    ${falha || acao === "devolveu" ? `<fieldset class="devol"><legend>Com quem ficou a mercadoria?</legend>${[["vendedor", "Comigo, vou devolver depois"], ["motorista", "Devolvi ao motorista"], ["empresa", "Deixei na empresa"]].filter(([k]) => falha || k !== "vendedor").map(([k, n]) => `<label class="chk"><input type="radio" name="vd-com" value="${k}" required> ${n}</label>`).join("")}</fieldset>` : ""}
    <p class="erro" id="vd-msg" role="alert"></p>
    <div class="fila"><button class="bt sec" type="button" id="vd-c">Cancelar</button><button class="bt ${{ entregar: "ok", recusa: "nao", parcial: "par" }[acao] || ""}">${{ retirar: "Confirmar retirada", entregar: "Confirmar entrega", recusa: "Registrar recusa", parcial: "Registrar parcial", devolveu: "Confirmar devolução", desfazer: "Desfazer" }[acao]}</button></div></form>`);
  $("#vd-c").addEventListener("click", fecharModal);
  let foto = null; const exige = () => acao === "recusa" && exigeFoto(motivos.find(m => m.id === Number($("#vd-mot")?.value)));
  const rotFoto = () => avisarFoto("vd-fobr", "vd-sem", exige(), foto); if (falha) rotFoto();
  document.querySelectorAll("#f-vd [data-tudo]").forEach(b => b.addEventListener("click", () => { const i = document.querySelector(`#f-vd [data-dv="${b.dataset.tudo}"]`); i.value = i.max; }));
  $("#vd-mot")?.addEventListener("change", rotFoto);
  $("#vd-foto")?.addEventListener("change", async ev => { const a = ev.target.files[0]; foto = null; $("#vd-prev").textContent = a ? "Preparando a foto…" : ""; if (!a) return;
    try { foto = await reduzirFoto(a); if ($("#vd-prev")) $("#vd-prev").innerHTML = `<img alt="Foto anexada" src="${foto}">`; } catch { if ($("#vd-prev")) $("#vd-prev").textContent = "Não consegui ler esta foto. Tire outra."; }
    if ($("#vd-fobr")) rotFoto(); });
  $("#f-vd").addEventListener("submit", async ev => { ev.preventDefault();
    const ids = varias ? [...document.querySelectorAll("#f-vd [data-nv]")].filter(x => x.checked).map(x => Number(x.dataset.nv)) : acao === "parcial" ? l.map(e => e.id) : [l[0].id];
    if (!ids.length) { $("#vd-msg").textContent = "Marque pelo menos uma nota."; return; }
    const semFoto = porqueSemFoto("vd-sem", foto);
    if (exige() && !foto && !semFoto) { $("#vd-msg").textContent = pedeFoto(); return; }
    const itens = {}, st = {};
    if (acao === "parcial") {
      document.querySelectorAll("#f-vd [data-dv]").forEach(i => { const v = Number(i.value); if (v > 0) { const [id, n] = i.dataset.dv.split("|"); (itens[id] ||= []).push({ n: Number(n), qtd: v }); } });
      for (const e of l) st[e.id] = e.entrega_itens?.length ? sitParcial(e, itens[e.id] || []) : "parcial";
      const sts = Object.values(st), erro = sts.every(x => x === "entregue") ? "Marque o que voltou." : sts.every(x => x === "nao_entregue") ? "Voltou tudo: cancele e use Cliente recusou."
        : l.some(e => !e.entrega_itens?.length) && !$("#vd-obs").value.trim() ? "Nota sem a lista de itens: escreva na observação o que voltou." : "";
      if (erro) { $("#vd-msg").textContent = erro; return; } }
    const b = ev.submitter || $("#f-vd .bt:last-child"); b.disabled = true; b.textContent = "Salvando…";
    const item = { tipo: "vendedor_" + acao, por: eu.id, ids, em: new Date().toISOString(), recebeu: $("#vd-rec")?.value.trim() || null,
      ...(acao === "parcial" ? { itens, st } : {}), ...(falha ? { motivo_id: Number($("#vd-mot").value), obs: obsSemFoto(semFoto, $("#vd-obs").value.trim()), foto } : {}), com: document.querySelector("#f-vd [name=vd-com]:checked")?.value || null };
    const f = lerFila(); f.push(item); gravarFila(f); recusada = null;
    const naFila = () => lerFila().some(x => x.por === eu.id && x.em === item.em);
    await enviarFila(true); if (naFila()) await enviarFila(true); // a primeira pode ter pegado um envio que já estava em curso
    fecharModal();
    if (naFila()) toast("Sem sinal: ficou guardado neste aparelho e vai ser enviado sozinho.", 6000);
    else if (recusada?.em !== item.em) toast({ retirar: "Retirada registrada. A mercadoria está com você.", entregar: "Entrega registrada.", recusa: "Recusa registrada. A logística foi avisada.", parcial: "Entrega parcial registrada. A logística foi avisada.", devolveu: "Devolução registrada.", desfazer: "Desfeito." }[acao]);
    desenhar(); });
}
setInterval(() => { if (eu?.papel === "vendedor" && aba === "hoje" && $("#modal").hidden && !document.hidden) desenhar(); }, 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && eu?.papel === "vendedor" && aba === "hoje" && $("#modal").hidden) desenhar(); });

// ---------- Vendedor: entregas dos meus clientes (só consulta) ----------
async function telaClientesVendedor() {
  const st = telaClientesVendedor.f || (telaClientesVendedor.f = { de: addDias(hoje(), -15), ate: hoje(), sit: "", emp: "", busca: "" });
  const { data } = await sb.from("entregas").select("*, clientes(nome,cidade,uf,bairro,endereco,cnpj), cargas(data,placa), empresas(nome,sigla), motivos(descricao)")
    .or(`and(emissao.gte.${st.de},emissao.lte.${st.ate}),and(emissao.is.null,pedido_em.gte.${st.de},pedido_em.lt.${addDias(st.ate, 1)})`).order("emissao", { ascending: false }).limit(1000);
  const todas = (data || []).map(e => ({ ...e, sit: !e.carga_id ? "aguardando" : sitEntrega(e) }));
  const NOME_SIT = { aguardando: "Aguardando caminhão", ...NOME_STATUS, pendente: "Na rota" };
  const b = st.busca.trim().toLowerCase();
  const l = todas.filter(e => (!st.emp || String(e.empresa_id) === st.emp) && (!b || (e.clientes?.nome || "").toLowerCase().includes(b) || docEnt(e).toLowerCase().includes(b))
    && (!st.sit || (st.sit === "problema" ? ["nao_entregue", "parcial", "retornar"].includes(e.sit) : e.sit === st.sit)));
  const cont = s => todas.filter(e => e.sit === s).length;
  const probl = todas.filter(e => ["nao_entregue", "parcial", "retornar"].includes(e.sit)).length;
  const emps = empresas.filter(x => minhasEmpresas.includes(x.id));
  tela.innerHTML = `<h1>Entregas dos meus clientes</h1>
    <p class="sub">Só consulta. Notas emitidas de ${dataBR(st.de)} a ${dataBR(st.ate)}.</p>
    <div class="resumo">
      <button class="rbox ${st.sit === "entregue" ? "ativo" : ""}" data-sit="entregue"><b>${cont("entregue")}</b>entregues</button>
      <button class="rbox nao ${st.sit === "problema" ? "ativo" : ""}" data-sit="problema"><b>${probl}</b>com problema</button>
      <button class="rbox ${st.sit === "pendente" ? "ativo" : ""}" data-sit="pendente"><b>${cont("pendente")}</b>na rota</button>
      <button class="rbox ${st.sit === "aguardando" ? "ativo" : ""}" data-sit="aguardando"><b>${cont("aguardando")}</b>aguardando caminhão</button>
    </div>
    <div class="cartao"><div class="fila" style="flex-wrap:wrap">
      <div><label for="v-de">Emissão de</label><input type="date" id="v-de" value="${st.de}"></div>
      <div><label for="v-ate">até</label><input type="date" id="v-ate" value="${st.ate}"></div>
      <div><label for="v-sit">Situação</label><select id="v-sit"><option value="">Todas</option><option value="problema" ${st.sit === "problema" ? "selected" : ""}>Com problema</option>${["entregue", "nao_entregue", "parcial", "retornar", "pendente", "com_vendedor", "aguardando"].map(s => `<option value="${s}" ${st.sit === s ? "selected" : ""}>${NOME_SIT[s]}</option>`).join("")}</select></div>
      ${emps.length > 1 ? `<div><label for="v-emp">Empresa</label><select id="v-emp"><option value="">Todas</option>${emps.map(x => `<option value="${x.id}" ${String(x.id) === st.emp ? "selected" : ""}>${esc(sigla(x))}</option>`).join("")}</select></div>` : ""}
      <div style="flex:2 1 12em"><label for="v-busca">Cliente ou NF</label><input id="v-busca" type="search" value="${esc(st.busca)}" placeholder="buscar"></div>
    </div></div>
    <div class="lista-ent">${l.map((e, i) => `<button class="cartao ent ${e.sit}" data-ver="${i}">
      <div class="fila" style="align-items:flex-start"><div style="flex:3;text-align:left"><b>${esc(e.clientes?.nome)}</b><div class="pequeno">${esc(e.clientes?.cidade || "")}/${esc(e.clientes?.uf || "")} · ${esc(sigla(e.empresas))} ${esc(docEnt(e))} · ${e.emissao ? "emitida " + dataBR(e.emissao) : "pedido de " + dataBR(diaDoc(e))}</div>
      <div class="pequeno">${e.carga_id ? `Viagem ${dataBR(e.cargas?.data)}${e.marcado_em ? " · marcado " + horaBR(e.marcado_em) : ""}` : "Ainda não foi para carga"}${e.motivos ? " · " + esc(e.motivos.descricao) : ""}</div></div>
      <div style="flex:1;text-align:right"><span class="selo ${e.sit}">${NOME_SIT[e.sit]}</span><div><b>${brl(e.valor)}</b></div></div></div></button>`).join("") || `<p class="vazio">Nenhuma nota com esses filtros.</p>`}</div>`;
  const f = (id, k) => $(id)?.addEventListener("change", ev => { st[k] = ev.target.value; desenhar(); });
  f("#v-de", "de"); f("#v-ate", "ate"); f("#v-sit", "sit"); f("#v-emp", "emp"); f("#v-busca", "busca");
  tela.querySelectorAll("[data-sit]").forEach(x => x.addEventListener("click", () => { st.sit = st.sit === x.dataset.sit ? "" : x.dataset.sit; desenhar(); }));
  tela.querySelectorAll("[data-ver]").forEach(x => x.addEventListener("click", () => detalheEntrega(l[Number(x.dataset.ver)], NOME_SIT)));
}
async function detalheEntrega(e, NOME_SIT) {
  abrirModal(`<p class="carregando">Carregando…</p>`);
  const [{ data: evs }, { data: itens }, foto] = await Promise.all([
    sb.from("entrega_eventos").select("status,motivo_id,observacao,marcado_em,latitude,longitude,peso_devolvido_kg").eq("entrega_id", e.id).order("registrado_em"),
    sb.from("entrega_itens").select("codigo,descricao,unidade,quantidade,valor").eq("entrega_id", e.id).order("n_item"),
    urlFoto(e.foto_path)]);
  const c = e.clientes || {};
  const nomeMot = id => motivos.find(m => m.id === id)?.descricao || "";
  abrirModal(`<h2>${esc(c.nome)}</h2>
    <p class="pequeno">${esc(enderecoTexto(c))}${c.cnpj ? " · " + esc(c.cnpj) : ""}</p>
    <p><span class="selo ${e.sit}">${NOME_SIT[e.sit]}</span> ${esc(e.empresas?.nome || "")} · ${esc(docEnt(e))} · ${brl(e.valor)}</p>
    <p class="pequeno">${e.emissao ? "Emitida " + dataBR(e.emissao) : "Pedido de " + dataBR(diaDoc(e)) + (temNota(e) ? ", já faturado" : ", ainda sem nota")} · ${e.carga_id ? `viagem ${dataBR(e.cargas?.data)}` : "ainda sem caminhão"}${e.marcado_em ? ` · marcado ${horaBR(e.marcado_em)}` : ""}</p>
    ${e.motivos || e.observacao ? `<p>Motivo: <b>${esc(e.motivos?.descricao || "não informado")}</b>${e.observacao ? `<br>${esc(e.observacao)}` : ""}${e.devolucao_com ? `<br><b>${esc(devolucaoCom(e))}</b>` : ""}</p>` : ""}
    ${e.devolucao?.length ? `<h3>O que voltou</h3><div class="scroll"><table><thead><tr><th>Produto</th><th class="v">Na nota</th><th class="v">Voltou</th><th class="v">Kg</th></tr></thead><tbody>${e.devolucao.map(x => `<tr><td>${esc(x.descricao || x.codigo)}</td><td class="v">${esc(qtdTxt(Number(x.qtd_nota), x.unidade))}</td><td class="v">${esc(qtdTxt(Number(x.qtd), x.unidade))}</td><td class="v">${x.kg == null ? "—" : num(x.kg, 1)}</td></tr>`).join("")}<tr><td colspan="3"><b>Total</b></td><td class="v"><b>${num(somaDev(e.devolucao), 1)}</b></td></tr></tbody></table></div>` : ""}
    ${foto ? `<img alt="Foto do local" style="width:100%;border-radius:12px" src="${foto}">` : ""}
    ${evs?.length ? `<h3>Histórico</h3><p class="pequeno">${evs.map(v => `${horaBR(v.marcado_em)}: <b>${NOME_STATUS[v.status] || NOME_EVENTO[v.status] || v.status}</b>${v.motivo_id ? " · " + esc(nomeMot(v.motivo_id)) : ""}${v.observacao ? " · " + esc(v.observacao) : ""}${v.peso_devolvido_kg != null ? " · voltaram " + num(Number(v.peso_devolvido_kg), 1) + " kg" : ""}${v.latitude ? ` · <a href="https://www.google.com/maps?q=${v.latitude},${v.longitude}" target="_blank" rel="noopener">local</a>` : ""}`).join("<br>")}</p>` : ""}
    ${itens?.length ? `<h3>Itens da nota</h3><div class="scroll"><table><tbody>${itens.map(x => `<tr><td>${esc(x.descricao)}<div class="pequeno">${esc(x.codigo)}</div></td><td class="v">${num(x.quantidade, x.quantidade % 1 ? 3 : 0)} ${esc(x.unidade)}</td><td class="v">${brl(x.valor)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <p><button class="bt sec" id="dx">Fechar</button></p>`);
  $("#dx").addEventListener("click", fecharModal);
}
function addDias(s, n) { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }

// ---------- Painel (gestores) ----------
async function telaPainel() {
  const st = telaPainel.f || (telaPainel.f = { de: addDias(hoje(), -7), ate: hoje(), empresa: "", uf: "", cidade: "" });
  let q = sb.from("entregas").select("*, clientes(nome,cidade,uf,bairro), cargas!inner(data,placa,motorista_id), empresas(nome), motivos(descricao)").gte("cargas.data", st.de).lte("cargas.data", st.ate).limit(2000);
  if (st.empresa) q = q.eq("empresa_id", st.empresa);
  const [{ data }, { data: pessoas }] = await Promise.all([q, sb.from("pessoas").select("id,nome,papel")]);
  let l = data || [];
  const nomeP = id => pessoas?.find(p => p.id === id)?.nome || "—";
  const ufs = [...new Set(l.map(e => e.clientes?.uf).filter(Boolean))].sort();
  if (st.uf) l = l.filter(e => e.clientes?.uf === st.uf);
  const cidades = [...new Set(l.map(e => e.clientes?.cidade).filter(Boolean))].sort();
  if (st.cidade) l = l.filter(e => e.clientes?.cidade === st.cidade);
  const cont = s => l.filter(e => e.status === s).length;
  const total = l.length, ent = cont("entregue"), nao = cont("nao_entregue"), par = cont("parcial"), pen = cont("pendente");
  const valorNao = l.filter(e => e.status === "nao_entregue").reduce((s, e) => s + Number(e.valor || 0), 0);
  const porCarga = new Map();
  for (const e of l) { const k = e.carga_id; if (!porCarga.has(k)) porCarga.set(k, { c: e.cargas, l: [] }); porCarga.get(k).l.push(e); }
  const motivosCont = {}; l.filter(e => e.status !== "entregue" && e.motivos).forEach(e => motivosCont[e.motivos.descricao] = (motivosCont[e.motivos.descricao] || 0) + 1);
  const falhas = l.filter(e => e.status === "nao_entregue" || e.status === "parcial").sort((a, b) => (b.marcado_em || "").localeCompare(a.marcado_em || ""));
  const ids = falhas.map(e => e.id);
  const { data: acoes } = ids.length ? await sb.from("acoes_vendedor").select("entrega_id,tipo,nova_data,criado_em").in("entrega_id", ids) : { data: [] };
  const opt = (v, arr, nome) => `<option value="">${nome}</option>` + arr.map(x => `<option ${String(x[0]) === String(v) ? "selected" : ""} value="${esc(x[0])}">${esc(x[1])}</option>`).join("");
  tela.innerHTML = `<h1>${total ? `${Math.round(ent / total * 100)}% entregue` : "Painel de entregas"}</h1>
    <p class="sub">${dataBR(st.de)} a ${dataBR(st.ate)}${nao ? ` · ${nao} não entregue(s), ${brl(valorNao)} em notas` : ""}</p>
    <div class="fila">
      <input type="date" id="p-de" value="${st.de}" aria-label="De"><input type="date" id="p-ate" value="${st.ate}" aria-label="Até">
      <select id="p-emp">${opt(st.empresa, empresas.filter(x => minhasEmpresas.includes(x.id)).map(x => [x.id, x.nome]), "Todas as empresas")}</select>
      <select id="p-uf">${opt(st.uf, ufs.map(u => [u, u]), "Todas as UFs")}</select>
      <select id="p-cid">${opt(st.cidade, cidades.map(c => [c, c]), "Todas as cidades")}</select>
    </div>
    <div class="numeros"><div><b>${total}</b><span>notas</span></div><div><b style="color:var(--ok)">${ent}</b><span>entregues</span></div><div><b style="color:var(--nao)">${nao}</b><span>não entregues</span></div><div><b style="color:var(--par)">${par}</b><span>parciais</span></div><div><b>${pen}</b><span>pendentes</span></div></div>
    <section id="p-sem"></section>
    <h2>Por viagem</h2>
    ${[...porCarga.values()].sort((a, b) => b.c.data.localeCompare(a.c.data)).map(({ c, l: le }) => { const n = le.length, k = s => le.filter(e => e.status === s).length; return `<div class="cartao"><b>${dataBR(c.data)} · ${esc(c.placa || "")}</b> · ${esc(nomeP(c.motorista_id))} <span class="pequeno">· ${n} notas</span>
      <div class="barra"><i style="width:${k("entregue") / n * 100}%;background:var(--ok)"></i><i style="width:${k("parcial") / n * 100}%;background:var(--par)"></i><i style="width:${k("nao_entregue") / n * 100}%;background:var(--nao)"></i></div>
      <span class="pequeno">${k("entregue")} entregues · ${k("parcial")} parciais · ${k("nao_entregue")} não entregues${k("retornar") ? ` · ${k("retornar")} para retornar` : ""} · ${k("pendente")} pendentes${le.some(comVendedor) ? ` (${le.filter(comVendedor).length} com o vendedor)` : ""}</span></div>`; }).join("") || `<p class="vazio">Nenhuma viagem no período.</p>`}
    ${Object.keys(motivosCont).length ? `<h2>Motivos</h2>${Object.entries(motivosCont).sort((a, b) => b[1] - a[1]).map(([m, n]) => `<div class="fila"><span style="flex:2">${esc(m)}</span><span style="flex:3"><span class="barra" style="display:block"><i style="width:${n / Math.max(...Object.values(motivosCont)) * 100}%;background:var(--nao)"></i></span></span><b style="flex:0 0 30px">${n}</b></div>`).join("")}` : ""}
    <h2>Não entregues e parciais</h2>
    <div class="scroll"><table><thead><tr><th>Quando</th><th>Cliente</th><th>NF</th><th>Motivo</th><th class="esconde-cel">Vendedor agiu?</th><th class="v">Valor</th></tr></thead><tbody>
    ${falhas.map(e => { const ac = (acoes || []).filter(a => a.entrega_id === e.id); return `<tr><td>${horaBR(e.marcado_em)}</td><td>${esc(e.clientes?.nome)}<div class="pequeno">${esc(e.empresas?.nome)} · ${esc(e.clientes?.cidade || "")}</div></td><td>${esc(docCurto(e))}</td><td><span class="selo ${e.status}">${NOME_STATUS[e.status]}</span><div class="pequeno">${esc(e.motivos?.descricao || "")}${e.observacao ? " · " + esc(e.observacao) : ""}${e.devolucao?.length ? "<br>" + esc(textoDevolucao(e, true)) : ""}${e.devolucao_com ? "<br><b>" + esc(devolucaoCom(e)) + "</b>" : ""}</div>${e.foto_path ? `<button class="link" data-foto="${esc(e.foto_path)}">ver foto</button>` : ""}</td><td class="esconde-cel">${ac.length ? ac.map(a => NOME_ACAO[a.tipo] + (a.nova_data ? " " + dataBR(a.nova_data) : "")).join(", ") : `<span class="erro">ainda não</span>`}</td><td class="v">${brl(e.valor)}</td></tr>`; }).join("") || `<tr><td colspan="6" class="vazio">Nenhuma no período.</td></tr>`}
    </tbody></table></div>`;
  if (CONFIG.semFotoRevisao && eu.papel === "gestor") quadroSemFoto();
  const mud = (k, v) => { st[k] = v; if (k === "uf") st.cidade = ""; desenhar(); };
  $("#p-de").addEventListener("change", e => mud("de", e.target.value));
  $("#p-ate").addEventListener("change", e => mud("ate", e.target.value));
  $("#p-emp").addEventListener("change", e => mud("empresa", e.target.value));
  $("#p-uf").addEventListener("change", e => mud("uf", e.target.value));
  $("#p-cid").addEventListener("change", e => mud("cidade", e.target.value));
  tela.querySelectorAll("[data-foto]").forEach(b => b.addEventListener("click", async () => { const u = await urlFoto(b.dataset.foto); abrirModal(`<img alt="Foto do local" style="width:100%;border-radius:12px" src="${esc(u)}"><p><button class="bt sec" id="fx">Fechar</button></p>`); $("#fx").addEventListener("click", fecharModal); }));
}

// Não entregas e recusas sem foto: o gerente vê quem registrou, quantas vezes cada um usou a saída, e marca como revisada
async function quadroSemFoto(aberto) {
  const { data, error } = await sb.rpc("sem_foto_lista"), q = $("#p-sem"); if (!q) return;
  if (error) { console.warn(error); q.innerHTML = `<h2>Sem foto, para revisar</h2><p class="pequeno">Não consegui carregar esta lista. Abra o Painel de novo.</p>`; return; }
  const { pessoas, lista } = data, pend = lista.filter(x => !x.revisado_em), rev = lista.filter(x => x.revisado_em); if (!lista.length) { q.innerHTML = ""; return; }
  const linha = x => { const [pq, ...resto] = x.obs.replace("Sem foto: ", "").split("."), obs = resto.join(".").trim(); // "Sem foto: <porquê>.<observação>"
    return `<div class="cartao"><b>${esc(x.nome)}</b> <span class="pequeno">· ${esc(x.papel)} · ${horaBR(x.marcado_em)}</span>
      <p>${esc(x.cliente || "Cliente")}${x.cidade ? ` · ${esc(x.cidade)}` : ""}<br>Motivo: ${esc(x.motivo || "não informado")}<br>Sem foto porque <b>${esc(pq)}</b>${obs ? `<br><span class="pequeno">${esc(obs)}</span>` : ""}</p>
      ${x.revisado_em ? `<p class="pequeno">Revisada por ${esc(x.revisado_por || "gerente")} em ${horaBR(x.revisado_em)}. <button class="link" data-sf="${lista.indexOf(x)}">voltar para revisar</button></p>` : `<button class="bt sec" data-sf="${lista.indexOf(x)}">Marcar como revisada</button>`}</div>`; };
  q.innerHTML = `<h2>Sem foto, para revisar: ${pend.length}</h2>
    ${pessoas.length ? `<div class="scroll"><table><thead><tr><th>Quem registrou (últimos 30 dias)</th><th class="v">Sem foto</th><th class="v">Não entregas</th></tr></thead><tbody>${pessoas.map(p => `<tr><td>${esc(p.nome)}</td><td class="v"><b>${p.sem_foto}</b></td><td class="v">${p.total}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${pend.map(linha).join("") || `<p class="pequeno">Nada para revisar agora.</p>`}
    ${rev.length ? `<details ${aberto ? "open" : ""}><summary>${plural(rev.length, "revisada", "revisadas")}</summary>${rev.map(linha).join("")}</details>` : ""}`;
  q.querySelectorAll("[data-sf]").forEach(b => b.addEventListener("click", async () => { b.disabled = true; const x = lista[Number(b.dataset.sf)];
    const { error: er } = await sb.rpc("sem_foto_revisar", { p_por: x.por, p_marcado_em: x.marcado_em, p_revisada: !x.revisado_em });
    if (er) { b.disabled = false; toast("Não gravou: " + er.message); return; }
    quadroSemFoto(!!q.querySelector("details[open]")); }));
}

// ---------- Romaneio de carga (gestores) ----------
const num = (v, d = 0) => Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
// Fila de Montar carga: o banco transforma pedidos do Velis e notas da Santa Massa em entregas (fila_atualizar). O XML fica de reserva.
const FILA_PED = { em: 0, erro: null, info: null, leu: 0 };
async function atualizarFila(forcar) {
  if (!forcar && Date.now() - FILA_PED.em < 60000) return;
  FILA_PED.em = Date.now();
  try { const r = await comPrazo(sb.rpc("fila_atualizar"), 20000); if (r.error) throw r.error; FILA_PED.info = r.data; FILA_PED.erro = null; }
  catch (e) { console.warn(e); FILA_PED.erro = e; FILA_PED.em = 0; }
}
async function lerVelisParaFila() { // leitura no servidor, no máximo uma a cada 4 min; avisa se chegou coisa nova, sem mexer no que está marcado
  if (Date.now() - FILA_PED.leu < 60000 || !navigator.onLine) return; FILA_PED.leu = Date.now();
  try { const { data, error } = await sb.functions.invoke("pedidos-velis", { body: { auto: true } }); if (error || !data || data.recente || !data.lidos) return;
    await atualizarFila(true); if (aba === "montar" && $("#m-novos")) $("#m-novos").hidden = false; } catch (e) { console.warn(e); }
}
function avisosRomaneio(l, carga) {
  const pend = l.filter(e => e.status === "pendente"), sem = pend.filter(e => !temNota(e)), av = l.filter(e => e.aviso);
  const outra = carga.placa ? pend.filter(e => e.empresa_id === 1 && temNota(e) && e.placa_nota !== carga.placa && (e.placa_nota || e.velis_pedido_id)) : [];
  return `${sem.length ? `<p class="alerta">${plural(sem.length, "pedido", "pedidos")} desta carga ainda sem nota: ${sem.map(e => esc(docCurto(e).replace("pedido ", ""))).join(", ")}. ${carga.placa ? `Em <b>Pode faturar</b> já aparece a placa ${esc(carga.placa)}.` : `Escolha o veículo: a placa vai na nota.`}</p>` : ""}
    ${outra.length ? `<p class="alerta"><b>Placa diferente da nota.</b> A carga está com ${esc(carga.placa)}, mas ${outra.map(e => `${e.nota_k2 ? "a NF " + esc(e.nota_k2) : "a nota do " + esc(docEnt(e))} saiu ${e.placa_nota ? "com " + esc(e.placa_nota) : "sem placa"}`).join(", ")}. Confira antes do MDF-e.</p>` : ""}
    ${av.map(e => `<p class="alerta"><b>${esc(e.clientes?.nome || "")}, ${esc(docEnt(e))}:</b> ${esc(e.aviso)}${e.aviso.startsWith("Este pedido saiu") ? "" : ` <button class="link sem-impr" data-visto="${e.id}">já conferi</button>`}</p>`).join("")}`;
}
async function telaRomaneio() {
  await atualizarFila();
  const st = telaRomaneio.f || (telaRomaneio.f = { carga: null });
  const [{ data: cargas }, { data: pessoas }] = await Promise.all([
    sb.from("cargas").select("*").gte("data", addDias(hoje(), -30)).order("data", { ascending: false }).order("id", { ascending: false }),
    sb.from("pessoas").select("id,nome,papel,ativo")]);
  const { data: veiculos } = await sb.from("veiculos").select("placa,descricao,capacidade_kg,em_manutencao").eq("ativo", true).order("placa");
  const nomeP = id => pessoas?.find(x => x.id === id)?.nome || "sem motorista";
  if (!cargas?.length) {
    tela.innerHTML = `<h1>Romaneio de carga</h1><p class="vazio">Nenhuma carga nos últimos 30 dias. Monte uma em <b>Montar carga</b>.</p>`; return;
  }
  const futuras = cargas.filter(c => c.data >= hoje());
  const carga = cargas.find(c => c.id === st.carga) || futuras[futuras.length - 1] || cargas[0]; st.carga = carga.id;
  const [{ data: ents }, varS, { data: evs }] = await Promise.all([sb.from("entregas").select("*, clientes(*), empresas(codigo,nome,sigla), entrega_itens(*)").eq("carga_id", carga.id).order("ordem"), mapaVariavel(),
    sb.from("carga_eventos").select("tipo,em,pessoa_id").eq("carga_id", carga.id).order("em")]);
  const situ = CONFIG.etapas ? (await rpcDados("carga_situacao", { p_ids: [carga.id] }))[carga.id] : null;
  const mudOrdem = (evs || []).filter(x => x.tipo === "ordem");
  const l = ents || [];
  const paradas = agruparParadas(l);
  const emps = [...new Map(l.map(e => [e.empresa_id, e.empresas])).entries()].sort((a, b) => a[0] - b[0]);
  const soma = (arr, k) => arr.reduce((t, e) => t + Number(e[k] || 0), 0);
  const vol = arr => arr.some(e => e.volumes != null) ? num(soma(arr, "volumes")) : "—"; // pedido sem nota ainda não tem volumes
  const itens = new Map();
  for (const e of l) for (const it of e.entrega_itens || []) {
    const k = e.empresa_id + "|" + it.codigo + "|" + it.unidade;
    if (!itens.has(k)) itens.set(k, { emp: e.empresas?.nome, codigo: it.codigo, descricao: embNota(it.descricao).base, unidade: it.unidade, q: 0, v: 0, kg: 0, sem: 0, orig: new Set(), vari: varS.has(e.empresa_id + "|" + it.codigo) });
    const x = itens.get(k); somaEmb(x, it.descricao); x.q += Number(it.quantidade || 0); if (it.valor == null) x.semV = true; x.v += Number(it.valor || 0); if (it.peso_kg == null) x.sem++; else { x.kg += Number(it.peso_kg); if (it.peso_origem) x.orig.add(it.peso_origem); }
  }
  const listaItens = [...itens.values()].sort((a, b) => (a.emp + a.descricao).localeCompare(b.emp + b.descricao));
  const semItens = l.filter(e => !(e.entrega_itens || []).length).length;
  tela.innerHTML = `
    <div class="cartao sem-impr"><div class="fila" style="flex-wrap:wrap;align-items:flex-end">
      <div style="flex:2 1 16em"><label for="r-carga">Carga</label><select id="r-carga">${cargas.map(c => `<option value="${c.id}" ${c.id === carga.id ? "selected" : ""}>${dataBR(c.data)} · ${esc(c.regiao || "carga " + c.id)} · ${esc(c.placa || "sem veículo")} · ${esc(c.motorista_id ? nomeP(c.motorista_id) : "sem motorista")}</option>`).join("")}</select></div>
      <div style="flex:1 1 9em"><label for="r-vei">Veículo</label><select id="r-vei"><option value="">Escolher…</option>${[...new Set([...(veiculos || []).map(v => v.placa), carga.placa].filter(Boolean))].sort().map(pl => `<option value="${esc(pl)}" ${pl === carga.placa ? "selected" : ""}>${esc(inic(pl))} — ${esc(pl)}${(veiculos || []).find(v => v.placa === pl)?.descricao ? " · " + esc(veiculos.find(v => v.placa === pl).descricao) : ""}${(veiculos || []).find(v => v.placa === pl)?.em_manutencao ? " · EM MANUTENÇÃO" : ""}</option>`).join("")}<option value="+">+ cadastrar placa</option></select>
        <input id="r-vei-nova" placeholder="placa nova, ex.: ABC1D23" autocapitalize="characters" hidden></div>
      <div style="flex:1 1 10em"><label for="r-mot">Motorista</label><select id="r-mot"><option value="">Escolher…</option>${(pessoas || []).filter(x => x.papel === "motorista" && (x.ativo || x.id === carga.motorista_id)).map(x => `<option value="${x.id}" ${x.id === carga.motorista_id ? "selected" : ""}>${esc(x.nome)}</option>`).join("")}</select></div>
      <div style="flex:1 1 10em"><label for="r-ajud">Ajudante <span class="pequeno">(opcional)</span></label><input id="r-ajud" list="r-ajud-l" value="${esc(carga.ajudante || "")}" placeholder="nome"><datalist id="r-ajud-l">${(pessoas || []).filter(x => x.ativo && x.papel === "motorista").map(x => `<option value="${esc(x.nome)}">`).join("")}</datalist></div>
      <div style="flex:0 0 auto"><button class="bt" id="r-imp">Imprimir</button></div>
      <div style="flex:0 0 auto"><button class="bt sec" id="r-sep">Separação do dia</button></div></div>
      ${(pessoas || []).some(x => x.papel === "motorista" && x.ativo) ? "" : `<p class="pequeno">Nenhum motorista cadastrado: cadastre em Pessoas.</p>`}</div>
    <h1>Romaneio de carga · ${dataBR(carga.data)}</h1>
    <p class="sub">Veículo ${carga.placa ? `<b>${esc(inic(carga.placa))}</b> (${esc(carga.placa)})` : "—"} · Motorista ${esc(carga.motorista_id ? nomeP(carga.motorista_id) : "—")}${carga.ajudante ? ` · Ajudante ${esc(carga.ajudante)}` : ""} · ${esc(carga.regiao || "")}</p>
    ${carga.saiu_em ? `<p class="pequeno sem-impr">Saiu da empresa às <b>${new Date(carga.saiu_em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</b>.${mudOrdem.length ? ` <span class="alerta">Ordem das paradas mudada depois da saída: ${mudOrdem.map(x => `${new Date(x.em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} (${esc(nomeP(x.pessoa_id))})`).join(", ")}.</span>` : ""}</p>` : `<p class="pequeno sem-impr">Ainda não saiu da empresa: o motorista pode acertar a ordem no celular antes de carregar.</p>`}
    <div class="sem-impr">${barraOcupacao(soma(l, "peso_calc_kg"), Number((veiculos || []).find(v => v.placa === carga.placa)?.capacidade_kg) || null)}</div>
    ${l.some(e => e.itens_sem_peso) ? `<p class="pequeno alerta sem-impr">${l.reduce((t, e) => t + (e.itens_sem_peso || 0), 0)} item(ns) sem peso nesta carga: o peso real é maior. Cadastre em <b>Veículos e pesos</b>.</p>` : ""}
    ${cartaoSaida(situ, carga.saiu_em)}
    ${avisosRomaneio(l, carga)}
    <div class="scroll"><table><thead><tr><th>Empresa</th><th class="v">Paradas</th><th class="v">Notas</th><th class="v">Volumes</th><th class="v">Peso (kg)</th><th class="v">Valor</th></tr></thead><tbody>
    ${emps.map(([id, em]) => { const le = l.filter(e => e.empresa_id === id); return `<tr><td>${esc(em?.nome)}</td><td class="v">${new Set(le.map(e => e.cliente_id)).size}</td><td class="v">${le.length}</td><td class="v">${vol(le)}</td><td class="v">${num(soma(le, "peso_calc_kg"), 0)}</td><td class="v">${brl(soma(le, "valor"))}</td></tr>`; }).join("")}
    <tr><th>Total da carga</th><th class="v">${paradas.length}</th><th class="v">${l.length}</th><th class="v">${vol(l)}</th><th class="v">${num(soma(l, "peso_calc_kg"), 0)}</th><th class="v">${brl(soma(l, "valor"))}</th></tr></tbody></table></div>
    <h2>Itens para carregar</h2>
    ${semItens ? `<p class="pequeno sem-impr">${semItens} nota(s) sem itens. Importe os XMLs de novo para completar (não duplica).</p>` : ""}
    <div class="scroll"><table><thead><tr>${emps.length > 1 ? "<th>Empresa</th>" : ""}<th>Código</th><th>Produto</th><th>Un.</th><th class="v">Quantidade</th><th class="v">Peso (kg)</th><th class="v esconde-cel">Valor</th></tr></thead><tbody>
    ${listaItens.map(x => `<tr${x.sem ? ' class="item-sem-peso"' : ""}>${emps.length > 1 ? `<td>${esc(x.emp)}</td>` : ""}<td>${esc(x.codigo)}</td><td>${esc(x.descricao)}${x.vari ? SELO_VAR : ""}${x.sem ? ` <span class="selo semplaca">sem peso</span>` : ""}${embHtml(x)}</td><td>${esc(x.unidade)}</td><td class="v">${num(x.q, x.q % 1 ? 3 : 0)}</td><td class="v">${x.sem && !x.kg ? "—" : num(x.kg, x.kg % 1 ? 1 : 0)}${x.orig.size ? `<div class="pequeno origem-peso sem-impr">${[...x.orig].map(o => esc(ORIGEM_PESO[o] || o)).join(" + ")}</div>` : ""}</td><td class="v esconde-cel">${x.semV && !x.v ? "—" : brl(x.v)}</td></tr>`).join("") || `<tr><td colspan="7" class="vazio">Sem itens.</td></tr>`}
    </tbody></table></div>
    <h2>Paradas na ordem da rota</h2>
    <div class="scroll"><table class="romaneio"><thead><tr><th>#</th><th>Cliente</th><th>Notas</th><th class="v">Vol.</th><th class="v">Peso</th><th class="v">Valor</th><th>Recebido por</th><th class="sem-impr">Ordem</th></tr></thead><tbody>
    ${paradas.map((p, i) => { const c = p.cliente; const porEmp = emps.map(([id, em]) => { const ne = p.entregas.filter(e => e.empresa_id === id); return ne.length ? `<div>${emps.length > 1 ? `<b>${esc(sigla(em))}:</b> ` : ""}${ne.map(e => `${esc(docCurto(e))}${comVendedor(e) ? ` <span class="pequeno">(com ${esc(e.retirada_nome || "o vendedor")})</span>` : e.status === "pendente" ? ` <button class="link sem-impr" data-tirar="${e.id}" title="Tirar esta nota da carga" aria-label="Tirar a ${esc(docEnt(e))} da carga">tirar</button>` : ""}`).join(", ")}</div>` : ""; }).join("");
      return `<tr><td>${i + 1}</td><td><b>${esc(c.nome)}</b><div class="pequeno">${esc(enderecoTexto(c))}${c.cnpj ? " · " + esc(c.cnpj) : ""}</div></td><td>${porEmp}</td><td class="v">${vol(p.entregas)}</td><td class="v">${num(soma(p.entregas, "peso_calc_kg"), 0)}</td><td class="v">${brl(p.valor)}</td><td class="assina"></td><td class="sem-impr" style="white-space:nowrap"><button class="bt sec mini" data-mover="${i}" data-dir="-1" aria-label="Subir" ${i === 0 ? "disabled" : ""}>↑</button> <button class="bt sec mini" data-mover="${i}" data-dir="1" aria-label="Descer" ${i === paradas.length - 1 ? "disabled" : ""}>↓</button></td></tr>`; }).join("")}
    </tbody></table></div>
    <p class="pequeno">Gerado em ${new Date().toLocaleString("pt-BR")}. Clientes comuns às duas empresas aparecem numa parada só, com as notas de cada empresa separadas.</p>
    <p class="sem-impr"><button class="link" id="r-desf">Desfazer esta carga (as notas voltam para Montar carga)</button></p>`;
  $("#r-carga").addEventListener("change", e => { st.carga = Number(e.target.value); desenhar(); });
  ligarSaida(carga.id, situ);
  $("#r-sep").addEventListener("click", () => telaSeparacao(carga.data));
  tela.querySelectorAll("[data-mover]").forEach(b => b.addEventListener("click", async () => {
    const i = Number(b.dataset.mover), j = i + Number(b.dataset.dir); if (j < 0 || j >= paradas.length) return;
    [paradas[i], paradas[j]] = [paradas[j], paradas[i]];
    const rs = await Promise.all(paradas.flatMap((pp, k) => pp.entregas.filter(e => e.ordem !== (k + 1) * 10).map(e => sb.from("entregas").update({ ordem: (k + 1) * 10 }).eq("id", e.id))));
    const er = rs.find(r => r.error); if (er) toast("Erro ao mudar a ordem: " + er.error.message); desenhar(); }));
  tela.querySelectorAll("[data-visto]").forEach(b => b.addEventListener("click", async () => { const { error } = await sb.from("entregas").update({ aviso: null }).eq("id", Number(b.dataset.visto)); if (error) toast("Erro: " + error.message); desenhar(); }));
  tela.querySelectorAll("[data-tirar]").forEach(b => b.addEventListener("click", async () => {
    const { error } = await sb.from("entregas").update({ carga_id: null }).eq("id", Number(b.dataset.tirar)).eq("status", "pendente");
    if (error) { toast("Erro: " + error.message); return; } toast("Nota tirada da carga: voltou para Montar carga."); desenhar(); }));
  $("#r-imp").addEventListener("click", () => window.print());
  const salvarVeiculo = async valor => { const placa = valor.toUpperCase().replace(/[^A-Z0-9]/g, "") || null;
    if (placa && !/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(placa)) { toast("Digite a placa completa (ex.: ABC1D23), não só as iniciais."); return; }
    if (placa && !(veiculos || []).some(v => v.placa === placa)) { const r = await sb.from("veiculos").insert({ placa }); if (r.error) { toast("Não consegui cadastrar o veículo: " + r.error.message); return; } }
    const { error } = await sb.from("cargas").update({ placa }).eq("id", carga.id); if (error) { toast("Erro: " + error.message); return; } toast("Veículo da carga salvo."); desenhar(); };
  $("#r-vei").addEventListener("change", e => { if (e.target.value === "+") { const n = $("#r-vei-nova"); n.hidden = false; n.focus(); return; } if ((veiculos || []).find(v => v.placa === e.target.value)?.em_manutencao) toast("Atenção: " + e.target.value + " está marcado como em manutenção."); salvarVeiculo(e.target.value); });
  $("#r-vei-nova").addEventListener("change", e => salvarVeiculo(e.target.value));
  $("#r-desf").addEventListener("click", async () => {
    if (CONFIG.etapas && carga.saiu_em) { toast("Esta carga já saiu da empresa. Resolva em Volta."); return; }
    if (l.some(e => e.status !== "pendente" || e.retirada_em)) { toast("O motorista ou o vendedor já marcou entregas nesta carga; não dá para desfazer."); return; }
    const { error } = await sb.from("cargas").delete().eq("id", carga.id); if (error) { toast("Erro: " + error.message); return; }
    st.carga = null; toast("Carga desfeita. As notas voltaram para Montar carga."); desenhar(); });
  $("#r-mot").addEventListener("change", async e => { const { error } = await sb.from("cargas").update({ motorista_id: e.target.value || null }).eq("id", carga.id);
    if (error) { toast("Não consegui trocar o motorista: " + error.message); return; } toast("Motorista da viagem trocado."); desenhar(); });
  $("#r-ajud").addEventListener("change", async e => { const v = e.target.value.trim() || null; const { error } = await sb.from("cargas").update({ ajudante: v }).eq("id", carga.id);
    if (error) { toast("Não consegui gravar o ajudante: " + error.message); return; } toast(v ? "Ajudante gravado." : "Ajudante tirado."); desenhar(); });
}

async function telaSeparacao(data) {
  tela.innerHTML = `<p class="carregando">Carregando…</p>`;
  const [{ data: cargas }, { data: pess }] = await Promise.all([sb.from("cargas").select("id,data,placa,motorista_id,ajudante,regiao").eq("data", data).order("id"), sb.from("pessoas").select("id,nome")]);
  const cs = cargas || [];
  const { data: ents } = cs.length ? await sb.from("entregas").select("id,carga_id,empresa_id,empresas(codigo,nome,sigla),entrega_itens(codigo,descricao,unidade,quantidade,peso_kg)").in("carga_id", cs.map(c => c.id)) : { data: [] };
  const varS = await mapaVariavel();
  const nomeC = c => `${c.placa || "sem veículo"}${c.motorista_id ? " · " + (pess?.find(x => x.id === c.motorista_id)?.nome || "") : ""}${c.ajudante ? " + " + c.ajudante : ""}`;
  const itens = new Map(); let semItens = 0;
  for (const e of ents || []) { if (!(e.entrega_itens || []).length) semItens++;
    for (const it of e.entrega_itens || []) { const k = e.empresa_id + "|" + it.codigo + "|" + it.unidade;
      if (!itens.has(k)) itens.set(k, { emp: sigla(e.empresas), codigo: it.codigo, descricao: embNota(it.descricao).base, unidade: it.unidade, total: 0, por: {}, vari: varS.has(e.empresa_id + "|" + it.codigo), sem: false });
      const x = itens.get(k), q = Number(it.quantidade || 0); somaEmb(x, it.descricao); x.total += q; if (it.peso_kg == null) x.sem = true; x.por[e.carga_id] = (x.por[e.carga_id] || 0) + q; } }
  const lista = [...itens.values()].sort((a, b) => (a.emp + a.descricao).localeCompare(b.emp + b.descricao));
  const q = v => v ? num(v, v % 1 ? 3 : 0) : "";
  tela.innerHTML = `<div class="fila sem-impr"><button class="bt sec" id="s-volta">← Voltar ao romaneio</button><input type="date" id="s-data" value="${data}" aria-label="Data das viagens"><button class="bt" id="s-imp">Imprimir</button></div>
    <h1>Separação do dia · ${dataBR(data)}</h1>
    <p class="sub">${cs.length} carga(s) · produtos somados de todas as notas das cargas deste dia.</p>
    ${semItens ? `<p class="pequeno sem-impr">${semItens} nota(s) sem itens: importe os XMLs de novo para completar.</p>` : ""}
    <div class="scroll"><table><thead><tr><th>Emp.</th><th>Código</th><th>Produto</th><th>Un.</th>${cs.map((c, i) => `<th class="v">Carga ${i + 1}<div class="pequeno">${esc(nomeC(c))}</div></th>`).join("")}<th class="v">Total</th></tr></thead><tbody>
    ${lista.map(x => `<tr${x.sem ? ' class="item-sem-peso"' : ""}><td>${esc(x.emp)}</td><td>${esc(x.codigo)}</td><td>${esc(x.descricao)}${x.vari ? SELO_VAR : ""}${x.sem ? ` <span class="selo semplaca">sem peso</span>` : ""}${embHtml(x)}</td><td>${esc(x.unidade)}</td>${cs.map(c => `<td class="v">${q(x.por[c.id])}</td>`).join("")}<td class="v"><b>${q(x.total)}</b></td></tr>`).join("") || `<tr><td colspan="${5 + cs.length}" class="vazio">Nenhuma carga com itens nesse dia.</td></tr>`}
    </tbody></table></div><p class="pequeno">Gerado em ${new Date().toLocaleString("pt-BR")}.</p>`;
  $("#s-volta").addEventListener("click", () => desenhar());
  $("#s-imp").addEventListener("click", () => window.print());
  $("#s-data").addEventListener("change", e => telaSeparacao(e.target.value));
}

// ---------- Importar XMLs (gestores) ----------
function lerNFe(texto, nomeArq) {
  const doc = new DOMParser().parseFromString(texto, "application/xml");
  const inf = doc.getElementsByTagNameNS("*", "infNFe")[0]; if (!inf) throw new Error(nomeArq + ": não é XML de NF-e");
  const g = (el, tag) => el?.getElementsByTagNameNS("*", tag)[0]?.textContent?.trim() || "";
  const ide = inf.getElementsByTagNameNS("*", "ide")[0], emit = inf.getElementsByTagNameNS("*", "emit")[0], dest = inf.getElementsByTagNameNS("*", "dest")[0];
  const ed = dest?.getElementsByTagNameNS("*", "enderDest")[0], transp = inf.getElementsByTagNameNS("*", "transp")[0];
  const infCpl = g(inf.getElementsByTagNameNS("*", "infAdic")[0], "infCpl");
  const rep = (infCpl.match(/REPRESENTANTE:\s*([^\s]+(?:\s+[^\s:]+)?)\s+VALOR/i) || infCpl.match(/REPRESENTANTE:\s*(\S+)/i) || [])[1] || "";
  const prot = doc.getElementsByTagNameNS("*", "infProt")[0];
  const nro = g(ed, "nro"), lgr = g(ed, "xLgr");
  return {
    chave: (inf.getAttribute("Id") || "").replace(/^NFe/, ""), nNF: g(ide, "nNF"), emissao: g(ide, "dhEmi").slice(0, 10), tpNF: g(ide, "tpNF"),
    emitCnpj: g(emit, "CNPJ"), destDoc: g(dest, "CNPJ") || g(dest, "CPF"), nome: g(dest, "xNome"),
    endereco: lgr.includes(nro) || !nro ? lgr : `${lgr}, ${nro}`, bairro: g(ed, "xBairro"), cidade: g(ed, "xMun"), uf: g(ed, "UF"), cep: g(ed, "CEP"),
    valor: Number(g(inf.getElementsByTagNameNS("*", "ICMSTot")[0], "vNF") || 0), placa: g(transp, "placa"), vendedor: rep.toUpperCase(),
    autorizada: !prot || g(prot, "cStat") === "100",
    volumes: [...(transp?.getElementsByTagNameNS("*", "vol") || [])].reduce((t, v) => t + Number(g(v, "qVol") || 0), 0) || null,
    peso: [...(transp?.getElementsByTagNameNS("*", "vol") || [])].reduce((t, v) => t + Number(g(v, "pesoB") || g(v, "pesoL") || 0), 0) || null,
    itens: [...inf.getElementsByTagNameNS("*", "det")].map(d => { const pr = d.getElementsByTagNameNS("*", "prod")[0];
      return { n_item: Number(d.getAttribute("nItem")), codigo: g(pr, "cProd"), descricao: g(pr, "xProd"), unidade: g(pr, "uCom"), quantidade: Number(g(pr, "qCom") || 0), valor: Number(g(pr, "vProd") || 0) }; })
  };
}
const sigla = em => em?.sigla || (em?.codigo === "santa_massa" ? "SM" : em?.codigo === "avicola" ? "AVSJ" : (em?.nome || ""));
function proximoDiaUtil(s) { let d = addDias(s, 1); while ([0, 6].includes(new Date(d + "T12:00:00").getDay())) d = addDias(d, 1); return d; }

// ---------- Peso dos itens ----------
// KG: a quantidade já é o peso. Outros: peso cadastrado à mão ou o tamanho na descrição ("400 G", "1,05 K").
// Caixa (CX) sem cadastro fica sem peso, para não chutar.
// Ordem para item que não é KG: 1) peso à mão; 2) peso real do Velis, se a unidade da nota for a mesma do cadastro; 3) descrição.
function pesoItem(it, manual, empresaId, velis) {
  const un = (it.unidade || "").toUpperCase().trim(), k = empresaId + "|" + it.codigo;
  const pv = velis && velis[k];
  if (un !== "KG" && !manual[k] && pv && pv.unidade === un) return { peso_kg: Math.round(Number(it.quantidade || 0) * pv.kg * 1000) / 1000, peso_origem: "velis" };
  return pesoItemBase(it, manual, empresaId);
}
function pesoItemBase(it, manual, empresaId) {
  const q = Number(it.quantidade || 0), un = (it.unidade || "").toUpperCase();
  const m = manual[empresaId + "|" + it.codigo];
  if (un === "KG") return { peso_kg: q, peso_origem: "kg" };
  if (m) return { peso_kg: Math.round(q * m * 1000) / 1000, peso_origem: "manual" };
  if (un === "CX") { // caixa: só quando a descrição diz o conteúdo, ex. "10B/400GR" = 10 x 400 g
    const c = (it.descricao || "").toUpperCase().match(/(\d+)\s*(?:B|P|PC|PCT|PT|UN|SC)?\s*[\/X]\s*(\d+(?:[.,]\d+)?)\s*(KG|K|GR|G)\b/);
    const vc = c ? Number(c[1]) * Number(c[2].replace(",", ".")) * (c[3].startsWith("K") ? 1 : 0.001) : 0;
    return vc > 0 ? { peso_kg: Math.round(q * vc * 1000) / 1000, peso_origem: "descricao" } : { peso_kg: null, peso_origem: null };
  }
  const r = (it.descricao || "").toUpperCase().match(/(\d+(?:[.,]\d+)?)\s*(KG|K|GR|G)\b/);
  if (!r) return { peso_kg: null, peso_origem: null };
  const v = Number(r[1].replace(",", ".")) * (r[2].startsWith("K") ? 1 : 0.001);
  return v > 0 ? { peso_kg: Math.round(q * v * 1000) / 1000, peso_origem: "descricao" } : { peso_kg: null, peso_origem: null };
}
async function mapaPesoVelis() { const { data } = await sb.from("produtos_peso_velis").select("empresa_id,codigo,unidade,peso_kg_unidade"); return Object.fromEntries((data || []).map(x => [x.empresa_id + "|" + x.codigo, { unidade: (x.unidade || "").toUpperCase().trim(), kg: Number(x.peso_kg_unidade) }])); }
const ORIGEM_PESO = { kg: "kg da nota", manual: "cadastro à mão", descricao: "pela descrição", velis: "cadastro do Velis" };
async function mapaPesoManual() { const { data } = await sb.from("produtos_peso").select("empresa_id,codigo,peso_kg_unidade"); return Object.fromEntries((data || []).map(x => [x.empresa_id + "|" + x.codigo, Number(x.peso_kg_unidade)])); }
// Lista de pesáveis do Velis: a função do servidor faz só um GET no Velis (a chave fica lá, nunca no navegador).
async function sincronizarPesaveis(avisar) {
  try { const { data, error } = await sb.functions.invoke("sincronizar-pesaveis", { body: {} });
    if (error) { let m = error.message; try { m = (await error.context.json()).erro || m; } catch {} return "Não atualizou: " + m + ". A lista anterior continua valendo."; }
    return "Lista atualizada: " + (data?.resumo || "ok"); } catch (e) { return "Não atualizou (" + e.message + "). A lista anterior continua valendo."; }
}
async function talvezSincronizarPesaveis() { // uma vez por dia, quando um gestor usa o app
  if (!["gestor", "logistica"].includes(eu?.papel) || !navigator.onLine) return;
  const { data } = await sb.from("sincronizacoes").select("ultima_tentativa").eq("nome", "pesaveis_velis").maybeSingle();
  if (data?.ultima_tentativa && Date.now() - new Date(data.ultima_tentativa).getTime() < 20 * 3600e3) return;
  sincronizarPesaveis(false);
}
async function mapaVariavel() { const { data } = await sb.from("produtos_variavel").select("empresa_id,codigo"); return new Set((data || []).map(x => x.empresa_id + "|" + x.codigo)); }
const SELO_VAR = ` <span class="selo variavel" title="Peso variável: pesado na separação; o peso da nota é o real">peso variável</span>`;
// No pátio os caminhões são chamados pelas 3 letras da placa (ex.: "URL" para um Bongo).
const inic = pl => (pl || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3);
const iniciaisRepetidas = lista => { const c = {}; (lista || []).forEach(pl => { const i = inic(pl); if (i) c[i] = (c[i] || 0) + 1; }); return Object.keys(c).filter(i => c[i] > 1); };
const kg = v => v == null ? "—" : num(v, 0) + " kg";
function barraOcupacao(peso, cap) {
  if (!cap) return `<span class="pequeno">${kg(peso)} · capacidade do veículo não cadastrada</span>`;
  const pc = peso / cap * 100;
  return `<div class="ocup ${pc > 100 ? "passou" : pc > 90 ? "quase" : ""}"><div class="barra"><i style="width:${Math.min(pc, 100)}%"></i></div><span>${kg(peso)} de ${kg(cap)} · ${num(pc, 0)}%${pc > 100 ? " · PASSOU DO LIMITE" : ""}</span></div>`;
}

// ---------- Importar notas (gestores) ----------
async function telaImportar() {
  tela.innerHTML = `<h1>Importar notas</h1>
    <p class="sub">Os pedidos do Velis já entram sozinhos em <b>Montar carga</b>. A Santa Massa entra pela tela do portal. O XML confirma depois, sem repetir nota, e serve também para a nota lançada direto no K2.</p>
    ${minhasEmpresas.includes(2) ? htmlPortalSm() : ""}
    <h2>Confirmar com o XML</h2><p class="pequeno">Pode mandar inteiro o ZIP de notas da Santa Massa: o app lê só os XMLs.</p>
    <div class="cartao"><label for="imp-arq">ZIP de notas ou arquivos XML</label><input id="imp-arq" type="file" accept=".zip,.xml,text/xml" multiple></div>
    <div id="imp-prev"></div>`;
  ligarPortalSm();
  $("#imp-arq").addEventListener("change", async e => {
    const notas = [], erros = [];
    $("#imp-prev").innerHTML = `<p class="carregando">Lendo…</p>`;
    const lidas = new Set();
    for (const f of e.target.files) { let xs; try { xs = /\.zip$/i.test(f.name) ? await abrirZip(f) : [{ nome: f.name, texto: await f.text() }]; if (!xs.length) throw new Error(f.name + ": nenhum XML dentro do ZIP"); } catch (er) { erros.push(er.message); continue; }
      for (const x of xs) { try { const n = lerNFe(x.texto, x.nome); if (!lidas.has(n.chave)) { lidas.add(n.chave); notas.push(n); } } catch (er) { erros.push(er.message); } } }
    const emp = Object.fromEntries(empresas.filter(x => x.cnpj).map(x => [x.cnpj, x]));
    const validas = [];
    for (const n of notas) {
      if (!emp[n.emitCnpj]) erros.push(`NF ${n.nNF}: emitente ${n.emitCnpj} não é Avícola nem Santa Massa`);
      else if (!minhasEmpresas.includes(emp[n.emitCnpj].id)) erros.push(`NF ${n.nNF}: você não tem acesso a essa empresa`);
      else if (!n.autorizada) erros.push(`NF ${n.nNF}: nota não autorizada`);
      else if (n.tpNF === "0") erros.push(`NF ${n.nNF}: nota de entrada, ignorada`);
      else { n.empresa = emp[n.emitCnpj]; validas.push(n); }
    }
    const ja = {};
    for (let j = 0; j < validas.length; j += 200) {
      const { data } = await sb.from("entregas").select("chave_nfe,carga_id").in("chave_nfe", validas.slice(j, j + 200).map(n => n.chave));
      (data || []).forEach(x => ja[x.chave_nfe] = x);
    }
    validas.sort((a, b) => (a.emissao + a.cidade + a.nome).localeCompare(b.emissao + b.cidade + b.nome));
    const { casa, duvida } = await casarXml(validas, ja);
    const novas = validas.filter(n => !ja[n.chave] && !casa.has(n.chave));
    // Santa Massa: o XML confirma a nota lida do portal; se a quantidade não bate, avisa antes de importar
    const qts = l => { const m = {}; l.forEach(i => m[i.codigo] = Math.round(((m[i.codigo] || 0) + Number(i.quantidade || 0)) * 1000) / 1000); return Object.keys(m).sort().map(k => k + "=" + m[k]).join("|"); };
    const smCasa = validas.filter(n => n.empresa.codigo === "santa_massa" && casa.has(n.chave)), smDif = smCasa.filter(n => qts(n.itens) !== qts(casa.get(n.chave).entrega_itens || []));
    const velhas = novas.filter(n => n.emissao < addDias(hoje(), -4)), fora = novas.filter(n => n.empresa.codigo === "santa_massa" && !naAreaSm(n));
    $("#imp-prev").innerHTML = `${erros.length ? `<div class="cartao"><b>Fora da importação (${erros.length})</b><p class="pequeno">${erros.map(esc).join("<br>")}</p></div>` : ""}
      ${validas.length ? `<div class="cartao"><b>${novas.length} notas novas</b>${casa.size ? ` · ${casa.size} de pedidos que já estão no app (entram no mesmo lugar, sem repetir)` : ""}${duvida.size ? `<p class="alerta">${plural(duvida.size, "nota é", "notas são")} de cliente com pedido no app, mas com produtos diferentes: ${[...duvida].map(([ch, e]) => `NF ${esc(validas.find(n => n.chave === ch).nNF)} e ${esc(docEnt(e))}`).join("; ")}. Se for a mesma venda, informe a nota em Pode faturar antes de importar, para não carregar em dobro.</p>` : ""}${validas.length - novas.length - casa.size ? ` · ${validas.length - novas.length - casa.size} já estavam no app (só completo itens e dados que faltarem)` : ""}
      ${smCasa.length ? `<p class="${smDif.length ? "alerta" : "pequeno"}">Santa Massa: ${smCasa.length - smDif.length} de ${smCasa.length} notas iguais à tela do portal.${smDif.length ? ` Diferentes, vale o XML: ${smDif.map(n => `NF ${esc(n.nNF)}, ${esc(n.nome)}`).join("; ")}.` : ""}</p>` : ""}
      ${velhas.length ? `<p class="alerta">${plural(velhas.length, "nota nova foi emitida", "notas novas foram emitidas")} há mais de 4 dias. Se a mercadoria já foi entregue sem o app, não importe: ela entraria como pendente em Montar carga.</p>` : ""}
      ${fora.length ? `<p class="alerta">Santa Massa fora da nossa área (Lavrinhas a Taubaté, Cunha, São Luís do Paraitinga e região de Campos do Jordão): ${fora.map(n => `NF ${esc(n.nNF)}, ${esc(n.nome)}, ${esc(n.cidade)}`).join("; ")}. Confira antes de pôr na carga.</p>` : ""}
      <div class="scroll"><table><thead><tr><th>Emp.</th><th>Emissão</th><th>NF</th><th>Cliente</th><th>Cidade</th><th class="v">Valor</th><th></th></tr></thead><tbody>
      ${validas.map(n => `<tr><td><b>${esc(sigla(n.empresa))}</b></td><td>${dataBR(n.emissao)}</td><td>${esc(n.nNF)}</td><td>${esc(n.nome)}</td><td>${esc(n.cidade)}/${esc(n.uf)}</td><td class="v">${brl(n.valor)}</td><td class="pequeno">${ja[n.chave] ? (ja[n.chave].carga_id ? "já em carga" : "já importada") : casa.has(n.chave) ? esc(casa.get(n.chave).velis_pedido_id ? "do pedido " + (casa.get(n.chave).pedido_k2 || "") : "já na fila") : "nova"}</td></tr>`).join("")}
      </tbody></table></div><p class="erro" id="imp-msg"></p><button class="bt" id="imp-ok">Importar</button></div>` : `<p class="vazio">Nenhuma nota válida.</p>`}`;
    $("#imp-ok")?.addEventListener("click", async ev => {
      const btn = ev.target; btn.disabled = true; btn.textContent = "Importando…";
      try { const r = await importarNotas(validas, ja, casa); await atualizarFila(true);
        $("#imp-prev").innerHTML = `<div class="cartao"><b>Pronto.</b> ${r.novas} notas novas aguardando carga${r.casadas ? `; ${r.casadas} juntadas ao pedido que já estava no app` : ""}${r.completadas ? `; ${r.completadas} já existentes completadas` : ""}.
          ${r.semVendedor.length ? `<p class="pequeno">Representante sem cadastro no app (o aviso vai só para os gestores): ${r.semVendedor.map(esc).join(", ")}. Cadastre em Pessoas, com o nome como aparece na nota.</p>` : ""}
          <p><button class="bt" id="imp-montar">Montar carga</button></p></div>`;
        $("#imp-montar").addEventListener("click", () => { aba = "montar"; montarAbas(); desenhar(); }); }
      catch (er) { console.error(er); btn.disabled = false; btn.textContent = "Tentar de novo"; $("#imp-msg").textContent = "Erro: " + er.message; }
    });
  });
}
// ---------- Santa Massa: telas do portal coladas no app (o portal barra robôs, então quem entra e copia é a pessoa) ----------
// Duas telas: "pedidos a faturar" (liberados e agendados) e "notas emitidas". Os valores não são lidos.
const PRODUTOS_SM = [["T2", /TR?A?D.*240/, "P. Alho Trd 240 g", 2.4], ["PP", /PEPP/, "P. Pepperoni 240 g", 2.4], ["B3", /BO?L.*TR?A?D.*300|ALHO BO?L/, "P. Alho Bol Trd 300 g", 3], ["DB", /DOCE/, "P. Doce Bolinha 300 g", 3],
  ["PD", /PURU.*DEFUM/, "Pururuca Defumada 20x40 g", 0.8], ["PL", /PURU.*LIM/, "Pururuca Limão 20x40 g", 0.8], ["PU", /PURU.*(PRONT|TRAD)/, "Pururuca Tradicional 20x40 g", 0.8],
  ["FP", /^FA.*PIC/, "Farofa Pic 20x200 g", 4], ["FT", /^FA.*TR?A?D/, "Farofa Trd 20x200 g", 4], ["PC", /CEB/, "Pão de cebola", null], ["P4", /PIC.*400/, "P. Alho Pic 400 g", 4], ["T4", /TR?A?D.*400/, "P. Alho Trd 400 g", 4]];
function itemSm(nome, cx) { nome = String(nome).replace(/^\s*Qtde\.?\s*/i, ""); const t = semAcentoUp(nome).replace(/\s+/g, " ").trim(), p = PRODUTOS_SM.find(x => x[1].test(t)); return p ? { codigo: p[0], nome: p[2], cx, kg: p[3] == null ? null : Math.round(cx * p[3] * 1000) / 1000 } : { codigo: t.slice(0, 20), nome: String(nome).trim(), cx, kg: null, novo: true }; }
const dataDe = t => { const m = String(t || "").match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
const numBr = t => { const v = String(t || "").trim(); return v === "" ? 0 : Number(v.includes(",") ? v.replace(/\./g, "").replace(",", ".") : v); };
const codSm = t => { const v = String(t || "").trim().split(/[\/-]/).map(x => x.trim().replace(/^0+(?=.)/, "")).join("/"); return /^\w+\/\w+$/.test(v) ? v : null; }; // código/loja: 503719-0001 nos pedidos, 503719/0001 nas notas
function lerPortalSm(html) {
  const doc = new DOMParser().parseFromString(html, "text/html"), pedidos = [], notas = [], erros = []; let tabPed = 0;
  doc.querySelectorAll("br").forEach(b => b.replaceWith("\n"));
  const linhas = c => c.textContent.split("\n").map(x => x.replace(/\s+/g, " ").trim()).filter(Boolean), txt = c => linhas(c || { textContent: "" }).join(" ");
  for (const tab of [...doc.querySelectorAll("table")].filter(t => !t.querySelector("table"))) {
    const trs = [...tab.rows], iCab = trs.findIndex(t => { const c = [...t.cells].map(x => semAcentoUp(txt(x))); return c.some(x => /^PEDIDO/.test(x)) && c.some(x => /^(QTDE|QTD|QUANT)/.test(x)) || c.length > 9 && c.some(x => /^EMISSAO/.test(x)) && /^(NOTA|NF|DOC)/.test(c[0]); });
    if (iCab < 0) continue;
    const cab = [...trs[iCab].cells].map(txt), ehPed = cab.some(x => /^PEDIDO/.test(semAcentoUp(x))); if (ehPed) tabPed++;
    for (const tr of trs.slice(iCab + 1)) { const c = [...tr.cells];
      if (ehPed) { if (c.length < 13) continue; const ped = (linhas(c[0])[0] || "").split(" ")[0]; if (!ped || /^TOTAL/i.test(ped)) continue;
        const prod = linhas(c[11]), q = linhas(c[12]).map(numBr), cnpj = txt(c[7]).replace(/\D/g, ""), uf = txt(c[8]).toUpperCase(), cidade = semAcentoUp(txt(c[9])), m = tr.textContent.replace(/\s+/g, " ").match(/para faturar em\s*(\d{2}\/\d{2}\/\d{4})/i), lib = tabPed === 1 && !m;
        if (![11, 14].includes(cnpj.length) || !/^[A-Z]{2}$/.test(uf) || !cidade || !prod.length || prod.length !== q.length || q.some(x => !(x > 0)) || !lib && !m) { erros.push("Pedido " + ped); continue; }
        pedidos.push({ pedido: ped, codigo: codSm(txt(c[4])), cliente: txt(c[5]), cnpj, cidade, uf, liberado: lib, previsto: m ? dataDe(m[1]) : null, itens: prod.map((n, i) => itemSm(n, q[i])) }); }
      else { if (c.length !== cab.length) continue; const nota = txt(c[0]).split(/[\/\- ]/)[0].replace(/^0+/, ""); if (!/^\d{3,9}$/.test(nota)) continue;
        const emissao = dataDe(txt(c[3])), codigo = codSm(txt(c[4])), itens = [];
        for (let i = 8; i < c.length - 1; i++) { const v = numBr(txt(c[i])); if (v > 0) itens.push(itemSm(cab[i], v)); else if (Number.isNaN(v)) itens.length = 0, i = c.length; }
        if (!emissao || !codigo || !txt(c[5]) || !itens.length) { erros.push("Nota " + nota); continue; }
        notas.push({ nota, tipo: txt(c[1]).slice(0, 1).toUpperCase() || "V", emissao, codigo, cliente: txt(c[5]), itens }); } } }
  return { pedidos, notas, erros, vazio: !pedidos.length && !notas.length && !erros.length && /NAO HA PEDIDOS A FATURAR/.test(semAcentoUp(doc.body.textContent).replace(/\s+/g, " ")) };
}
const htmlPortalSm = () => `<div class="cartao"><h2 style="margin-top:0">Santa Massa: colar a tela do portal</h2>
  <p class="pequeno"><b>Até as 16h</b>, a previsão: no portal, abra <b>pedidos a faturar</b>, aperte Ctrl+A e Ctrl+C, clique na caixa abaixo e aperte Ctrl+V. <b>Depois do faturamento das 16h</b>, a lista para separar: faça o mesmo com <b>notas emitidas</b>. Pedido que entrar depois disso fica para a carga seguinte. Copie sempre a lista inteira, sem filtro: o que não vier sai da previsão.</p>
  <label for="sm-cola">Cole aqui</label><textarea id="sm-cola" rows="2" placeholder="Ctrl+V"></textarea><div id="sm-prev"></div></div>`;
function ligarPortalSm() {
  const cx = $("#sm-cola"); if (!cx) return; const prev = $("#sm-prev");
  cx.addEventListener("paste", async ev => { ev.preventDefault(); const html = ev.clipboardData.getData("text/html"), d = html ? lerPortalSm(html) : null; cx.value = "";
    if (!d || !d.pedidos.length && !d.notas.length && !d.vazio) { prev.innerHTML = `<p class="alerta">${d?.erros.length ? `Achei a lista, mas não entendi as linhas (${esc(d.erros.slice(0, 5).join(", "))}). A tela do portal pode ter mudado.` : "Não achei a lista de pedidos nem a de notas. Copie a tela inteira do portal, com Ctrl+A e Ctrl+C."} Nada foi gravado.</p>`; return; }
    prev.innerHTML = `<p class="carregando">Conferindo…</p>`;
    try { await previaPortalSm(d, prev); } catch (e) { console.warn(e); prev.innerHTML = `<p class="alerta">Não consegui conferir: ${esc(e.message)}. Nada foi gravado.</p>`; } });
}
async function previaPortalSm(d, prev) {
  const cid = d.notas.length ? await rpcDados("sm_portal_cidades", { p: d.notas.map(n => ({ codigo: n.codigo, cliente: n.cliente })) }) : {};
  const porPed = new Map(d.pedidos.map(p => [semAcentoUp(p.cliente), p]));
  d.notas.forEach(n => { const x = cid[n.codigo] || (d.pedidos.filter(p => semAcentoUp(p.cliente) === semAcentoUp(n.cliente)).length === 1 ? porPed.get(semAcentoUp(n.cliente)) : null); if (x) Object.assign(n, { cidade: x.cidade, uf: x.uf || "SP", cnpj: x.cnpj || null }); });
  const falta = [...new Map(d.notas.filter(n => !n.cidade).map(n => [n.codigo, n.cliente])).entries()], dias = [...new Set(d.notas.map(n => n.emissao))].sort();
  const novos = [...new Set([...d.pedidos, ...d.notas].flatMap(x => x.itens.filter(i => i.novo).map(i => i.nome)))], somaCx = l => l.reduce((t, x) => t + x.itens.reduce((a, i) => a + i.cx, 0), 0), caixasBr = l => { const v = Math.round(somaCx(l) * 100) / 100; return num(v, v % 1 ? 1 : 0); };
  const lib = d.pedidos.filter(p => p.liberado), ag = d.pedidos.filter(p => !p.liberado), cidades = [...AREA_SM].filter(c => c !== "SAO LUIZ DO PARAITINGA").sort();
  const ehPed = d.pedidos.length > 0 || d.vazio;
  const { data: antes } = await sb.from(ehPed ? "pedidos_sm" : "notas_sm").select(ehPed ? "pedido" : "nota,emissao").is("saiu_em", null).limit(3000);
  const vem = new Set(ehPed ? d.pedidos.map(p => p.pedido) : d.notas.map(n => n.nota)), somem = (antes || []).filter(x => ehPed ? !vem.has(x.pedido) : dias.includes(x.emissao) && !vem.has(x.nota)).length;
  const bloq = d.erros.length > 0;
  prev.innerHTML = `${d.vazio ? "<p><b>O portal diz que não há pedidos a faturar.</b> Se você filtrou a lista, limpe o filtro e copie de novo.</p>" : ""}${d.pedidos.length ? `<p><b>${plural(lib.length, "pedido", "pedidos")} a faturar</b> (${caixasBr(lib)} caixas) e <b>${plural(ag.length, "agendado", "agendados")}</b> (${caixasBr(ag)} caixas)${ag.length ? ": " + [...new Set(ag.map(p => p.previsto))].sort().map(x => `${ag.filter(p => p.previsto === x).length} para ${dataBR(x).slice(0, 5)}`).join(", ") : ""}.</p>` : ""}
    ${dias.map(x => { const l = d.notas.filter(n => n.emissao === x); return `<p><b>${plural(l.length, "nota emitida", "notas emitidas")}</b> em ${dataBR(x)} (${caixasBr(l)} caixas).</p>`; }).join("")}
    ${somem ? `<p class="pequeno">${plural(somem, "item que estava no app não veio", "itens que estavam no app não vieram")} nesta tela e ${somem === 1 ? "sai" : "saem"} da previsão. É o normal quando o pedido vira nota.</p>` : ""}
    ${novos.length ? `<p class="alerta">Produto sem peso cadastrado: ${novos.map(esc).join(", ")}. Entra na previsão pelas caixas, sem o peso.</p>` : ""}
    ${bloq ? `<p class="alerta">Não entendi ${plural(d.erros.length, "linha", "linhas")}: ${esc(d.erros.slice(0, 8).join(", "))}. Para não gravar lista incompleta, nada será gravado. Mande um print desta tela.</p>` : ""}
    ${falta.length && !bloq ? `<p><b>De que cidade ${falta.length === 1 ? "é este cliente" : "são estes clientes"}?</b> O portal não mostra nas notas. O app guarda para a próxima vez.</p>${falta.map(([c, n]) => `<label for="smc-${esc(c)}">${esc(n)} <span class="pequeno">(${esc(c)})</span></label><select id="smc-${esc(c)}" data-smc="${esc(c)}"><option value="">Escolha a cidade</option>${cidades.map(x => `<option>${esc(x)}</option>`).join("")}</select>`).join("")}` : ""}
    <p class="erro" id="sm-msg"></p>${bloq ? "" : `<button class="bt" id="sm-ok">Gravar na previsão</button>`}`;
  $("#sm-ok")?.addEventListener("click", async ev => { const esc2 = Object.fromEntries([...prev.querySelectorAll("[data-smc]")].map(x => [x.dataset.smc, x.value]));
    if (Object.values(esc2).some(v => !v)) { $("#sm-msg").textContent = "Escolha a cidade de todos os clientes."; return; }
    ev.target.disabled = true; const limpa = l => l.map(({ novo, ...i }) => i), feito = [];
    try { if (ehPed) feito.push(await rpcDados("sm_portal_pedidos", { p: d.pedidos.map(p => ({ ...p, itens: limpa(p.itens) })) }));
      for (const x of dias) feito.push(await rpcDados("sm_portal_notas", { p_dia: x, p: d.notas.filter(n => n.emissao === x).map(n => ({ ...n, cidade: n.cidade || esc2[n.codigo], uf: n.uf || "SP", itens: limpa(n.itens) })) }));
      await atualizarFila(true);
      prev.innerHTML = `<p><b>Gravado:</b> ${feito.map(esc).join("; ")}.</p>${ehPed || new Date() >= new Date(hoje() + CORTE_SM) ? "" : `<p class="alerta">Agora cole os <b>pedidos a faturar</b>, para o pedido que virou nota não contar duas vezes.</p>`}<p><button class="bt sec" id="sm-prever">Ver a previsão de carga</button></p>`;
      $("#sm-prever").addEventListener("click", () => { aba = "cargasteste"; montarAbas(); desenhar(); }); }
    catch (e) { console.warn(e); $("#sm-msg").textContent = (feito.length ? "Gravou só uma parte (" + feito.join("; ") + "). " : "Não gravou. ") + e.message; ev.target.disabled = false; } });
}

// Área em que representamos a Santa Massa (Marcelo, 01/01/2027). Só avisa: a nota já emitida continua podendo ser importada.
const AREA_SM = new Set(["LAVRINHAS", "CRUZEIRO", "CACHOEIRA PAULISTA", "CANAS", "LORENA", "PIQUETE", "GUARATINGUETA", "APARECIDA", "POTIM", "ROSEIRA", "PINDAMONHANGABA", "TREMEMBE", "TAUBATE",
  "CUNHA", "SAO LUIS DO PARAITINGA", "SAO LUIZ DO PARAITINGA", "CAMPOS DO JORDAO", "SAO BENTO DO SAPUCAI", "SANTO ANTONIO DO PINHAL"]);
const naAreaSm = n => n.uf === "SP" && AREA_SM.has(String(n.cidade || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().trim());
const semZero = n => String(n || "").replace(/^0+/, "");
// XML x o que já está no app sem chave: mesma nota; ou, na Avícola, mesmo cliente, mesmos produtos e quantidade parecida (o pesável muda na balança)
async function casarXml(notas, ja) {
  const casa = new Map(), duvida = new Map(), livres = notas.filter(n => !ja[n.chave]), cand = new Map();
  const cols = "id,empresa_id,carga_id,cliente_id,nota_k2,status,pedido_k2,velis_pedido_id,pedido_em,placa_nota,clientes(cnpj),entrega_itens(codigo,quantidade)";
  const junta = ({ data, error }) => { if (error) throw error; (data || []).forEach(e => cand.set(e.id, e)); };
  for (let j = 0; j < livres.length; j += 100) { const l = livres.slice(j, j + 100);
    const porNota = sb.from("entregas").select(cols).is("chave_nfe", null).in("nota_k2", [...new Set(l.flatMap(n => [n.nNF, semZero(n.nNF)]))]);
    junta(await (CONFIG.etapas ? porNota.is("reentrega_de", null) : porNota)); // o XML é da primeira tentativa
    const { data: cl, error } = await sb.from("clientes").select("id").in("cnpj", [...new Set(l.map(n => n.destDoc))]); if (error) throw error;
    if (cl?.length) junta(await sb.from("entregas").select(cols).is("chave_nfe", null).eq("empresa_id", 1).is("nota_k2", null).is("reentrega_de", null).neq("status", "retirado").gte("pedido_em", addDias(hoje(), -30)).in("cliente_id", cl.map(c => c.id)).order("pedido_em")); }
  const usada = new Set(), pega = (n, e) => { casa.set(n.chave, e); usada.add(e.id); };
  for (const n of livres) { const e = [...cand.values()].find(e => !usada.has(e.id) && e.empresa_id === n.empresa.id && e.nota_k2 && semZero(e.nota_k2) === semZero(n.nNF)); if (e) pega(n, e); }
  const cods = l => [...new Set(l.map(i => String(i.codigo)))].sort().join("|"), tot = l => l.reduce((t, i) => t + Number(i.quantidade || 0), 0);
  for (const n of livres.filter(n => n.empresa.id === 1 && !casa.has(n.chave)).sort((a, b) => a.emissao.localeCompare(b.emissao))) {
    const doc = [...cand.values()].filter(e => !usada.has(e.id) && e.empresa_id === 1 && !e.nota_k2 && e.clientes?.cnpj === n.destDoc && diaDoc(e) <= n.emissao);
    const q = tot(n.itens), e = doc.filter(e => cods(e.entrega_itens || []) === cods(n.itens) && Math.abs(tot(e.entrega_itens || []) - q) <= 0.2 * q).sort((a, b) => Math.abs(tot(a.entrega_itens) - q) - Math.abs(tot(b.entrega_itens) - q))[0];
    if (e) pega(n, e); else if (doc.length) duvida.set(n.chave, doc[0]); }
  for (const [ch, e] of duvida) if (usada.has(e.id)) duvida.delete(ch);
  return { casa, duvida };
}
async function importarNotas(notas, ja, casa = new Map()) {
  const { data: vend } = await sb.from("pessoas").select("id,nome_k2,nome").eq("papel", "vendedor");
  const acharVend = nome => vend?.find(v => (v.nome_k2 || v.nome || "").toUpperCase() === nome)?.id || null;
  const semVendedor = new Set(); let novas = 0, completadas = 0;
  const cli = new Map(); for (const n of notas) cli.set(n.destDoc, { cnpj: n.destDoc, nome: n.nome, endereco: n.endereco, bairro: n.bairro, cidade: n.cidade, uf: n.uf, cep: n.cep });
  const { data: clientes, error: e1 } = await sb.from("clientes").upsert([...cli.values()], { onConflict: "cnpj" }).select("id,cnpj");
  if (e1) throw e1;
  const idCli = Object.fromEntries(clientes.map(x => [x.cnpj, x.id]));
  const linhas = notas.map(n => { const vid = n.vendedor ? acharVend(n.vendedor) : null; if (n.vendedor && !vid) semVendedor.add(n.vendedor);
    return { carga_id: null, cliente_id: idCli[n.destDoc], empresa_id: n.empresa.id, nota_k2: n.nNF, chave_nfe: n.chave, cnpj_emitente: n.emitCnpj, valor: n.valor, emissao: n.emissao, vendedor_id: vid, vendedor_nota: n.vendedor || null, volumes: n.volumes, peso_kg: n.peso, placa_nota: n.placa || null }; });
  let casadas = 0;
  for (const l of linhas) { const e = casa.get(l.chave_nfe); if (!e) continue; // o pedido (ou a nota da Santa Massa) já está no app: completa no mesmo registro, na carga em que estiver
    const { carga_id, vendedor_id, vendedor_nota, placa_nota, ...upd } = l; if (vendedor_id) upd.vendedor_id = vendedor_id; if (vendedor_nota) upd.vendedor_nota = vendedor_nota; if (placa_nota) upd.placa_nota = placa_nota;
    const { data: ok, error } = await sb.from("entregas").update(upd).eq("id", e.id).is("chave_nfe", null).select("id,status"); if (error) throw error; if (!ok?.length) continue;
    if (ok[0].status === "pendente") { const r = await sb.from("entrega_itens").delete().eq("entrega_id", e.id); if (r.error) throw r.error; } else ja[l.chave_nfe] = { ...e, semItens: true }; // já entregue: os itens ficam, a devolução aponta para eles
    casadas++; }
  const novasL = linhas.filter(l => !ja[l.chave_nfe] && !casa.has(l.chave_nfe));
  for (let j = 0; j < novasL.length; j += 200) { const { data: ins, error } = await sb.from("entregas").upsert(novasL.slice(j, j + 200), { onConflict: "chave_nfe", ignoreDuplicates: true }).select("id"); if (error) throw error; novas += ins?.length || 0; }
  const porChave = {};
  for (let j = 0; j < notas.length; j += 200) { const { data } = await sb.from("entregas").select("id,chave_nfe,volumes,emissao,placa_nota").in("chave_nfe", notas.slice(j, j + 200).map(n => n.chave)); (data || []).forEach(x => porChave[x.chave_nfe] = x); }
  const [manual, velisP] = await Promise.all([mapaPesoManual(), mapaPesoVelis()]);
  const itens = notas.flatMap(n => porChave[n.chave] && !ja[n.chave]?.semItens ? n.itens.map(it => ({ ...it, ...pesoItem(it, manual, n.empresa.id, velisP), entrega_id: porChave[n.chave].id })) : []);
  for (let j = 0; j < itens.length; j += 500) { const r = await sb.from("entrega_itens").upsert(itens.slice(j, j + 500), { onConflict: "entrega_id,n_item", ignoreDuplicates: true }); if (r.error) throw r.error; }
  for (const n of notas) { const x = porChave[n.chave]; if (!x || !ja[n.chave]) continue;
    const upd = {}; if (x.volumes == null && (n.volumes || n.peso)) { upd.volumes = n.volumes; upd.peso_kg = n.peso; } if (!x.emissao) upd.emissao = n.emissao; if (!x.placa_nota && n.placa) upd.placa_nota = n.placa;
    if (Object.keys(upd).length) { await sb.from("entregas").update(upd).eq("id", x.id); completadas++; } }
  const cart = linhas.filter(l => l.vendedor_id).map(l => ({ cliente_id: l.cliente_id, empresa_id: l.empresa_id, vendedor_id: l.vendedor_id }));
  if (cart.length) await sb.from("carteira").upsert(cart, { onConflict: "cliente_id,empresa_id", ignoreDuplicates: true });
  return { novas, completadas, casadas, semVendedor: [...semVendedor] };
}

// ---------- Etapas da carga: conferência ao carregar, trava na saída e volta (só com CONFIG.etapas) ----------
// Os registros são feitos pelas funções do banco (20261231_carga_saida_volta.sql), que conferem papel e situação.
const eGestao = () => ["gestor", "logistica"].includes(eu.papel);
const qtdCurta = q => num(q, Number(q) % 1 ? 3 : 0).replace(/(,\d*?)0+$/, "$1").replace(/,$/, "");
async function rpcDados(fn, args) { const { data, error } = await comPrazo(sb.rpc(fn, args), 15000); if (error) throw error; return data; }
const nomeCarga = c => `${dataBR(c.data)} · ${esc(c.regiao || "carga " + c.id)} · ${esc(c.placa || "sem veículo")}${c.motorista ? " · " + esc(c.motorista) : ""}`;

// Situação da saída, para a gestão ver e liberar (Romaneio e Conferir carga)
function cartaoSaida(s, saiu) {
  if (!s) return "";
  const conf = s.conferida_em ? `Conferida por <b>${esc(s.conferida_nome || "—")}</b> em ${horaBR(s.conferida_em)}.` : "Ainda não conferida.";
  const lib = s.liberacao ? `<p class="pequeno">Saída liberada por <b>${esc(s.liberacao.nome)}</b> em ${horaBR(s.liberacao.em)}. Motivo: ${esc(s.liberacao.motivo)}.</p>` : "";
  if (saiu) return `<div class="cartao sem-impr"><p style="margin:0">${conf}${s.chegou_em ? ` Voltou à empresa em ${horaBR(s.chegou_em)}.` : ""}${s.fechada_em ? ` Viagem fechada em ${horaBR(s.fechada_em)}.` : ""}</p>${lib}${s.saiu_com?.length ? `<p class="alerta"><b>Saiu sem sinal e com pendência:</b></p><ul class="travas">${s.saiu_com.map(t => `<li>${esc(t.texto)}</li>`).join("")}</ul>` : ""}</div>`;
  return `<div class="cartao sem-impr"><h3 style="margin-top:0">${s.travas.length ? "Saída travada" : "Pronta para sair"}</h3><p>${conf}</p>
    ${s.travas.length ? `<ul class="travas">${s.travas.map(t => `<li>${esc(t.texto)}</li>`).join("")}</ul>${eGestao() ? `<form id="sd-f"><label for="sd-m">Liberar mesmo assim: escreva o motivo</label><input id="sd-m" minlength="3" maxlength="300" required autocomplete="off"><p class="pequeno">Fica registrado seu nome, a hora e o motivo. Se aparecer outra pendência, a saída trava de novo.</p><button class="bt sec">Liberar a saída</button></form>` : ""}` : ""}${lib}</div>`;
}
function ligarSaida(carga, s) {
  $("#sd-f")?.addEventListener("submit", async e => { e.preventDefault(); const b = e.target.querySelector("button"); b.disabled = true;
    const er = await chamarPz("carga_liberar", { p_carga: carga, p_motivo: $("#sd-m").value, p_chaves: s.travas.map(t => t.chave) });
    if (er) { erroPz(er); b.disabled = false; return; } toast("Saída liberada."); desenhar(); });
}

// Produto vendido em KG ou UN que sobe em caixa fechada: quanto vem em cada caixa, pela descrição ("CX C/ 14 KG", "CX C/20 PCT")
function porCaixa(desc, un) { const m = (desc || "").toUpperCase().match(un === "KG" ? /(?:CX|CAIXAS?)\s*(?:C\/|COM)?\s*(\d+(?:[.,]\d+)?)\s*K/ : un === "UN" || un === "PT" || un === "PCT" ? /(?:CX|CAIXAS?)\s*(?:C\/|COM)\s*(\d+)\s*(?:UN|PACOTES|PCT)/ : /$^/); return m ? Number(m[1].replace(",", ".")) : 0; }
// Campos da contagem às cegas: caixas mais avulsos; ou a soma das etiquetas, quando cada peça tem um peso
function camposContagem(i, passo) { const cx = porCaixa(i.descricao, i.un), un = esc(i.un || ""), rot = esc(i.descricao || i.codigo);
  const campo = (mult, txt, rotulo) => `<label class="cg-campo"><input type="number" inputmode="decimal" min="0" step="${mult ? 1 : passo}" data-mult="${mult || 1}" aria-label="${rotulo} de ${rot}"><span>${txt}</span></label>`;
  return cx ? campo(cx, `caixas de ${qtdCurta(cx)} ${un}`, "Caixas") + campo(0, `${un} fora de caixa`, "Avulsos") : campo(0, un, "Quanto você contou") + (i.un === "KG" ? `<button type="button" class="link" data-mais>+ outra etiqueta</button>` : ""); }
const CG = { aberta: null, c: null, falta: null, extra: null };
async function telaCarregar() {
  if (CG.aberta) { try { CG.c = await rpcDados("carregar_carga", { p_carga: CG.aberta }); if (aba === "carregar") await pintarCarregar(true); return; } catch (e) { if (e.code !== "P0001" && e.code !== "42501") throw e; CG.aberta = null; } }
  const l = await rpcDados("carregar_lista"); if (aba !== "carregar") return;
  tela.innerHTML = `<h1>Conferir carga</h1><p class="sub">Conte cada produto enquanto a mercadoria sobe no caminhão. Sem a conferência, a saída fica travada.</p>
    ${l.map(c => `<button class="cartao ent" data-cg="${c.id}"><b>${nomeCarga(c)}</b><div class="barra"><i style="width:${c.total ? c.feitos / c.total * 100 : 0}%;background:var(--ok)"></i></div>
      <span class="pequeno">${c.conferida_em ? `Conferida por ${esc(c.conferida_nome || "—")} em ${horaBR(c.conferida_em)}` : `${c.feitos} de ${plural(c.total, "produto conferido", "produtos conferidos")}`}${c.faltas ? ` · <b class="erro">${plural(c.faltas, "diferença", "diferenças")}</b>` : ""}</span></button>`).join("") || `<p class="vazio">Nenhuma carga para conferir. Ela aparece aqui quando a logística monta, e some quando o motorista sai.</p>`}`;
  tela.querySelectorAll("[data-cg]").forEach(b => b.addEventListener("click", () => { CG.aberta = Number(b.dataset.cg); CG.falta = CG.extra = null; desenhar(); scrollTo(0, 0); }));
}
async function pintarCarregar(ler) {
  const c = CG.c, itens = c.itens, feitos = itens.filter(i => i.subiu != null).length, dif = itens.filter(i => i.subiu != null && !i.bate).length + c.extras.length;
  if (ler) CG.sit = eGestao() ? (await rpcDados("carga_situacao", { p_ids: [c.id] }))[c.id] : null;
  const linha = (i, x) => { const difere = i.subiu != null && !i.bate, passo = i.un === "KG" ? "0.001" : "1", nota = i.k.startsWith("nota|"), cli = i.clientes || [];
    const txt = !difere ? "" : c.cega ? `Você contou ${qtdCurta(i.subiu)}. Não bate com os pedidos: conte de novo` : nota ? "Não subiu" : i.subiu < i.qtd ? `Subiu ${qtdCurta(i.subiu)}, faltou ${qtdCurta(i.qtd - i.subiu)}` : `Subiu ${qtdCurta(i.subiu)}, sobrou ${qtdCurta(i.subiu - i.qtd)}`;
    return `<div class="cg-it ${i.subiu == null ? "" : difere ? "dif" : "ok"}"><div class="cg-nome">${nota || c.cega ? "" : `<b class="cg-q">${qtdCurta(i.qtd)} ${esc(i.un || "")}</b> `}${esc(i.descricao || i.codigo)} <span class="pequeno">${esc(i.codigo || "")}</span>
        ${txt ? `<div class="erro"><b>${txt}</b></div>` : ""}<details class="pequeno"><summary>${cli.length === 1 ? esc(cli[0].nome) : plural(cli.length, "pedido", "pedidos")}</summary>${cli.map(k => `<div>${k.qtd != null && !nota ? `<b>${qtdCurta(k.qtd)} ${esc(i.un || "")}</b>${k.comp ? ` (${esc(k.comp)})` : ""} · ` : ""}${esc(k.nome)}</div>`).join("")}</details></div>
      ${c.saiu_em ? "" : i.subiu != null ? `<span class="cg-ok" role="img" aria-label="${difere ? "com diferença" : "conferido"}">${difere ? "!" : "✓"}</span><button class="link" data-des="${x}">${difere ? "contar de novo" : "desfazer"}</button>` : c.cega && !nota ? `<form class="cg-c" data-ff="${x}">${camposContagem(i, passo)}<button class="bt mini">OK</button></form>` : `<button class="bt ok mini" data-ok="${x}">Certo</button><button class="bt sec mini" data-fa="${x}">Não bate</button>`}
      ${CG.falta === i.k ? `<form class="cg-f" data-ff="${x}">${nota ? `<input id="cg-q" type="hidden" value="0"><p>Confirma que a mercadoria desta nota não subiu?</p>` : `<label for="cg-q">Quanto subiu de verdade? <span class="pequeno">(0 se não subiu nada)</span></label><input id="cg-q" type="number" inputmode="decimal" min="0" step="${passo}" required>`}<button class="bt mini">Registrar a diferença</button></form>` : ""}</div>`; };
  const siglas = [...new Set(itens.map(i => i.sigla || ""))];
  tela.innerHTML = `<p><button class="link" id="cg-volta">← Todas as cargas</button></p><h1>Conferir carga</h1><p class="sub">${nomeCarga(c)}. ${c.cega ? "Conte cada produto, somando todos os pedidos, e digite. Produto de balança: digite o peso de cada etiqueta." : "Conte o total de cada produto, somando todos os pedidos da carga."}</p>
    ${siglas.map(g => `<section class="cartao">${siglas.length > 1 ? `<h2 style="margin-top:0">${esc(g)}</h2>` : ""}${itens.map((i, x) => (i.sigla || "") === g ? linha(i, x) : "").join("")}</section>`).join("") || `<p class="vazio">Esta carga não tem mercadoria para conferir.</p>`}
    ${c.extras.length ? `<section class="cartao"><h2 style="margin-top:0">Fora dos pedidos</h2>${c.extras.map(x => `<div class="cg-it dif"><div class="cg-nome erro"><b>${qtdCurta(x.qtd)} ${esc(x.un)} ${esc(x.descricao)}</b></div>${c.saiu_em ? "" : `<button class="link" data-tira="${x.id}">já tirei do caminhão</button>`}</div>`).join("")}</section>` : ""}
    ${c.saiu_em || !itens.length ? "" : CG.extra ? `<form class="cartao" id="cx-f"><label for="cx-d">Produto que não está em nenhum pedido da carga</label><input id="cx-d" minlength="2" maxlength="120" required autocomplete="off"><div class="fila"><div><label for="cx-q">Quantidade</label><input id="cx-q" type="number" inputmode="decimal" min="0.001" step="0.001" required></div><div><label for="cx-u">Unidade</label><select id="cx-u"><option>CX</option><option>KG</option><option>UN</option><option>PCT</option><option>FD</option></select></div></div><button class="bt" style="margin-top:10px">Registrar</button></form>` : `<p><button class="bt sec" id="cx-abre">Tem produto que não está na lista</button></p>`}
    ${c.saiu_em ? `<p>Esta carga já saiu da empresa às ${horaBR(c.saiu_em)}.</p>` : itens.length ? `<div class="cg-pe"><p style="margin:0"><b>${feitos} de ${itens.length}</b> produtos conferidos${dif ? ` · <b class="erro">${plural(dif, "diferença", "diferenças")}</b>` : ""}</p>
      ${c.conferida_em ? `<p style="margin:0">Conferida por <b>${esc(c.conferida_nome || "—")}</b> em ${horaBR(c.conferida_em)}.${dif ? " A saída espera a logística liberar a diferença." : ""}</p>` : `<button class="bt" id="cg-fim" ${feitos < itens.length ? "disabled" : ""}>Concluir conferência</button>`}</div>` : ""}
    ${CG.sit ? cartaoSaida(CG.sit, c.saiu_em) : ""}`;
  ligarSaida(c.id, CG.sit);
  const grava = async (i, subiu, b) => { b.disabled = true; const er = await chamarPz("carregar_conferir", { p_carga: c.id, p_itens: [{ k: i.k, qtd: i.qtd, subiu }] });
    if (er) { erroPz(er); if (er.code) { CG.falta = null; return desenhar(); } b.disabled = false; return; }
    CG.falta = null; if (c.cega) { // só o banco sabe se bateu; o que já foi digitado em outro produto continua na tela
      const rasc = [...tela.querySelectorAll(".cg-c")].map(f => [itens[f.dataset.ff].k, [...f.querySelectorAll("input")].map(x => x.value)]).filter(([k, v]) => k !== i.k && v.some(x => x)), y = scrollY;
      await telaCarregar().catch(e => console.warn(e));
      for (const [k, v] of rasc) { const f = tela.querySelector(`.cg-c[data-ff="${CG.c.itens.findIndex(z => z.k === k)}"]`); if (!f) continue; while (f.querySelectorAll("input").length < v.length && f.querySelector("[data-mais]")) f.querySelector("[data-mais]").click(); f.querySelectorAll("input").forEach((x, n) => x.value = v[n] ?? ""); }
      document.activeElement?.blur(); scrollTo(0, y); return; }
    i.subiu = subiu; i.bate = subiu === i.qtd; c.conferida_em = null; pintarCarregar(!!CG.sit).catch(e => console.warn(e)); };
  const extra = async (b, fn, args) => { b.disabled = true; const er = await chamarPz(fn, args); if (er) { erroPz(er); b.disabled = false; return; } CG.extra = false; telaCarregar().catch(e => console.warn(e)); };
  $("#cg-volta").addEventListener("click", () => { CG.aberta = null; desenhar(); });
  tela.querySelectorAll("[data-ok]").forEach(b => b.addEventListener("click", () => { const i = itens[b.dataset.ok]; grava(i, i.qtd ?? 1, b); }));
  tela.querySelectorAll("[data-des]").forEach(b => b.addEventListener("click", () => grava(itens[b.dataset.des], null, b)));
  tela.querySelectorAll("[data-fa]").forEach(b => b.addEventListener("click", () => { CG.falta = itens[b.dataset.fa].k; pintarCarregar(); $("#cg-q")?.focus(); }));
  tela.querySelectorAll("[data-ff]").forEach(f => f.addEventListener("submit", e => { e.preventDefault(); const l = [...f.querySelectorAll("input")];
    if (l.every(c => c.value === "")) { toast("Digite quanto você contou. Se não subiu nada, digite 0."); l[0].focus(); return; }
    grava(itens[f.dataset.ff], Math.round(l.reduce((t, c) => t + Number(c.value) * Number(c.dataset.mult || 1), 0) * 1000) / 1000, f.querySelector("button.bt")); }));
  tela.querySelectorAll("[data-mais]").forEach(b => b.addEventListener("click", () => { const c = b.previousElementSibling.cloneNode(true); c.querySelector("input").value = ""; b.before(c); c.querySelector("input").focus(); }));
  tela.querySelectorAll("[data-tira]").forEach(b => b.addEventListener("click", () => extra(b, "carregar_extra_tirar", { p_id: Number(b.dataset.tira) })));
  $("#cx-abre")?.addEventListener("click", () => { CG.extra = true; pintarCarregar(); $("#cx-d")?.focus(); });
  $("#cx-f")?.addEventListener("submit", e => { e.preventDefault(); extra(e.target.querySelector("button"), "carregar_extra", { p_carga: c.id, p_descricao: $("#cx-d").value, p_qtd: Number($("#cx-q").value), p_unidade: $("#cx-u").value }); });
  $("#cg-fim")?.addEventListener("click", async e => { e.target.disabled = true; const er = await chamarPz("carregar_concluir", { p_carga: c.id });
    if (er) erroPz(er); else toast(dif ? "Conferência concluída com diferença. A logística precisa liberar a saída." : "Carga conferida.", dif ? 6000 : 3500); desenhar(); });
}

// Volta: o que retornou no caminhão, o destino de cada nota e o fechamento da viagem
const NOME_DESTINO = { reentregar: "Entregar de novo", devolver: "Devolver", cancelar: "Cancelar" };
async function telaVolta() {
  const r = await rpcDados("volta_lista"); if (aba !== "volta") return;
  const g = eGestao(), hj = hoje();
  const itensTxt = l => (l || []).filter(i => i.qtd > 0).map(i => `${qtdCurta(i.qtd)} ${esc(i.un || "")} ${esc(i.descricao || i.codigo)}`).join("; ");
  const nota = n => { const sm = n.sigla === "SM", cab = `<h3>${esc(n.cliente)}</h3><p class="notas">${n.sigla ? esc(n.sigla) + " " : ""}${esc(n.doc)} · ${esc(n.cidade || "")}</p>`;
    if (["pendente", "retornar"].includes(n.status)) return `<section class="cartao parada ${n.status}">${cab}<p><b>O motorista não marcou esta parada.</b>${n.obs ? " " + esc(n.obs) : ""}</p>
      ${g ? `<div class="fila"><button class="bt ok" data-marca="1" data-n="${n.id}">Foi entregue</button><button class="bt nao" data-marca="0" data-n="${n.id}">Não foi, voltou tudo</button></div>` : `<p class="pequeno">A logística decide se foi entregue ou se voltou.</p>`}</section>`;
    const sit = `<p><span class="selo ${n.status}">${NOME_STATUS[n.status]}</span>${n.motivo ? " " + esc(n.motivo) : ""}${n.obs ? " · " + esc(n.obs) : ""}</p>`;
    if (n.devolucao_com === "vendedor") return `<section class="cartao parada com_vendedor">${cab}${sit}<p>A mercadoria está com <b>${esc(n.vendedor || "o vendedor")}</b>. Aparece aqui para conferir quando for devolvida.</p></section>`;
    if (!n.volta_em) return `<section class="cartao parada ${n.status}">${cab}${sit}<form data-conf="${n.id}">
      ${n.itens.length ? `<fieldset class="devol"><legend>Quanto voltou de verdade?</legend>${n.itens.map(i => `<div class="dv-linha"><label for="vt-${n.id}-${i.n}">${esc(i.descricao || i.codigo)}<span class="pequeno">${i.esperada != null ? `o motorista informou ${qtdCurta(i.esperada)} ${esc(i.un || "")}` : `na nota: ${qtdCurta(i.nota)} ${esc(i.un || "")}`}</span></label>
        <div class="dv-ent"><input id="vt-${n.id}-${i.n}" data-i="${i.n}" type="number" inputmode="decimal" min="0" max="${i.nota}" step="${/^KG$/i.test((i.un || "").trim()) ? "0.001" : "1"}" value="${i.esperada ?? ""}" required><span>${esc(i.un || "")}</span></div></div>`).join("")}</fieldset>` : `<p class="pequeno">Nota sem a lista de itens: confira pela nota impressa.</p>`}
      <button class="bt">Conferi o que voltou</button></form></section>`;
    const dif = (n.voltou || []).filter(v => { const i = n.itens.find(x => x.n === v.n); return i?.esperada != null && Number(i.esperada) !== Number(v.qtd); });
    const volt = `<p>Voltou: ${itensTxt(n.voltou) || (n.voltou?.length ? "<b>nada</b>" : "a nota inteira")}. <span class="pequeno">Conferido por ${esc(n.volta_nome || "—")} em ${horaBR(n.volta_em)}.</span></p>${dif.length ? `<p class="erro"><b>Diferença:</b> ${dif.map(v => { const i = n.itens.find(x => x.n === v.n); return `${esc(v.descricao || v.codigo)}: motorista informou ${qtdCurta(i.esperada)}, voltou ${qtdCurta(v.qtd)} ${esc(v.un || "")}`; }).join("; ")}.</p>` : ""}`;
    const nada = n.voltou?.length && !n.voltou.some(v => v.qtd > 0);
    return `<section class="cartao parada ${n.destino ? "entregue" : n.status}">${cab}${sit}${volt}
      ${n.destino ? `<p><b>Destino: ${NOME_DESTINO[n.destino]}.</b>${n.destino === "reentregar" ? ` ${n.status === "parcial" ? "A sobra já" : "Já"} está em Montar carga.` : ""}</p>` : g ? `<p style="margin-bottom:4px"><b>${sm ? "O que o Henrique decidiu?" : "O que fazer com esta nota?"}</b></p><div class="fila">${nada ? "" : `<button class="bt" data-dest="reentregar" data-n="${n.id}">${sm ? "Entregar de novo, com a mesma nota" : "Entregar de novo"}</button>`}${sm && n.status === "nao_entregue" ? "" : `<button class="bt sec" data-dest="devolver" data-n="${n.id}">${sm ? "Devolver a parte que voltou" : "Devolver"}</button>`}${n.status === "nao_entregue" ? `<button class="bt sec" data-dest="cancelar" data-n="${n.id}">${sm ? "Recusa aceita: cancelar a nota" : "Cancelar a nota"}</button>` : ""}</div>${sm ? `<p class="pequeno">Santa Massa: combine antes com o Henrique. Ele cancela a nota ou, se for de novo, prorroga o boleto.</p>` : ""}` : `<p class="pequeno">Conferida. O destino é com a logística.</p>`}
      ${g ? `<p class="pequeno" style="margin:6px 0 0"><button class="link" data-desf="${n.id}">${n.destino ? "mudar o destino" : "conferir de novo"}</button></p>` : ""}</section>`; };
  tela.innerHTML = `<h1>Volta</h1><p class="sub">Confira o que voltou no caminhão${g ? ", decida o destino de cada nota e feche a viagem" : ""}.</p>
    ${r.viagens.map(v => { const aberto = telaVolta.ab?.has(v.id) ?? (!!v.chegou_em || v.data < hj); return `<details class="cartao" data-v="${v.id}" ${aberto ? "open" : ""}><summary><b>${nomeCarga(v)}</b><div class="pequeno">${v.fechada_em ? "Viagem já fechada, com nota nova para decidir" : v.chegou_em ? "Chegou às " + horaBR(v.chegou_em) : v.saiu_em ? "Ainda na rua, saiu às " + horaBR(v.saiu_em) : "Sem registro de saída"} · ${v.entregues} de ${v.total} entregues${v.com_vendedor ? ` · ${v.com_vendedor} com o vendedor` : ""}${v.abertas ? ` · <b>${plural(v.abertas, "nota para decidir", "notas para decidir")}</b>` : ""}</div></summary>
      ${v.notas.map(nota).join("") || `<p>Tudo entregue, nada voltou.</p>`}
      ${g && !v.fechada_em ? `<button class="bt" data-fecha="${v.id}" ${v.abertas ? "disabled" : ""}>Fechar a viagem</button>${v.abertas ? `<p class="pequeno">Para fechar, falta decidir ${plural(v.abertas, "nota", "notas")}.</p>` : ""}` : ""}</details>`; }).join("") || `<p class="vazio">Nenhuma viagem para fechar.</p>`}
    ${r.acertos?.length ? `<h2>Notas para acertar (${r.acertos.length})</h2><p class="pequeno">O app não mexe no K2 nem no portal da Santa Massa. Avícola: faça no K2 e marque aqui. Santa Massa: acerte com o Henrique e marque aqui.</p>${r.acertos.map(a => `<div class="cartao"><b>${a.destino === "reentregar" ? "Prorrogar o boleto" : a.destino === "cancelar" ? "Cancelar" : "Devolver"}: ${a.sigla ? esc(a.sigla) + " " : ""}${esc(a.doc)}</b> · ${esc(a.cliente)}, ${esc(a.cidade || "")}<p class="pequeno">${itensTxt(a.voltou) || (a.voltou?.length ? "Nada voltou: a mercadoria faltou na conferência." : "Nota inteira")}${a.destino === "reentregar" ? ". A entrega de novo já está em Montar carga." : ""}</p><div class="fila"><button class="bt sec" data-ac="${a.id}">${a.sigla === "SM" ? a.destino === "reentregar" ? "Boleto prorrogado" : "Já acertei com o Henrique" : "Já acertei no K2"}</button><button class="link" data-desf="${a.id}">mudar o destino</button></div></div>`).join("")}` : ""}`;
  const faz = async (b, fn, args, msg) => { b.disabled = true; const er = await chamarPz(fn, args); if (er) { erroPz(er); if (!er.code) { b.disabled = false; return; } } else if (msg) toast(msg);
    const y = scrollY; telaVolta.ab = new Set([...tela.querySelectorAll("details[data-v][open]")].map(d => Number(d.dataset.v))); await telaVolta().catch(e => { console.warn(e); b.disabled = false; }); scrollTo(0, y); };
  tela.querySelectorAll("[data-marca]").forEach(b => b.addEventListener("click", () => faz(b, "volta_marcar", { p_entrega: Number(b.dataset.n), p_entregue: b.dataset.marca === "1" })));
  tela.querySelectorAll("[data-conf]").forEach(f => f.addEventListener("submit", e => { e.preventDefault(); faz(f.querySelector("button"), "volta_conferir", { p_entrega: Number(f.dataset.conf), p_itens: [...f.querySelectorAll("[data-i]")].map(i => ({ n: Number(i.dataset.i), qtd: Number(i.value) })) }); }));
  tela.querySelectorAll("[data-dest]").forEach(b => b.addEventListener("click", () => faz(b, "volta_decidir", { p_entrega: Number(b.dataset.n), p_destino: b.dataset.dest }, b.dataset.dest === "reentregar" ? (b.textContent.includes("mesma nota") ? "Voltou para Montar carga. Falta pedir ao Henrique para prorrogar o boleto." : "Voltou para Montar carga.") : "Anotado em Notas para acertar.")));
  tela.querySelectorAll("[data-desf]").forEach(b => b.addEventListener("click", () => faz(b, "volta_desfazer", { p_entrega: Number(b.dataset.desf) })));
  tela.querySelectorAll("[data-ac]").forEach(b => b.addEventListener("click", () => faz(b, "volta_acertar", { p_entrega: Number(b.dataset.ac) })));
  tela.querySelectorAll("[data-fecha]").forEach(b => b.addEventListener("click", () => faz(b, "carga_fechar", { p_carga: Number(b.dataset.fecha) }, "Viagem fechada.")));
}

// ---------- Montar carga (gestores) ----------
// Em que pé está cada pedido aberto (pesagem e observação), pelas regras do Pode faturar
// Corte da Avícola às 17h (Marcelo, 02/01/2027): quem calcula é o banco (corte_lista). Vem só para pedido que entrou depois do corte, ou em dia sem expediente.
const corteVivo = c => c && (c.ok_em || c.sai_em > hoje()) ? c : null; // pedido antigo, que já podia ter saído, não leva aviso
const diaCurto = d => dataBR(d).slice(0, 5), corteMot = c => c.parado ? "Entrou em dia sem expediente" : "Passou do corte das 17h", corteTxt = c => c.ok_em ? `${corteMot(c)}. Autorizado${c.ok_por ? " por " + esc(c.ok_por) : ""}, ${horaBR(c.ok_em)}` : `${corteMot(c)}: fatura em ${diaCurto(c.fatura_em)}, sai em ${diaCurto(c.sai_em)}`;
async function situacaoPedidos() { try { const { data } = await sb.rpc("faturar_lista"); return new Map((data?.pedidos || []).map(p => [Number(p.id), { ...p, corte: corteVivo(data.corte?.[p.id]) }])); } catch { return new Map(); } }
function seloSitu(e, situ) {
  if (!e.velis_pedido_id || temNota(e)) return "";
  const p = situ.get(Number(e.velis_pedido_id)); if (!p) return "";
  const t = p.pesaveis && p.situacao !== "pesado" ? ["semplaca", "falta pesar, peso do pedido"] : p.pix === "falta" ? ["semplaca", p.situacao === "pesado" ? "pesado, falta o Pix" : "falta o Pix"] : p.situacao === "pesado" ? ["entregue", "pesado"] : null;
  return `${t ? `<div><span class="selo ${t[0]}">${t[1]}</span></div>` : ""}${p.obs ? `<div class="pequeno ${p.alerta ? "alerta" : ""}">${esc(p.obs)}</div>` : ""}`;
}
const tipoVeiculo = v => (v.descricao || "veículo").split("(")[0].replace(new RegExp("\\b" + inic(v.placa) + "\\b"), "").trim() || "veículo";
// Menor primeiro. Sem capacidade cadastrada não dá para sugerir. Caixas de pão: limites aproximados.
function sugerirVeiculos(veics, cargasDia, peso, cx) {
  const fora = [], livres = [];
  for (const v of (veics || []).filter(v => v.ativo)) { const em = cargasDia.find(c => c.placa === v.placa);
    const pq = v.em_manutencao ? "na oficina" : em ? `já na carga ${esc(em.regiao || em.id)}` : !Number(v.capacidade_kg) ? "sem capacidade cadastrada" : "";
    if (pq) fora.push({ v, pq }); else livres.push({ ...v, capacidade_kg: Number(v.capacidade_kg) }); }
  livres.sort((a, b) => a.capacidade_kg - b.capacidade_kg || a.placa.localeCompare(b.placa));
  return { peso, cx, livres, fora, cabem: livres.filter(v => v.capacidade_kg >= peso && !(cx > (limiteCaixasSm(v) ?? Infinity))) };
}
async function telaMontar() {
  const st = telaMontar.f || (telaMontar.f = { de: "", ate: "", cidade: "", empresa: "", rota: "", marcadas: new Set(), viagem: proximoDiaUtil(hoje()) });
  await atualizarFila();
  const [{ data }, { data: abertas0 }, { data: pess }, { data: rotasL }, coord, situ] = await Promise.all([
    sb.from("entregas").select("id,empresa_id,nota_k2,faturado_em,pedido_k2,velis_pedido_id,pedido_em,aviso,valor,volumes,peso_calc_kg,itens_sem_peso,emissao,placa_nota,pendencia,saida_prevista,veiculo_previsto,cliente_id,clientes(nome,cidade,uf,bairro,cnpj),empresas(codigo,nome,sigla)" + (CONFIG.etapas ? ",reentrega_de" : "")).is("carga_id", null).eq("status", "pendente").order("emissao").limit(2000),
    sb.from("cargas").select(`id,data,placa,motorista_id,regiao,rota_id,saiu_em${CONFIG.etapas ? ",fechada_em" : ""},entregas(id,empresa_id,cliente_id,nota_k2,pedido_k2,velis_pedido_id,status,peso_calc_kg,clientes(nome,cidade))`).gte("data", addDias(hoje(), -3)).order("data").order("id"),
    sb.from("pessoas").select("id,nome"), sb.from("rotas").select("*").eq("ativo", true).order("nome"), mapaCoord(), situacaoPedidos()]);
  const abertas = CONFIG.etapas ? (abertas0 || []).filter(c => !c.saiu_em) : abertas0; // a que já saiu não recebe mais nada
  const rota = (rotasL || []).find(r => String(r.id) === String(st.rota)) || null;
  const nomeP = id => pess?.find(x => x.id === id)?.nome || "";
  const { data: veics } = await sb.from("veiculos").select("placa,descricao,capacidade_kg,ativo,em_manutencao");
  const capDe = placa => Number(veics?.find(v => v.placa === placa)?.capacidade_kg) || null;
  const pesoCarga = c => (c.entregas || []).reduce((t, e) => t + Number(e.peso_calc_kg || 0), 0);
  const todas = data || [], smFila = todas.filter(e => e.empresa_id === 2);
  // Caixas da Santa Massa (empresa 2): ocupam o baú antes de pesar, então limitam van e Bongo
  const idsSm = [...todas, ...(abertas || []).flatMap(c => c.entregas || [])].filter(e => e.empresa_id === 2).map(e => e.id), caixasSm = new Map();
  for (let j = 0; j < idsSm.length; j += 200) { const { data: its } = await sb.from("entrega_itens").select("entrega_id,unidade,quantidade").in("entrega_id", idsSm.slice(j, j + 200)).limit(5000);
    (its || []).forEach(i => { if (String(i.unidade).toUpperCase() === "CX") caixasSm.set(i.entrega_id, (caixasSm.get(i.entrega_id) || 0) + Number(i.quantidade || 0)); }); }
  const somaCx = l => l.reduce((t, e) => t + (caixasSm.get(e.id) || 0), 0);
  const cidades = [...new Set(todas.map(e => e.clientes?.cidade).filter(Boolean))].sort();
  const vis = todas.filter(e => (!st.de || diaDoc(e) >= st.de) && (!st.ate || diaDoc(e) <= st.ate) && (!st.cidade || e.clientes?.cidade === st.cidade) && (!st.empresa || String(e.empresa_id) === st.empresa) && (!rota || naRota(rota, e.clientes, rotasL)))
    .sort(rota ? (a, b) => compararRota(rota)(a.clientes, b.clientes) || diaDoc(a).localeCompare(diaDoc(b))
      : (a, b) => ((a.clientes?.cidade || "") + (a.clientes?.nome || "") + diaDoc(a)).localeCompare((b.clientes?.cidade || "") + (b.clientes?.nome || "") + diaDoc(b)));
  const corteDe = e => e.velis_pedido_id && !temNota(e) ? situ.get(Number(e.velis_pedido_id))?.corte || null : null;
  // equilíbrio: cargas de hoje em diante, por dia
  const dias = [...new Set((abertas || []).filter(c => c.data >= hoje()).map(c => c.data))];
  const nomeC = c => `${dataBR(c.data)} · ${esc(c.regiao || "carga " + c.id)} · ${esc(c.placa ? inic(c.placa) : "sem veículo")}`;
  const equis = dias.map(d => sugerirEquilibrio((abertas || []).filter(c => c.data === d), capDe, coord)).filter(q => q.sug.length);
  const sugs = equis.flatMap(q => q.sug);
  // Redes: só o que pode sair na data da viagem escolhida, com os filtros de data e empresa da tela
  const avRedes = CONFIG.redes ? avaliarRedes(todas.filter(e => (!st.de || diaDoc(e) >= st.de) && (!st.ate || diaDoc(e) <= st.ate) && (!st.empresa || String(e.empresa_id) === st.empresa) && (!e.saida_prevista || e.saida_prevista === st.viagem)), rotasL, coord, somaCx) : [];
  for (const id of [...st.marcadas]) if (!todas.some(e => e.id === id)) st.marcadas.delete(id);
  const marc = todas.filter(e => st.marcadas.has(e.id));
  const soma = (arr, k) => arr.reduce((t, e) => t + Number(e[k] || 0), 0);
  const resumo = `${plural(marc.length, "pedido ou nota", "pedidos e notas")} · ${new Set(marc.map(e => e.cliente_id)).size} clientes · ${kg(soma(marc, "peso_calc_kg"))}${marc.some(e => e.itens_sem_peso) ? ` (${marc.filter(e => e.itens_sem_peso).length} nota(s) com item sem peso)` : ""} · ${brl(soma(marc, "valor"))}${marc.length ? " · " + [...new Set(marc.map(e => sigla(e.empresas)))].join(" + ") : ""}`;
  // Peso por placa da nota x capacidade: cadastrada, ou a referência de um Bongo (estimativa do Marcelo: 1.600 a 1.800 kg). Só avisa; não divide sozinho.
  const porPlaca = new Map(); for (const e of todas) if (e.placa_nota) porPlaca.set(e.placa_nota, (porPlaca.get(e.placa_nota) || 0) + Number(e.peso_calc_kg || 0));
  const alertasPlaca = [...porPlaca].map(([pl, k]) => { const cap = capDe(pl);
    if (cap) return k > cap ? `<b>${esc(inic(pl))}</b> (${esc(pl)}): ${kg(k)} nas notas, acima da capacidade cadastrada de ${kg(cap)}.` : "";
    return k > REF_BONGO ? `<b>${esc(inic(pl))}</b> (${esc(pl)}): ${kg(k)} nas notas, acima de ${kg(REF_BONGO)}, o limite de um Bongo (estimativa; capacidade não cadastrada). Pode precisar de 2 caminhões.`
      : k > REF_BONGO_ALERTA ? `<b>${esc(inic(pl))}</b> (${esc(pl)}): ${kg(k)} nas notas, perto do limite de um Bongo (${kg(REF_BONGO_ALERTA)} a ${kg(REF_BONGO)}, estimativa).` : ""; }).filter(Boolean);
  tela.innerHTML = `<h1>Montar carga</h1><p class="sub">${plural(todas.length, "pedido ou nota", "pedidos e notas")} aguardando carga${todas.some(e => !temNota(e)) ? ` (${todas.filter(e => !temNota(e)).length} ainda sem nota)` : ""}. Filtre, marque o que vai no caminhão e crie a carga. O app sugere o veículo pelo peso, e a placa escolhida aparece em Pode faturar.</p>
    ${FILA_PED.erro ? `<p class="alerta">Não consegui atualizar os pedidos do Velis agora. A lista pode estar incompleta. <button class="link" id="m-tenta">tentar de novo</button></p>` : FILA_PED.info?.lido_em ? `<p class="pequeno">Velis lido às ${horaBR(FILA_PED.info.lido_em)}.</p>` : ""}
    ${minhasEmpresas.includes(2) ? `<p class="pequeno">Santa Massa: ${smFila.length ? `${plural(smFila.length, "nota", "notas")} aguardando carga, a última emitida em ${dataBR(smFila.map(diaDoc).sort().pop())}` : "nenhuma nota aguardando carga"}. <button class="link" id="m-sm">colar a tela do portal</button></p>` : ""}
    <p id="m-novos" hidden><button class="bt sec mini" id="m-ver">Chegaram mudanças do Velis: atualizar a lista</button></p>
    ${alertasPlaca.map(a => `<p class="alerta">Peso por placa da nota: ${a}</p>`).join("")}
    ${equis.length ? htmlEquilibrio({ sug: sugs }, nomeC) : ""}
    ${htmlRedes(avRedes)}
    <div class="cartao"><div class="fila" style="flex-wrap:wrap">
      <div><label for="m-rota">Rota</label><select id="m-rota"><option value="">Todas as cidades</option>${(rotasL || []).map(r => `<option value="${r.id}" ${String(r.id) === String(st.rota) ? "selected" : ""}>${esc(r.nome)}${r.a_confirmar ? " (a confirmar)" : ""}</option>`).join("")}</select></div>
      <div><label for="m-de">Data de</label><input type="date" id="m-de" value="${st.de}"></div>
      <div><label for="m-ate">até</label><input type="date" id="m-ate" value="${st.ate}"></div>
      <div><label for="m-cid">Cidade</label><select id="m-cid"><option value="">Todas</option>${cidades.map(c => `<option ${c === st.cidade ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
      <div><label for="m-emp">Empresa</label><select id="m-emp"><option value="">Todas</option>${empresas.filter(x => minhasEmpresas.includes(x.id)).map(x => `<option value="${x.id}" ${String(x.id) === st.empresa ? "selected" : ""}>${esc(sigla(x))}</option>`).join("")}</select></div>
    </div>${rota ? `<p class="pequeno">Rota <b>${esc(rota.nome)}</b>: ${rota.cidades.map(esc).join(" → ")}${(rota.ufs || []).length ? " + outras cidades de " + rota.ufs.map(esc).join(", ") : ""}. A lista já está na ordem da rota (cidades e bairros) e a carga nasce nela. Costuma sair: ${rota.dias_sugeridos.length ? rota.dias_sugeridos.map(d => DIAS_SEM[d]).join(", ") : "sem dia fixo"} (só sugestão).${rota.a_confirmar ? " Ordem ainda a confirmar em Rotas." : ""}</p>` : ""}</div>
    <p class="pequeno"><button class="link" id="m-todas">marcar as ${vis.length} da lista</button> · <button class="link" id="m-nenhuma">desmarcar tudo</button></p>
    <div class="scroll"><table><thead><tr><th><input type="checkbox" id="m-tudo" title="Marcar ou desmarcar todas da lista" aria-label="Marcar ou desmarcar todas da lista" ${vis.length && vis.every(e => st.marcadas.has(e.id)) ? "checked" : ""} ${vis.length ? "" : "disabled"}></th><th>Emp.</th><th>Data</th><th>Nota ou pedido</th><th>Cliente</th><th>Cidade</th><th title="Placa que veio na nota. Nota da Avícola sem placa pode ser retirada pelo cliente ou carga montada de última hora.">Placa na nota</th><th class="v">Peso</th><th class="v">Valor</th></tr></thead><tbody>
    ${vis.map(e => `<tr><td><input type="checkbox" data-id="${e.id}" ${st.marcadas.has(e.id) ? "checked" : ""} aria-label="Incluir ${esc(docEnt(e))}"></td><td><b>${esc(sigla(e.empresas))}</b></td><td>${dataBR(diaDoc(e))}</td><td>${esc(docCurto(e))}${e.reentrega_de ? `<div><span class="selo retornar">entregar de novo</span></div>` : ""}</td><td>${esc(e.clientes?.nome)}<div class="pequeno">${esc(e.clientes?.bairro || "")}</div>${seloSitu(e, situ)}${corteDe(e) ? `<div class="pequeno ${corteDe(e).ok_em ? "" : "alerta"}">${corteTxt(corteDe(e))}${corteDe(e).ok_em ? "" : ` <button class="link" data-corte="${e.velis_pedido_id}">autorizar</button>`}</div>` : ""}${e.aviso ? `<div class="pequeno alerta">${esc(e.aviso)}${e.aviso.startsWith("Este pedido saiu") ? "" : ` <button class="link" data-visto="${e.id}">já conferi</button>`}</div>` : ""}${e.saida_prevista ? `<div><span class="selo variavel">sai ${dataBR(e.saida_prevista)}${e.veiculo_previsto ? " · " + esc(inic(e.veiculo_previsto)) + " (" + esc(e.veiculo_previsto) + ")" : ""}</span> <button class="link" data-saida="${e.id}">tirar a data</button></div>` : ""}${e.pendencia ? `<div><span class="selo semplaca">pendente</span> <span class="pequeno alerta">${esc(e.pendencia)}</span> <button class="link" data-pend="${e.id}">resolvido</button></div>` : ""}</td><td>${esc(e.clientes?.cidade || "")}/${esc(e.clientes?.uf || "")}</td><td>${e.placa_nota ? esc(e.placa_nota) : !e.nota_k2 ? `<span class="pequeno">vem da carga</span>` : e.empresas?.codigo === "santa_massa" ? `<span class="pequeno">—</span>` : `<span class="selo semplaca" title="Pode ser cliente que retira ou carga de última hora: decida antes de montar">sem placa</span>`}</td><td class="v">${kg(e.peso_calc_kg)}${e.itens_sem_peso ? `<div class="pequeno alerta">${e.itens_sem_peso} item(ns) sem peso</div>` : ""}</td><td class="v">${brl(e.valor)}</td></tr>`).join("") || `<tr><td colspan="9" class="vazio">Nada aguardando carga${todas.length ? " com esses filtros" : ". Os pedidos do Velis entram aqui sozinhos; o que não vier, traga em Importar notas"}.</td></tr>`}
    </tbody></table></div>
    <div class="cartao"><b>Marcadas:</b> <span id="m-res">${resumo}</span>
      <div class="fila" style="flex-wrap:wrap"><div style="flex:2 1 16em"><label for="m-destino">Colocar em</label><select id="m-destino"><option value="">Nova carga</option>${(abertas || []).map(c => `<option value="${c.id}" ${String(c.id) === String(st.destino || "") ? "selected" : ""}>Carga existente: ${dataBR(c.data)} · ${esc(c.regiao || "")} · ${esc(c.placa || "sem veículo")}${c.motorista_id ? " · " + esc(nomeP(c.motorista_id)) : ""} · ${kg(pesoCarga(c))}${capDe(c.placa) ? " de " + kg(capDe(c.placa)) : ""}</option>`).join("")}</select></div>
      <div id="m-viagem-box" ${st.destino ? "hidden" : ""}><label for="m-viagem">Data da viagem</label><input type="date" id="m-viagem" value="${st.viagem}"></div></div>
      <div id="m-ocup"></div><div id="m-vei"></div>
      <p class="erro" id="m-msg"></p><div class="fila" style="flex-wrap:wrap;gap:.5em"><button class="bt" id="m-ok">${st.destino ? "Adicionar à carga" : "Criar carga"}</button><button class="bt sec" id="m-retira" title="O cliente buscou a mercadoria na empresa: a nota sai da fila sem ir para caminhão">Cliente retira</button></div></div>
    <details class="cartao" id="m-ret"><summary>Notas marcadas como "cliente retira" (últimos 15 dias)</summary><div id="m-ret-lista" class="pequeno">Carregando…</div></details>`;
  const f = (id, k) => $(id).addEventListener("change", e => { st[k] = e.target.value; desenhar(); });
  f("#m-rota", "rota"); f("#m-de", "de"); f("#m-ate", "ate");
  tela.querySelectorAll("[data-rede]").forEach(b => b.addEventListener("click", () => { const a = avRedes[Number(b.dataset.rede)], q = b.dataset.quais;
    st.marcadas = new Set((q === "redes" ? a.redes : q === "comuns" ? a.comuns : [...a.comuns, ...a.redes]).map(e => e.id)); st.rota = ""; st.cidade = ""; st.destino = ""; st.rotaRede = q === "redes" ? a.rotaRede.id : a.rota.id;
    desenhar(); toast(`${plural(st.marcadas.size, "pedido ou nota marcado", "pedidos e notas marcados")}. Confira o veículo no fim da lista.`); }));
  tela.querySelectorAll("[data-equi]").forEach(b => b.addEventListener("click", async () => { const s = sugs[Number(b.dataset.equi)];
    if (!confirm(`Passar ${s.paradas.length} cliente(s), ${kg(s.kg)}, para a outra carga?\n\n${s.paradas.map(p => "• " + (p.nome || "") + " (" + p.cidade + ", " + kg(p.kg) + ")").join("\n")}`)) return;
    b.disabled = true; try { await passarNotas(s.paradas, s.de.c.id, s.para.c.id); toast("Notas passadas. Confira a ordem no Romaneio das duas cargas."); } catch (er) { toast("Erro: " + er.message); } desenhar(); })); f("#m-cid", "cidade"); f("#m-emp", "empresa");
  $("#m-viagem").addEventListener("change", e => { st.viagem = e.target.value; CONFIG.redes ? desenhar() : pintarVeiculo(); });
  // Sugestão de veículo (Marcelo, 01/01/2027): o menor que comporta, fora os da oficina e os já em outra carga do dia. Só sugere: quem monta escolhe.
  const pintarVeiculo = () => { const box = $("#m-vei"), c = (abertas || []).find(x => String(x.id) === String(st.destino || "")), m = todas.filter(e => st.marcadas.has(e.id));
    if (c?.placa || !m.length) { st.placa = ""; box.innerHTML = ""; return; }
    const g = sugerirVeiculos(veics, (abertas0 || []).filter(x => x.data === (c?.data || $("#m-viagem").value) && x.id !== c?.id && !x.fechada_em), soma(m, "peso_calc_kg") + (c ? pesoCarga(c) : 0), somaCx([...m, ...(c?.entregas || [])]));
    if (st.placa && !g.livres.some(v => v.placa === st.placa)) st.placa = "";
    const nome = v => `${esc(inic(v.placa))} · ${esc(tipoVeiculo(v))}`, esc2 = g.livres.find(v => v.placa === st.placa), semP = m.filter(e => e.itens_sem_peso).length;
    box.innerHTML = `<p style="margin-bottom:4px"><b>Veículo para ${kg(g.peso)}${g.cx ? ` e ${num(g.cx, 0)} caixas de pão` : ""}</b></p>
      ${g.cabem.length ? `<div class="fatb">${g.cabem.slice(0, 4).map((v, i) => `<button type="button" class="bt mini ${st.placa === v.placa ? "" : "sec"}" data-pl="${esc(v.placa)}" aria-pressed="${st.placa === v.placa}">${nome(v)} · ${num(g.peso / v.capacidade_kg * 100, 0)}%${i ? "" : " · sugerido"}</button>`).join("")}</div>` : `<p class="alerta">Nenhum veículo livre comporta esta carga.${g.livres.length ? ` O maior livre é ${nome(g.livres.at(-1))}, ${kg(g.livres.at(-1).capacidade_kg)}. Divida em duas cargas ou libere um caminhão.` : ""}</p>`}
      <label for="m-placa" class="pequeno">Ou escolha outro</label><select id="m-placa"><option value="">Escolher depois, no Romaneio</option>${g.livres.map(v => `<option value="${esc(v.placa)}" ${v.placa === st.placa ? "selected" : ""}>${nome(v)} · ${esc(v.placa)} · ${kg(v.capacidade_kg)}</option>`).join("")}</select>
      ${esc2 && !g.cabem.includes(esc2) ? `<p class="alerta">${g.peso > esc2.capacidade_kg ? `${esc(inic(esc2.placa))} leva ${kg(esc2.capacidade_kg)}: a carga passa ${kg(g.peso - esc2.capacidade_kg)}.` : `${esc(inic(esc2.placa))} leva cerca de ${limiteCaixasSm(esc2)} caixas de pão: a carga passa disso.`}</p>` : ""}
      ${semP ? `<p class="alerta pequeno">${plural(semP, "pedido tem", "pedidos têm")} item sem peso: a carga real é maior que ${kg(g.peso)}.</p>` : ""}
      ${g.fora.length ? `<p class="pequeno">Fora da sugestão: ${g.fora.map(f => `${esc(inic(f.v.placa))} (${f.pq})`).join(", ")}.</p>` : ""}`;
    box.querySelectorAll("[data-pl]").forEach(b => b.addEventListener("click", () => { st.placa = st.placa === b.dataset.pl ? "" : b.dataset.pl; pintarVeiculo(); }));
    $("#m-placa").addEventListener("change", e => { st.placa = e.target.value; pintarVeiculo(); }); };
  const ocup = () => { pintarVeiculo(); const m = todas.filter(e => st.marcadas.has(e.id)), pm = soma(m, "peso_calc_kg"); const c = (abertas || []).find(x => String(x.id) === String(st.destino || ""));
    $("#m-ocup").innerHTML = c ? `<p class="pequeno">Carga com as marcadas:</p>${barraOcupacao(pesoCarga(c) + pm, capDe(c.placa))}` : ""; };
  ocup();
  tela.querySelectorAll("[data-id]").forEach(c => c.addEventListener("change", ocup));
  $("#m-destino").addEventListener("change", e => { st.destino = e.target.value; $("#m-viagem-box").hidden = !!st.destino; $("#m-ok").textContent = st.destino ? "Adicionar à carga" : "Criar carga"; ocup(); });
  tela.querySelectorAll("[data-id]").forEach(c => c.addEventListener("change", () => { const id = Number(c.dataset.id); c.checked ? st.marcadas.add(id) : st.marcadas.delete(id); const t = $("#m-tudo"); t.checked = vis.every(e => st.marcadas.has(e.id)); t.indeterminate = !t.checked && vis.some(e => st.marcadas.has(e.id));
    const m = todas.filter(e => st.marcadas.has(e.id)); $("#m-res").textContent = `${plural(m.length, "pedido ou nota", "pedidos e notas")} · ${new Set(m.map(e => e.cliente_id)).size} clientes · ${kg(soma(m, "peso_calc_kg"))}${m.some(e => e.itens_sem_peso) ? ` (${m.filter(e => e.itens_sem_peso).length} nota(s) com item sem peso)` : ""} · ${brl(soma(m, "valor"))}`; }));
  const tudo = $("#m-tudo"); tudo.indeterminate = vis.some(e => st.marcadas.has(e.id)) && !tudo.checked;
  tudo.addEventListener("change", () => { vis.forEach(e => tudo.checked ? st.marcadas.add(e.id) : st.marcadas.delete(e.id)); desenhar(); });
  $("#m-sm")?.addEventListener("click", () => { aba = "importar"; montarAbas(); desenhar(); });
  $("#m-todas").addEventListener("click", () => { vis.forEach(e => st.marcadas.add(e.id)); desenhar(); });
  $("#m-nenhuma").addEventListener("click", () => { st.marcadas.clear(); desenhar(); });
  $("#m-retira").addEventListener("click", async ev => {
    const sel = todas.filter(e => st.marcadas.has(e.id));
    if (!sel.length) { $("#m-msg").textContent = "Marque as notas que o cliente buscou na empresa."; return; }
    if (!confirm(`Marcar ${sel.length} nota(s) como "cliente retira"? Elas saem da fila de carga e não vão para o motorista.`)) return;
    ev.target.disabled = true;
    const { error } = await sb.from("entregas").update({ status: "retirado", marcado_em: new Date().toISOString(), observacao: "Cliente retirou na empresa", marcado_por: eu.id }).in("id", sel.map(e => e.id)).is("carga_id", null).eq("status", "pendente");
    if (error) { ev.target.disabled = false; $("#m-msg").textContent = "Erro: " + error.message; return; }
    st.marcadas.clear(); toast(`${sel.length} nota(s) marcadas como "cliente retira".`); telaMontar();
  });
  $("#m-ret").addEventListener("toggle", async () => {
    if (!$("#m-ret").open) return;
    const { data, error } = await sb.from("entregas").select("id,nota_k2,pedido_k2,velis_pedido_id,marcado_em,clientes(nome,cidade),empresas(codigo,nome,sigla)").eq("status", "retirado").is("carga_id", null).gte("marcado_em", addDias(hoje(), -15)).order("marcado_em", { ascending: false }).limit(300);
    const box = $("#m-ret-lista"); if (error) { box.textContent = "Erro: " + error.message; return; }
    box.innerHTML = (data || []).length ? `<table><tbody>${data.map(e => `<tr><td>${esc(sigla(e.empresas))} ${esc(docEnt(e))}</td><td>${esc(e.clientes?.nome)}<div class="pequeno">${esc(e.clientes?.cidade || "")}</div></td><td>${dataBR((e.marcado_em || "").slice(0, 10))}</td><td><button class="link" data-volta="${e.id}">voltar para a fila</button></td></tr>`).join("")}</tbody></table>` : "Nenhuma.";
    box.querySelectorAll("[data-volta]").forEach(b => b.addEventListener("click", async () => {
      const { error: er } = await sb.from("entregas").update({ status: "pendente", marcado_em: null, observacao: null, marcado_por: null }).eq("id", Number(b.dataset.volta)).eq("status", "retirado");
      if (er) { toast("Erro: " + er.message); return; } toast("Nota de volta na fila de carga."); telaMontar(); }));
  });
  lerVelisParaFila(); $("#m-tenta")?.addEventListener("click", desenhar); $("#m-ver")?.addEventListener("click", desenhar);
  tela.querySelectorAll("[data-visto]").forEach(b => b.addEventListener("click", async () => { const { error } = await sb.from("entregas").update({ aviso: null }).eq("id", Number(b.dataset.visto)); toast(error ? "Erro: " + error.message : "Aviso conferido."); if (!error) desenhar(); }));
  tela.querySelectorAll("[data-corte]").forEach(b => b.addEventListener("click", async () => { b.disabled = true; const er = await chamarPz("corte_autorizar", { p_pedido: Number(b.dataset.corte), p_autorizar: true }); if (er) erroPz(er); else toast("Autorizado. Já pode entrar na carga e ser faturado."); desenhar(); }));
  tela.querySelectorAll("[data-saida]").forEach(b => b.addEventListener("click", async () => {
    const { error } = await sb.from("entregas").update({ saida_prevista: null, veiculo_previsto: null }).eq("id", Number(b.dataset.saida)); toast(error ? "Erro: " + error.message : "Data de saída tirada."); if (!error) desenhar(); }));
  tela.querySelectorAll("[data-pend]").forEach(b => b.addEventListener("click", async () => { if (!confirm("Marcar a pendência desta nota como resolvida?")) return;
    const { error } = await sb.from("entregas").update({ pendencia: null }).eq("id", Number(b.dataset.pend)); toast(error ? "Erro: " + error.message : "Pendência resolvida."); if (!error) desenhar(); }));
  $("#m-ok").addEventListener("click", async ev => {
    const sel = todas.filter(e => st.marcadas.has(e.id)); const viagem = $("#m-viagem").value;
    if (!sel.length) { $("#m-msg").textContent = "Marque pelo menos um pedido ou nota."; return; }
    const pend = sel.filter(e => e.pendencia);
    if (pend.length && !confirm(`Atenção: ${pend.length} nota(s) marcada(s) com pendência (${pend.map(docEnt).join(", ")}). Confirmou antes de carregar?`)) return;
    const seg = sel.filter(e => { const p = situ.get(e.velis_pedido_id); return p && (p.pix === "falta" || p.alerta === 1 && !p.liberado); });
    if (seg.length && !confirm(`Atenção à observação de ${plural(seg.length, "pedido", "pedidos")}:\n\n${seg.map(e => `${docEnt(e)}, ${e.clientes?.nome || ""}: ${situ.get(e.velis_pedido_id).obs}`).join("\n")}\n\nColocar na carga mesmo assim?`)) return;
    const destino = Number(st.destino) || null;
    // Marcado pelos botões de Redes: a carga nasce na rota sugerida, se tudo que está marcado couber nela
    const rs = rota ? null : (rotasL || []).find(r => r.id === st.rotaRede), rotaN = rota || (rs && sel.every(e => naRota(rs, e.clientes, rotasL) || rotaDeRede(e.clientes, rotasL) && rs.cidades.includes(semAcentoUp(e.clientes?.cidade))) ? rs : null);
    if (!destino && !viagem) { $("#m-msg").textContent = "Escolha a data da viagem."; return; }
    const diaCarga = destino ? (abertas || []).find(c => c.id === destino)?.data : viagem, tarde = sel.filter(e => { const c = corteDe(e); return c && !c.ok_em && c.sai_em > diaCarga; });
    if (tarde.length) { $("#m-msg").textContent = `${plural(tarde.length, "pedido passou", "pedidos passaram")} do corte e não ${tarde.length === 1 ? "sai" : "saem"} nesta data: ${tarde.map(e => `${docEnt(e)}, ${e.clientes?.nome || ""} (sai em ${diaCurto(corteDe(e).sai_em)})`).join("; ")}. Autorize na lista ou desmarque.`; return; }
    const outraData = sel.filter(e => e.saida_prevista && e.saida_prevista !== (destino ? (abertas || []).find(c => c.id === destino)?.data : viagem));
    if (outraData.length && !confirm(`${outraData.length} nota(s) marcada(s) estão previstas para sair em outro dia (${[...new Set(outraData.map(e => dataBR(e.saida_prevista)))].join(", ")}). Colocar nesta carga mesmo assim?`)) return;
    const btn = ev.target; btn.disabled = true; btn.textContent = destino ? "Adicionando…" : "Criando…";
    let r = { data: { id: destino } }, nova = !destino;
    try {
      let base = 0; const jaNaCarga = new Map();
      if (destino) { const { data: ex } = await sb.from("entregas").select("cliente_id,ordem").eq("carga_id", destino); (ex || []).forEach(x => { base = Math.max(base, x.ordem || 0); if (!jaNaCarga.has(x.cliente_id)) jaNaCarga.set(x.cliente_id, x.ordem); }); }
      else { r = await sb.from("cargas").insert({ data: viagem, placa: st.placa || null, motorista_id: null, ufs: [...new Set(sel.map(e => e.clientes?.uf).filter(Boolean))], regiao: rotaN ? rotaN.nome : [...new Set(sel.map(e => e.clientes?.cidade).filter(Boolean))].join(", "), rota_id: rotaN?.id || null, origem: sel.some(e => e.velis_pedido_id) ? "pedidos" : "xml", criado_por: eu.id }).select("id").single();
        if (r.error) throw r.error; }
      const rotaC = rotaN || (destino ? (rotasL || []).find(r => r.id === (abertas || []).find(c => c.id === destino)?.rota_id) : null);
      const ord = CONFIG.redes && sel.some(e => rotaDeRede(e.clientes, rotasL)) ? ordenarRedes(sel, rotaC, rotasL, coord) : rotaC ? [...sel].sort((a, b) => compararRota(rotaC)(a.clientes, b.clientes)) : [...sel].sort((a, b) => ((a.clientes?.cidade || "") + (a.clientes?.bairro || "") + (a.clientes?.nome || "")).localeCompare((b.clientes?.cidade || "") + (b.clientes?.bairro || "") + (b.clientes?.nome || "")));
      const ordemCli = new Map(jaNaCarga); ord.forEach(e => { if (!ordemCli.has(e.cliente_id)) { base += 10; ordemCli.set(e.cliente_id, base); } });
      for (const [cid, ordem] of ordemCli) { const ids = sel.filter(e => e.cliente_id === cid).map(e => e.id);
        const { error } = await sb.from("entregas").update({ carga_id: r.data.id, ordem }).in("id", ids).is("carga_id", null);
        if (error) { if (nova) { await sb.from("entregas").update({ carga_id: null }).eq("carga_id", r.data.id); await sb.from("cargas").delete().eq("id", r.data.id); } throw error; } }
      const comVei = st.placa; if (destino && comVei) { const { error } = await sb.from("cargas").update({ placa: comVei }).eq("id", destino).is("placa", null); if (error) throw error; }
      if (destino) await ajustarRegiaoCarga(destino);
      st.marcadas.clear();
      st.destino = ""; st.placa = ""; telaRomaneio.f = { carga: r.data.id }; aba = "romaneio"; montarAbas(); desenhar(); toast(nova ? comVei ? `Carga criada com ${inic(comVei)}. Escolha o motorista.` : "Carga criada. Escolha o veículo e o motorista." : "Notas adicionadas à carga.");
    } catch (er) { console.error(er); btn.disabled = false; btn.textContent = "Tentar de novo"; $("#m-msg").textContent = "Erro: " + er.message; }
  });
}

// ---------- Rotas (gestores) ----------
// Rota = cidades na ordem de entrega e, dentro da cidade, bairros na ordem. O dia é só sugestão: nunca trava a carga.
// Rotas vizinhas saem da distância entre as cidades (coordenada aproximada do centro, tabela cidades_coord), sem serviço de mapa externo.
const DIAS_SEM = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const FATOR_ESTRADA = 1.3, VIZINHA_KM = 70; // km de estrada estimados = linha reta x 1,3; vizinha = até ~70 km de estrada
function kmReta(a, b) { const r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lon - a.lon) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2; return 6371 * 2 * Math.asin(Math.sqrt(h)); }
async function mapaCoord() { const { data } = await sb.from("cidades_coord").select("cidade,lat,lon"); return new Map((data || []).map(c => [c.cidade, { lat: Number(c.lat), lon: Number(c.lon) }])); }
function kmCidades(ca, cb, coord) { // menor distância de estrada estimada entre duas listas de cidades
  let m = Infinity; for (const x of ca) for (const y of cb) { const a = coord.get(semAcentoUp(x)), b = coord.get(semAcentoUp(y)); if (a && b) m = Math.min(m, kmReta(a, b) * FATOR_ESTRADA); } return m; }
function rotasVizinhas(r, rotas, coord) {
  return rotas.filter(o => o.id !== r.id && o.ativo).map(o => ({ o, km: kmCidades(r.cidades, o.cidades, coord) })).filter(x => x.km <= VIZINHA_KM).sort((a, b) => a.km - b.km); }
// posição de uma nota na rota: cidade, depois bairro cadastrado (bairro fora da lista vai para o fim da cidade), depois bairro e nome
function chaveRota(rota, cli) {
  const cid = semAcentoUp(cli?.cidade), ic = rota ? rota.cidades.indexOf(cid) : -1, bs = (rota?.bairros || {})[cid] || [], b = semAcentoUp(cli?.bairro);
  let ib = bs.findIndex(x => x === b); if (ib < 0 && b) ib = bs.findIndex(x => b.includes(x) || x.includes(b));
  return [ic < 0 ? 999 : ic, ib < 0 ? 999 : ib, b, semAcentoUp(cli?.nome)]; }
const soDig = v => (v || "").replace(/\D/g, "");
// rota por cliente (Redes, lista de CNPJs) tem prioridade: cliente de rede não cai na rota da cidade
// exceção: cidade em cidades_vencem_redes de uma rota (Litoral) leva a loja de rede para essa rota
function naRota(rota, cli, todas) { const cn = soDig(cli?.cnpj), cid = semAcentoUp(cli?.cidade);
  const venceRede = o => o.ativo && (o.cidades_vencem_redes || []).includes(cid);
  if ((rota.cnpjs || []).length) return !!cn && rota.cnpjs.includes(cn) && !(todas || []).some(o => o.id !== rota.id && venceRede(o));
  if (cn && !venceRede(rota) && (todas || []).some(o => o.ativo && o.id !== rota.id && (o.cnpjs || []).includes(cn))) return false;
  return rota.cidades.includes(semAcentoUp(cli?.cidade)) || (rota.ufs || []).includes((cli?.uf || "").toUpperCase()); }
function compararRota(rota) { return (a, b) => { const x = chaveRota(rota, a), y = chaveRota(rota, b);
  for (let i = 0; i < 4; i++) { if (x[i] < y[i]) return -1; if (x[i] > y[i]) return 1; } return 0; }; }

async function telaRotas() {
  const st = telaRotas.f || (telaRotas.f = { aberta: null });
  const [{ data: rotas }, coord, { data: clis }, { data: devs }] = await Promise.all([
    sb.from("rotas").select("*").order("nome"), mapaCoord(),
    sb.from("clientes").select("id,nome,cidade,uf,bairro,cnpj,entregar_primeiro,entregar_primeiro_motivo,entregar_primeiro_obs").order("nome"),
    sb.from("entregas").select("cliente_id,status,marcado_em,motivos(codigo)").in("status", ["nao_entregue", "parcial", "retornar"]).gte("marcado_em", addDias(hoje(), -90)).limit(3000)]);
  const rs = rotas || [], cl = clis || [];
  const cidadeRotas = new Map(); rs.filter(r => r.ativo).forEach(r => r.cidades.forEach(c => cidadeRotas.set(c, [...(cidadeRotas.get(c) || []), r.nome])));
  const cidadesCli = [...new Set(cl.map(c => semAcentoUp(c.cidade)).filter(Boolean))].sort();
  const semRota = [...new Set(cl.filter(c => c.cidade && !rs.some(r => r.ativo && naRota(r, c, rs))).map(c => semAcentoUp(c.cidade)))].sort();
  const emDuas = [...cidadeRotas].filter(([, n]) => n.length > 1);
  const todasCid = [...new Set([...coord.keys(), ...cidadesCli, ...rs.flatMap(r => r.cidades)])].sort();
  const bairrosDe = cid => [...new Set(cl.filter(c => semAcentoUp(c.cidade) === cid).map(c => semAcentoUp(c.bairro)).filter(Boolean))].sort();
  const NOME_MOT = { horario: "Horário de recebimento", temperatura: "Temperatura da mercadoria", outro: "Outro" };
  const devCli = new Map(); for (const d of devs || []) { const m = d.motivos?.codigo; if (m !== "horario" && m !== "temperatura") continue;
    const x = devCli.get(d.cliente_id) || { horario: 0, temperatura: 0 }; x[m]++; devCli.set(d.cliente_id, x); }
  const marcados = cl.filter(c => c.entregar_primeiro);
  const cartao = r => { const viz = rotasVizinhas(r, rs, coord), semCoord = r.cidades.filter(c => !coord.has(c)), aberta = st.aberta === r.id;
    return `<div class="cartao"><div class="fila" style="justify-content:space-between;align-items:center;flex-wrap:wrap">
      <h2 style="margin:0">${esc(r.nome)} ${r.a_confirmar ? '<span class="selo semplaca">a confirmar</span>' : ""}${r.ativo ? "" : ' <span class="selo">desativada</span>'}</h2>
      <button class="bt sec mini" style="flex:0 0 auto;width:auto" data-abrir="${r.id}">${aberta ? "Fechar" : "Editar"}</button></div>
      <p><b>Ordem:</b> ${r.cidades.map((c, i) => `${i + 1}. ${esc(c)}${(r.bairros?.[c] || []).length ? ` <span class="pequeno">(${r.bairros[c].length} bairros na ordem)</span>` : ""}`).join(" → ") || "<i>sem cidades</i>"}${(r.ufs || []).length ? ` <span class="pequeno">+ qualquer outra cidade de ${r.ufs.map(esc).join(", ")} (no fim)</span>` : ""}</p>
      ${(r.cidades_vencem_redes || []).length ? `<p class="pequeno">Loja de rede em ${r.cidades_vencem_redes.map(esc).join(", ")} vai nesta rota, não na rota de redes.</p>` : ""}
      ${(r.cnpjs || []).length ? `<p class="pequeno">Rota por cliente: <b>${r.cnpjs.length} lojas</b> (CNPJ). Essas notas saem desta rota e não da rota da cidade.${(() => { const m = cl.filter(c => r.cnpjs.includes(soDig(c.cnpj))); return m.length ? " Já no app: " + m.map(c => esc(c.nome) + " (" + esc(c.cidade || "") + ")").join(", ") + "." : ""; })()}</p>` : ""}
      <p class="pequeno">Costuma sair: ${r.dias_sugeridos.length ? r.dias_sugeridos.map(d => DIAS_SEM[d]).join(", ") : "sem dia fixo"} (só sugestão; o dia de cada carga é livre).${r.obs ? " · " + esc(r.obs) : ""}</p>
      <p class="pequeno">Pode dividir carga com (pela distância entre as cidades): ${viz.length ? viz.map(v => `<b>${esc(v.o.nome)}</b> ~${num(v.km, 0)} km`).join(", ") : "nenhuma rota a menos de " + VIZINHA_KM + " km"}.${semCoord.length ? ` <span class="alerta">Sem coordenada (fora da conta): ${semCoord.map(esc).join(", ")}.</span>` : ""}</p>
      ${aberta ? `<div class="sem-impr" style="border-top:1px solid #ddd;padding-top:.6em">
        <div class="fila" style="flex-wrap:wrap;align-items:flex-end"><div style="flex:2 1 14em"><label for="ro-nome">Nome</label><input id="ro-nome" value="${esc(r.nome)}"></div>
          <div style="flex:3 1 18em"><label for="ro-obs">Observação</label><input id="ro-obs" value="${esc(r.obs || "")}"></div></div>
        <p class="pequeno" style="margin:.6em 0 .2em">Costuma sair (só sugestão):</p><div class="fila" style="flex-wrap:wrap;gap:.8em">${DIAS_SEM.map((d, i) => `<label class="pequeno"><input type="checkbox" style="width:auto;display:inline" data-dia="${i}" ${r.dias_sugeridos.includes(i) ? "checked" : ""}> ${d}</label>`).join("")}</div>
        <h3>Cidades na ordem de entrega</h3>
        <div class="scroll"><table><tbody>${r.cidades.map((c, i) => `<tr><td>${i + 1}</td><td><b>${esc(c)}</b>
          <div class="pequeno">Bairros na ordem: ${(r.bairros?.[c] || []).map((b, j) => `<span style="white-space:nowrap">${j + 1}. ${esc(b)} <button class="link" data-bsob="${esc(c)}|${j}" aria-label="Subir bairro">↑</button><button class="link" data-btira="${esc(c)}|${j}" aria-label="Tirar bairro">✕</button></span>`).join(" · ") || "nenhum (ficam em ordem alfabética)"}</div>
          <div class="fila" style="gap:.3em;margin-top:.2em"><input data-bnovo="${esc(c)}" list="ro-b-${i}" placeholder="bairro" style="max-width:14em"><datalist id="ro-b-${i}">${bairrosDe(c).filter(b => !(r.bairros?.[c] || []).includes(b)).map(b => `<option value="${esc(b)}">`).join("")}</datalist><button class="bt sec mini" style="flex:0 0 auto;width:auto" data-badd="${esc(c)}">+ bairro</button></div></td>
          <td style="white-space:nowrap"><button class="bt sec mini" data-cmov="${i}" data-dir="-1" ${i === 0 ? "disabled" : ""} aria-label="Subir">↑</button> <button class="bt sec mini" data-cmov="${i}" data-dir="1" ${i === r.cidades.length - 1 ? "disabled" : ""} aria-label="Descer">↓</button> <button class="bt sec mini" data-ctira="${i}" aria-label="Tirar ${esc(c)}">✕</button></td></tr>`).join("")}</tbody></table></div>
        <div class="fila" style="flex-wrap:wrap;align-items:flex-end;margin-top:.4em"><div style="flex:1 1 14em"><label for="ro-cid">Acrescentar cidade no fim</label><input id="ro-cid" list="ro-cids" placeholder="ex.: TREMEMBE"><datalist id="ro-cids">${todasCid.filter(c => !r.cidades.includes(c)).map(c => `<option value="${esc(c)}">`).join("")}</datalist></div><div><button class="bt sec" id="ro-cadd">Acrescentar</button></div></div>
        <h3>Lojas da rota por cliente (CNPJ)</h3><p class="pequeno">Use só para rota de redes. ${(r.cnpjs || []).map(c => `<span style="white-space:nowrap">${esc(c)}${(() => { const m = cl.find(x => soDig(x.cnpj) === c); return m ? " " + esc(m.nome) : ""; })()} <button class="link" data-cntira="${esc(c)}" aria-label="Tirar CNPJ">✕</button></span>`).join(" · ") || "nenhuma"}</p>
        <div class="fila" style="gap:.3em"><input id="ro-cnpj" placeholder="CNPJ da loja" style="max-width:16em"><button class="bt sec mini" style="flex:0 0 auto;width:auto" id="ro-cnadd">+ loja</button></div>
        <div class="fila" style="flex-wrap:wrap;gap:1em;margin-top:.6em"><label class="pequeno"><input type="checkbox" style="width:auto;display:inline" id="ro-conf" ${r.a_confirmar ? "" : "checked"}> rota conferida (tira o "a confirmar")</label>
          <label class="pequeno"><input type="checkbox" style="width:auto;display:inline" id="ro-ativo" ${r.ativo ? "checked" : ""}> ativa</label></div>
        <p><button class="bt" id="ro-salvar">Salvar nome, observação e dias</button></p></div>` : ""}</div>`; };
  tela.innerHTML = `<h1>Rotas de entrega</h1>
    <p class="sub">Cada rota tem as cidades na ordem de entrega e, dentro de cada cidade, os bairros na ordem. Em <b>Montar carga</b>, ao escolher a rota, as notas já entram nessa sequência; no Romaneio as setas continuam valendo. O dia é só sugestão.</p>
    ${rs.some(r => r.a_confirmar) ? `<p class="alerta pequeno">${rs.filter(r => r.a_confirmar).length} rota(s) a confirmar: rascunho tirado das regiões do app. Confira a ordem das cidades e marque "rota conferida".</p>` : ""}
    ${semRota.length ? `<p class="alerta pequeno">Cidades de clientes fora de qualquer rota: ${semRota.map(esc).join(", ")}.</p>` : ""}
    ${emDuas.length ? `<p class="pequeno">Cidades em mais de uma rota: ${emDuas.map(([c, n]) => `${esc(c)} (${n.map(esc).join(", ")})`).join("; ")}.</p>` : ""}
    <p class="sem-impr"><button class="bt sec" id="ro-nova">+ Nova rota</button></p>
    ${rs.map(cartao).join("") || `<p class="vazio">Nenhuma rota cadastrada.</p>`}
    <h2>Clientes que precisam ir primeiro <span class="selo semplaca">preparado</span></h2>
    <p class="sub">Só o cadastro, por enquanto <b>sem efeito na ordem das paradas</b>. Marque o cliente e o motivo (horário de recebimento, temperatura da mercadoria) conforme as devoluções forem mostrando. A regra de pôr na frente fica para depois.</p>
    ${devCli.size ? `<details class="cartao"><summary>Devoluções por horário ou temperatura nos últimos 90 dias (${devCli.size} cliente(s))</summary><table><tbody>${[...devCli].map(([id, x]) => { const c = cl.find(y => y.id === id); return `<tr><td>${esc(c?.nome || "cliente " + id)}<div class="pequeno">${esc(c?.cidade || "")}</div></td><td>${x.horario ? x.horario + "× horário" : ""} ${x.temperatura ? x.temperatura + "× temperatura" : ""}</td><td>${c?.entregar_primeiro ? "já marcado" : `<button class="link" data-pmarca="${id}" data-mot="${x.temperatura >= x.horario ? "temperatura" : "horario"}">marcar</button>`}</td></tr>`; }).join("")}</tbody></table></details>` : `<p class="pequeno">Nenhuma devolução por horário ou temperatura registrada nos últimos 90 dias.</p>`}
    <div class="cartao"><div class="fila" style="flex-wrap:wrap;align-items:flex-end">
      <div style="flex:2 1 16em"><label for="pp-cli">Cliente</label><input id="pp-cli" list="pp-clis" placeholder="nome do cliente"><datalist id="pp-clis">${cl.map(c => `<option value="${esc(c.nome)} · ${esc(c.cidade || "")}">`).join("")}</datalist></div>
      <div style="flex:1 1 10em"><label for="pp-mot">Motivo</label><select id="pp-mot">${Object.entries(NOME_MOT).map(([k, n]) => `<option value="${k}">${n}</option>`).join("")}</select></div>
      <div style="flex:2 1 14em"><label for="pp-obs">Observação</label><input id="pp-obs" placeholder="ex.: recebe só até 10h"></div>
      <div><button class="bt sec" id="pp-ok">Marcar</button></div></div>
      ${marcados.length ? `<table style="margin-top:.6em"><tbody>${marcados.map(c => `<tr><td>${esc(c.nome)}<div class="pequeno">${esc(c.cidade || "")}</div></td><td>${esc(NOME_MOT[c.entregar_primeiro_motivo] || "")}</td><td>${esc(c.entregar_primeiro_obs || "")}</td><td><button class="link" data-pdesm="${c.id}">desmarcar</button></td></tr>`).join("")}</tbody></table>` : `<p class="pequeno">Nenhum cliente marcado.</p>`}</div>`;
  const r = rs.find(x => x.id === st.aberta);
  const gravar = async (campos, msg) => { const { error } = await sb.from("rotas").update({ ...campos, atualizado_em: new Date().toISOString() }).eq("id", r.id); toast(error ? "Erro: " + error.message : msg || "Rota salva."); if (!error) desenhar(); };
  tela.querySelectorAll("[data-abrir]").forEach(b => b.addEventListener("click", () => { const id = Number(b.dataset.abrir); st.aberta = st.aberta === id ? null : id; desenhar(); }));
  $("#ro-nova").addEventListener("click", async () => { const nome = prompt("Nome da nova rota:"); if (!nome?.trim()) return;
    const { data, error } = await sb.from("rotas").insert({ nome: nome.trim(), a_confirmar: false }).select("id").single(); if (error) { toast("Erro: " + error.message); return; } st.aberta = data.id; desenhar(); });
  if (r) {
    $("#ro-salvar").addEventListener("click", () => gravar({ nome: $("#ro-nome").value.trim() || r.nome, obs: $("#ro-obs").value.trim() || null, dias_sugeridos: [...tela.querySelectorAll("[data-dia]:checked")].map(x => Number(x.dataset.dia)) }));
    $("#ro-conf").addEventListener("change", e => gravar({ a_confirmar: !e.target.checked }, e.target.checked ? "Rota marcada como conferida." : "Rota voltou para a confirmar."));
    $("#ro-ativo").addEventListener("change", e => gravar({ ativo: e.target.checked }, e.target.checked ? "Rota ativa." : "Rota desativada."));
    $("#ro-cadd").addEventListener("click", () => { const c = semAcentoUp($("#ro-cid").value); if (!c) return; if (r.cidades.includes(c)) { toast("Essa cidade já está na rota."); return; }
      if (!coord.has(c)) toast("Cidade sem coordenada: entra na rota, mas fica fora da conta de rotas vizinhas.", 5000); gravar({ cidades: [...r.cidades, c] }); });
    $("#ro-cnadd").addEventListener("click", () => { const c = soDig($("#ro-cnpj").value); if (c.length !== 14) { toast("Digite o CNPJ completo (14 números)."); return; }
      if ((r.cnpjs || []).includes(c)) { toast("Essa loja já está na rota."); return; } gravar({ cnpjs: [...(r.cnpjs || []), c] }, "Loja acrescentada."); });
    tela.querySelectorAll("[data-cntira]").forEach(b => b.addEventListener("click", () => gravar({ cnpjs: r.cnpjs.filter(x => x !== b.dataset.cntira) }, "Loja tirada.")));
    tela.querySelectorAll("[data-cmov]").forEach(b => b.addEventListener("click", () => { const i = Number(b.dataset.cmov), j = i + Number(b.dataset.dir), l = [...r.cidades]; [l[i], l[j]] = [l[j], l[i]]; gravar({ cidades: l }); }));
    tela.querySelectorAll("[data-ctira]").forEach(b => b.addEventListener("click", () => { const i = Number(b.dataset.ctira); if (!confirm(`Tirar ${r.cidades[i]} desta rota?`)) return;
      const bs = { ...(r.bairros || {}) }; delete bs[r.cidades[i]]; gravar({ cidades: r.cidades.filter((_, k) => k !== i), bairros: bs }); }));
    tela.querySelectorAll("[data-badd]").forEach(b => b.addEventListener("click", () => { const c = b.dataset.badd, v = semAcentoUp(tela.querySelector(`[data-bnovo="${CSS.escape(c)}"]`).value); if (!v) return;
      const l = [...(r.bairros?.[c] || [])]; if (l.includes(v)) { toast("Esse bairro já está na lista."); return; } gravar({ bairros: { ...(r.bairros || {}), [c]: [...l, v] } }, "Bairro acrescentado."); }));
    tela.querySelectorAll("[data-bsob]").forEach(b => b.addEventListener("click", () => { const [c, j] = b.dataset.bsob.split("|"), k = Number(j); if (!k) return;
      const l = [...r.bairros[c]]; [l[k - 1], l[k]] = [l[k], l[k - 1]]; gravar({ bairros: { ...r.bairros, [c]: l } }, "Ordem dos bairros salva."); }));
    tela.querySelectorAll("[data-btira]").forEach(b => b.addEventListener("click", () => { const [c, j] = b.dataset.btira.split("|"); gravar({ bairros: { ...r.bairros, [c]: r.bairros[c].filter((_, k) => k !== Number(j)) } }, "Bairro tirado."); }));
  }
  const marcar = async (id, mot, obs) => { const { error } = await sb.from("clientes").update({ entregar_primeiro: true, entregar_primeiro_motivo: mot, entregar_primeiro_obs: obs || null }).eq("id", id); toast(error ? "Erro: " + error.message : "Cliente marcado (ainda sem efeito na ordem)."); if (!error) desenhar(); };
  $("#pp-ok").addEventListener("click", () => { const v = $("#pp-cli").value, c = cl.find(x => `${x.nome} · ${x.cidade || ""}` === v) || cl.find(x => x.nome === v);
    if (!c) { toast("Escolha o cliente da lista."); return; } marcar(c.id, $("#pp-mot").value, $("#pp-obs").value.trim()); });
  tela.querySelectorAll("[data-pmarca]").forEach(b => b.addEventListener("click", () => marcar(Number(b.dataset.pmarca), b.dataset.mot, "")));
  tela.querySelectorAll("[data-pdesm]").forEach(b => b.addEventListener("click", async () => { const { error } = await sb.from("clientes").update({ entregar_primeiro: false, entregar_primeiro_motivo: null, entregar_primeiro_obs: null }).eq("id", Number(b.dataset.pdesm)); toast(error ? "Erro: " + error.message : "Desmarcado."); if (!error) desenhar(); }));
}

// ---------- Equilíbrio entre cargas do mesmo dia ----------
// Carga acima da capacidade (cadastrada, ou um Bongo como estimativa) + carga vizinha (rota a até VIZINHA_KM) com folga:
// sugere clientes inteiros (todas as notas pendentes do cliente) para passar, os mais perto da carga que recebe primeiro. Só sugere; a pessoa confirma.
function sugerirEquilibrio(cargasDia, capDe, coord) {
  const info = cargasDia.map(c => { const cap = capDe(c.placa), ents = c.entregas || [];
    return { c, cap: cap || REF_BONGO, capReal: !!cap, peso: ents.reduce((t, e) => t + Number(e.peso_calc_kg || 0), 0), cids: [...new Set(ents.map(e => semAcentoUp(e.clientes?.cidade)).filter(Boolean))] }; });
  const sug = [];
  for (const de of info.filter(x => x.peso > x.cap)) {
    let excesso = de.peso - de.cap;
    const porCli = new Map(); for (const e of de.c.entregas || []) { if (e.status !== "pendente") continue;
      const p = porCli.get(e.cliente_id) || { cliente_id: e.cliente_id, nome: e.clientes?.nome, cidade: semAcentoUp(e.clientes?.cidade), kg: 0, ids: [], notas: [] };
      p.kg += Number(e.peso_calc_kg || 0); p.ids.push(e.id); p.notas.push(docEnt(e)); porCli.set(e.cliente_id, p); }
    const paradas = [...porCli.values()];
    const recebe = info.filter(x => x !== de && x.peso < x.cap).map(x => ({ x, km: kmCidades(de.cids, x.cids, coord) })).filter(r => r.km <= VIZINHA_KM).sort((a, b) => a.km - b.km);
    for (const r of recebe) { if (excesso <= 0) break;
      let livre = r.x.cap - r.x.peso; const lev = [];
      const cand = paradas.filter(p => !p.usada).map(p => ({ p, km: kmCidades([p.cidade], r.x.cids, coord) })).filter(q => q.km < Infinity).sort((a, b) => a.km - b.km || a.p.kg - b.p.kg);
      for (const { p, km } of cand) { if (excesso <= 0) break; if (p.kg > livre || !p.kg) continue; lev.push({ ...p, km }); p.usada = true; livre -= p.kg; excesso -= p.kg; }
      if (lev.length) { const k = lev.reduce((t, p) => t + p.kg, 0); sug.push({ de, para: r.x, km: r.km, paradas: lev, kg: k }); r.x.peso += k; de.peso -= k; }
    }
    if (excesso > 0) sug.push({ de, falta: excesso });
  }
  return { info, sug };
}
async function ajustarRegiaoCarga(id) { // carga sem rota: região = cidades das notas (como ao criar)
  const { data: c } = await sb.from("cargas").select("rota_id").eq("id", id).single(); if (c?.rota_id) return;
  const { data: tudo } = await sb.from("entregas").select("clientes(cidade,uf)").eq("carga_id", id);
  await sb.from("cargas").update({ ufs: [...new Set((tudo || []).map(x => x.clientes?.uf).filter(Boolean))], regiao: [...new Set((tudo || []).map(x => x.clientes?.cidade).filter(Boolean))].join(", ") }).eq("id", id); }
async function passarNotas(paradas, deId, paraId) {
  const { data: ex } = await sb.from("entregas").select("ordem").eq("carga_id", paraId); let base = Math.max(0, ...(ex || []).map(x => x.ordem || 0));
  for (const p of paradas) { base += 10; const { error } = await sb.from("entregas").update({ carga_id: paraId, ordem: base }).in("id", p.ids).eq("carga_id", deId).eq("status", "pendente"); if (error) throw error; }
  await ajustarRegiaoCarga(deId); await ajustarRegiaoCarga(paraId); }
function htmlEquilibrio(eq, nomeC) {
  if (!eq.sug.length) return "";
  return `<div class="cartao"><h2 style="margin-top:0">Equilíbrio entre as cargas do dia</h2>
    <p class="pequeno">Carga acima do limite e carga vizinha com folga (rotas a até ~${VIZINHA_KM} km pelas cidades). O app só sugere: nada muda sem você confirmar. Cliente vai inteiro (todas as notas dele).</p>
    ${eq.sug.map((s, i) => s.falta ? `<p class="alerta">${nomeC(s.de.c)}: ainda sobram ${kg(s.falta)} acima de ${kg(s.de.cap)}${s.de.capReal ? "" : " (estimativa de um Bongo; carga sem veículo)"}, sem carga vizinha com folga. Pode precisar de outro caminhão.</p>`
      : `<div style="border-top:1px solid #ddd;padding:.5em 0"><p><b>${nomeC(s.de.c)}</b> passou de ${kg(s.de.cap)}${s.de.capReal ? "" : " (estimativa de um Bongo)"} → passar <b>${s.paradas.length} cliente(s), ${kg(s.kg)}</b> para <b>${nomeC(s.para.c)}</b> (~${num(s.km, 0)} km entre as rotas), que fica com ${kg(s.para.peso)} de ${kg(s.para.cap)}.</p>
        <ul class="pequeno">${s.paradas.map(p => `<li>${esc(p.nome || "")} · ${esc(p.cidade)} · ${kg(p.kg)} · ${p.notas.map(esc).join(", ")}</li>`).join("")}</ul>
        <button class="bt sec mini" data-equi="${i}">Passar estas notas</button></div>`).join("")}</div>`; }

// ---------- Redes: separar só quando compensa (só onde CONFIG.redes liga) ----------
// Regra escolhida pelo Marcelo em 02/01/2027: rede vai em carga própria quando a carga junta passaria do peso, das caixas ou de 10 horas.
// Se couber, vai junto, com a rede no fim da rota. Peso e caixas: referência de um Bongo.
// Jornada é estimativa: km = linha reta x 1,3, 60 km/h, 10 min por parada comum e 45 min por rede (suposição, a espera nunca foi medida).
const REDE = { base: "CRUZEIRO", kmh: 60, minComum: 10, minRede: 45, horas: 10 };
const rotaDeRede = (cli, rotas) => (rotas || []).find(r => r.ativo && (r.cnpjs || []).length && naRota(r, cli, rotas)) || null;
// Volta saindo da base e indo sempre à cidade mais perto. Devolve null se faltar coordenada de alguma cidade
function kmVolta(cidades, coord) {
  const base = coord.get(REDE.base), falta = [...new Set(cidades.map(semAcentoUp))].map(c => coord.get(c)); if (!base || falta.some(c => !c)) return null;
  let em = base, km = 0; while (falta.length) { falta.sort((a, b) => kmReta(em, a) - kmReta(em, b)); const p = falta.shift(); km += kmReta(em, p); em = p; }
  return (km + kmReta(em, base)) * FATOR_ESTRADA; }
function medirCarga(ents, rotas, coord, cxDe) {
  const cli = new Map(ents.map(e => [e.cliente_id, e.clientes])), redes = [...cli.values()].filter(c => rotaDeRede(c, rotas)).length, km = kmVolta([...cli.values()].map(c => c?.cidade || ""), coord);
  return { kg: ents.reduce((t, e) => t + Number(e.peso_calc_kg || 0), 0), cx: cxDe(ents), clientes: cli.size, redes, semPeso: ents.filter(e => e.itens_sem_peso).length,
    horas: km == null ? null : km / REDE.kmh + ((cli.size - redes) * REDE.minComum + redes * REDE.minRede) / 60 }; }
// Uma linha por rota de cidade com loja de rede na fila. Rede que já segue a rota da cidade (litoral) não entra: naRota a deixa lá.
function avaliarRedes(fila, rotas, coord, cxDe) {
  const limCx = limiteCaixasSm({ descricao: "Bongo" }), out = [], vistas = new Set();
  // Cidade em duas rotas (Paraibuna): a rede fica na principal, e a do litoral é a alternativa
  const porCidade = (rotas || []).filter(r => r.ativo && !(r.cnpjs || []).length).sort((a, b) => !!(a.cidades_vencem_redes || []).length - !!(b.cidades_vencem_redes || []).length);
  for (const r of porCidade) {
    const redes = fila.filter(e => !vistas.has(e.id) && rotaDeRede(e.clientes, rotas) && (r.cidades.includes(semAcentoUp(e.clientes?.cidade)) || (r.ufs || []).includes((e.clientes?.uf || "").toUpperCase())));
    if (!redes.length) continue; redes.forEach(e => vistas.add(e.id));
    const comuns = fila.filter(e => naRota(r, e.clientes, rotas)), junto = medirCarga([...comuns, ...redes], rotas, coord, cxDe), motivos = [];
    if (junto.kg > REF_BONGO) motivos.push(`${kg(junto.kg)}, acima dos ${kg(REF_BONGO)} de um Bongo`);
    if (junto.cx > limCx) motivos.push(`${num(junto.cx, 0)} caixas de pão, acima das ${limCx} de um Bongo`);
    if (junto.horas > REDE.horas) motivos.push(`cerca de ${num(junto.horas, 1)} horas de viagem, acima de ${REDE.horas}`);
    out.push({ rota: r, rotaRede: rotaDeRede(redes[0].clientes, rotas), redes, comuns, junto, soRedes: medirCarga(redes, rotas, coord, cxDe), soComuns: medirCarga(comuns, rotas, coord, cxDe), motivos, separar: !comuns.length || motivos.length > 0 });
  }
  return out; }
// Rede no fim da rota; numa carga só de rede, a cidade mais perto da base primeiro (a rota Redes não tem cidades em ordem)
function ordenarRedes(ents, rota, rotas, coord) {
  const eRede = e => !!rotaDeRede(e.clientes, rotas), b = coord.get(REDE.base), perto = e => { const c = coord.get(semAcentoUp(e.clientes?.cidade)); return b && c ? kmReta(b, c) : 9999; };
  const so = ents.every(eRede); return [...ents].sort((x, y) => eRede(x) - eRede(y) || (so ? perto(x) - perto(y) : 0) || (rota ? compararRota(rota)(x.clientes, y.clientes) : 0)); }
function htmlRedes(av) {
  if (!av.length) return "";
  const m = x => `${plural(x.clientes, "cliente", "clientes")}, ${kg(x.kg)}${x.cx ? `, ${num(x.cx, 0)} caixas` : ""}${x.horas == null ? "" : `, cerca de ${num(x.horas, 1)} h`}`;
  const bt = (i, q, t, sec) => `<button class="bt mini ${sec ? "sec" : ""}" data-rede="${i}" data-quais="${q}">${t}</button>`;
  return `<div class="cartao" id="m-redes"><h2 style="margin-top:0">Redes na fila</h2><p class="pequeno">Rede demora a receber. O app só sugere: os botões marcam as notas na lista, e quem monta decide.</p>
    ${av.map((a, i) => `<div style="border-top:1px solid #ddd;padding:.5em 0"><p><b>${esc(a.rota.nome)}: ${!a.comuns.length ? "só tem rede, carga própria" : a.separar ? "separar as redes" : "pode ir junto, com a rede no fim da rota"}</b></p>
      ${a.motivos.length && a.comuns.length ? `<p class="pequeno">Junto daria ${a.motivos.map(esc).join("; ")}.</p>` : ""}${!a.comuns.length && a.motivos.length ? `<p class="alerta pequeno">Mesmo só com rede: ${a.motivos.map(esc).join("; ")}. Pode precisar de mais de um caminhão.</p>` : ""}
      ${a.junto.semPeso ? `<p class="alerta pequeno">${plural(a.junto.semPeso, "pedido tem", "pedidos têm")} item sem peso: a carga real é maior.</p>` : ""}${a.junto.horas == null ? `<p class="alerta pequeno">Há cidade sem distância cadastrada: a jornada ficou fora da conta.</p>` : ""}
      <p class="pequeno">Redes: ${m(a.soRedes)}.${a.comuns.length ? `<br>Outros clientes: ${m(a.soComuns)}.<br>Tudo junto: ${m(a.junto)}.` : ""}</p>
      <div class="fatb">${a.comuns.length ? a.separar ? bt(i, "redes", "Marcar só as redes") + bt(i, "comuns", "Marcar os outros") + bt(i, "tudo", "Marcar tudo junto", 1) : bt(i, "tudo", "Marcar tudo junto") + bt(i, "redes", "Marcar só as redes", 1) + bt(i, "comuns", "Marcar os outros", 1) : bt(i, "redes", "Marcar as redes")}</div></div>`).join("")}
    <p class="pequeno">Horas estimadas, com ${REDE.minRede} min por rede e ${REDE.minComum} por cliente comum. Essa espera ainda não foi medida.</p></div>`; }

// ---------- Veículos e pesos (gestores) ----------
async function telaPesos() {
  const [{ data: veics }, { data: sem }, { data: man }] = await Promise.all([
    sb.from("veiculos").select("*").order("placa"),
    sb.from("entrega_itens").select("codigo,descricao,unidade,entregas!inner(empresa_id,status)").is("peso_kg", null).limit(5000),
    sb.from("produtos_peso").select("*").order("codigo")]);
  const [{ data: vari }, { data: sinc }, { data: pvel }, { data: sincP }, { data: usoV }] = await Promise.all([sb.from("produtos_variavel").select("*").order("codigo"), sb.from("sincronizacoes").select("*").eq("nome", "pesaveis_velis").maybeSingle(),
    sb.from("produtos_peso_velis").select("*").order("codigo"), sb.from("sincronizacoes").select("*").eq("nome", "pesos_velis").maybeSingle(),
    sb.from("entrega_itens").select("codigo,entregas!inner(empresa_id)").eq("peso_origem", "velis").limit(5000)]);
  const usoN = {}; for (const u of usoV || []) { const k = u.entregas.empresa_id + "|" + u.codigo; usoN[k] = (usoN[k] || 0) + 1; }
  const manMap = Object.fromEntries((man || []).map(x => [x.empresa_id + "|" + x.codigo, Number(x.peso_kg_unidade)]));
  const velMap = Object.fromEntries((pvel || []).map(x => [x.empresa_id + "|" + x.codigo, x]));
  // Diferenças entre o peso do Velis e o do cadastro à mão (que vale) ou o da descrição (o Velis vale): só mostra, para pegar erro de digitação.
  const difV = (pvel || []).map(x => { const k = x.empresa_id + "|" + x.codigo, pv = Number(x.peso_kg_unidade);
    const d = pesoItemBase({ quantidade: 1, unidade: x.unidade, descricao: x.descricao }, {}, x.empresa_id).peso_kg;
    const outro = manMap[k] != null ? { v: manMap[k], o: "à mão", vale: "à mão" } : d != null ? { v: d, o: "pela descrição", vale: "Velis" } : null;
    return outro && Math.abs(outro.v - pv) > 0.0005 ? { ...x, outro } : null; }).filter(Boolean);
  const falta = new Map();
  for (const it of sem || []) { const k = it.entregas.empresa_id + "|" + it.codigo; if (!falta.has(k)) falta.set(k, { empresa_id: it.entregas.empresa_id, codigo: it.codigo, descricao: it.descricao, unidade: it.unidade, n: 0 }); falta.get(k).n++; }
  const lf = [...falta.values()].sort((a, b) => b.n - a.n);
  const empS = id => sigla(empresas.find(e => e.id === id));
  tela.innerHTML = `<h1>Veículos e pesos</h1>
    <h2>Veículos</h2><p class="sub">A capacidade em kg serve para a barra de ocupação na montagem e no romaneio. No pátio o caminhão é chamado pelas 3 primeiras letras da placa.</p>
    ${iniciaisRepetidas((veics || []).map(v => v.placa)).map(i => `<p class="alerta">Atenção: mais de um veículo começa com <b>${esc(i)}</b> (${(veics || []).filter(v => inic(v.placa) === i).map(v => esc(v.placa)).join(", ")}). No pátio, confirme a placa inteira.</p>`).join("")}
    <div class="scroll"><table><thead><tr><th>Iniciais</th><th>Placa</th><th>Descrição (modelo, baú, refrigerado…)</th><th class="v">Capacidade (kg)</th><th>Ativo</th><th>Em manutenção</th><th></th></tr></thead><tbody>
    ${(veics || []).map((v, i) => `<tr><td><b style="font-size:1.15em">${esc(inic(v.placa))}</b></td><td>${esc(v.placa)}</td><td><input data-vd="${i}" value="${esc(v.descricao || "")}"></td><td class="v"><input data-vc="${i}" type="number" min="0" step="10" value="${v.capacidade_kg ?? ""}" style="max-width:9em" aria-label="Capacidade em kg de ${esc(v.placa)}"></td><td><input type="checkbox" data-va="${i}" ${v.ativo ? "checked" : ""} aria-label="Ativo"></td><td style="white-space:nowrap"><label class="pequeno"><input type="checkbox" style="width:auto;display:inline" data-vm="${i}" ${v.em_manutencao ? "checked" : ""} aria-label="${esc(v.placa)} em manutenção"> na oficina</label>${v.em_manutencao && v.manutencao_desde ? `<div class="pequeno">desde ${esc(new Date(v.manutencao_desde + "T12:00").toLocaleDateString("pt-BR"))}</div>` : ""}<input data-vmo="${i}" class="pequeno" placeholder="motivo (opcional)" value="${esc(v.manutencao_obs || "")}" style="max-width:12em;${v.em_manutencao ? "" : "display:none"}"></td><td><button class="bt sec mini" data-vs="${i}">Salvar</button></td></tr>`).join("")}
    <tr><td></td><td><input id="nv-placa" placeholder="placa completa" autocapitalize="characters" style="max-width:9em"></td><td><input id="nv-desc" placeholder="descrição"></td><td class="v"><input id="nv-cap" type="number" min="0" step="10" style="max-width:9em" aria-label="Capacidade em kg"></td><td></td><td></td><td><button class="bt mini" id="nv-ok">Incluir</button></td></tr>
    </tbody></table></div>
    <h2>Produtos sem peso</h2><p class="sub">Itens de notas importadas que o app não conseguiu pesar (vendidos por caixa ou sem tamanho na descrição). Informe o peso de <b>uma unidade</b> como ela aparece na nota; o app recalcula as notas na hora.</p>
    <div class="scroll"><table><thead><tr><th>Emp.</th><th>Código</th><th>Produto</th><th>Un.</th><th class="v">Itens</th><th class="v">Kg por unidade</th><th></th></tr></thead><tbody>
    ${lf.map((x, i) => `<tr><td>${esc(empS(x.empresa_id))}</td><td>${esc(x.codigo)}</td><td>${esc(x.descricao)}${(() => { const pv = velMap[x.empresa_id + "|" + x.codigo]; return pv ? `<div class="pequeno alerta">No Velis: ${num(Number(pv.peso_kg_unidade), 3)} kg por ${esc(pv.unidade)}, mas a nota está em ${esc(x.unidade || "?")}. Não usei para não multiplicar errado.</div>` : ""; })()}</td><td>${esc(x.unidade)}</td><td class="v">${x.n}</td><td class="v"><input data-pp="${i}" type="number" min="0" step="0.001" style="max-width:8em" aria-label="Kg por unidade de ${esc(x.descricao)}"></td><td><button class="bt sec mini" data-ps="${i}">Salvar</button></td></tr>`).join("") || `<tr><td colspan="7" class="vazio">Todos os itens importados têm peso.</td></tr>`}
    </tbody></table></div>
    ${(man || []).length ? `<h2>Pesos cadastrados à mão</h2><div class="scroll"><table><thead><tr><th>Emp.</th><th>Código</th><th>Produto</th><th class="v">Kg por unidade</th></tr></thead><tbody>${man.map(x => `<tr><td>${esc(empS(x.empresa_id))}</td><td>${esc(x.codigo)}</td><td>${esc(x.descricao || "")}</td><td class="v">${num(Number(x.peso_kg_unidade), 3)}</td></tr>`).join("")}</tbody></table></div><p class="pequeno">Para corrigir um peso, cadastre de novo pelo código quando ele aparecer sem peso, ou me peça.</p>` : ""}
    <h2>Pesos do cadastro do Velis</h2><p class="sub">Peso por unidade que vem do Velis (que recebe do K2). Vale quando a nota está na <b>mesma unidade</b> do cadastro (ex.: CX com CX) e passa na frente do peso tirado da descrição; só o peso cadastrado à mão aqui no app vale mais. Peso 0 ou 1 no Velis é valor padrão e é ignorado. Serve só para somar a carga: não muda quantidade nem unidade da nota. Atualiza junto com a lista de peso variável.</p>
    <p class="pequeno">${sincP?.ultima_ok ? `Última atualização: ${new Date(sincP.ultima_ok).toLocaleString("pt-BR")}${sincP.resultado ? " · " + esc(sincP.resultado) : ""}` : "Ainda não atualizado pelo Velis."}</p>
    ${difV.length ? `<p class="alerta">${difV.length} produto(s) com peso do Velis diferente de outra fonte. Confira se não foi erro de digitação no K2:</p><div class="scroll"><table><thead><tr><th>Emp.</th><th>Código</th><th>Produto</th><th>Un.</th><th class="v">Kg no Velis</th><th class="v">Outra fonte</th><th>Vale</th></tr></thead><tbody>${difV.map(x => `<tr><td>${esc(empS(x.empresa_id))}</td><td>${esc(x.codigo)}</td><td>${esc(x.descricao || "")}</td><td>${esc(x.unidade)}</td><td class="v">${num(Number(x.peso_kg_unidade), 3)}</td><td class="v">${num(x.outro.v, 3)} (${x.outro.o})</td><td>${x.outro.vale}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <div class="scroll"><table><thead><tr><th>Emp.</th><th>Código</th><th>Produto</th><th>Un.</th><th class="v">Kg por unidade</th><th class="v">Itens usando</th><th>Situação</th></tr></thead><tbody>${(pvel || []).map((x, i) => `<tr><td>${esc(empS(x.empresa_id))}</td><td>${esc(x.codigo)}</td><td>${esc(x.descricao || "")}</td><td>${esc(x.unidade)}</td><td class="v">${num(Number(x.peso_kg_unidade), 3)}</td><td class="v">${usoN[x.empresa_id + "|" + x.codigo] || 0}</td><td>${x.a_confirmar ? `<span class="selo semplaca" title="${esc(x.a_confirmar)}">a confirmar</span> <button class="link" data-pvc="${i}">confirmar ${num(Number(x.peso_kg_unidade), 3)} kg por ${esc(x.unidade)}</button>` : x.confirmado_em ? "confirmado" : "ok"}</td></tr>`).join("") || `<tr><td colspan="7" class="vazio">Nenhum produto com peso real no Velis.</td></tr>`}</tbody></table></div>
    <h2>Produtos de peso variável</h2><p class="sub">Pesados na separação (carnes, frios, queijos): no romaneio saem com o selo "peso variável", e o peso que vale é o da nota. A lista vem do cadastro do Velis (produtos marcados como pesáveis) e se atualiza sozinha uma vez por dia; os incluídos à mão nunca são apagados.</p>
    <p class="pequeno">${sinc ? `Última atualização pelo Velis: ${sinc.ultima_ok ? new Date(sinc.ultima_ok).toLocaleString("pt-BR") : "nunca"}${sinc.resultado ? " · " + esc(sinc.resultado) : ""}` : "Ainda não atualizado pelo Velis."} <button class="bt sec mini" id="pv-sinc">Atualizar agora pelo Velis</button></p>
    <div class="fila" style="flex-wrap:wrap"><div style="flex:0 0 7em"><label for="pv-emp">Empresa</label><select id="pv-emp">${empresas.map(e => `<option value="${e.id}">${esc(sigla(e))}</option>`).join("")}</select></div><div style="flex:0 0 9em"><label for="pv-cod">Código</label><input id="pv-cod" placeholder="ex.: 276"></div><div style="flex:1 1 14em"><label for="pv-desc">Produto (opcional)</label><input id="pv-desc"></div><div style="align-self:flex-end"><button class="bt mini" id="pv-ok">Incluir à mão</button></div></div>
    <details><summary>${(vari || []).length} produtos na lista</summary><div class="scroll"><table><thead><tr><th>Emp.</th><th>Código</th><th>Produto</th><th>Origem</th><th></th></tr></thead><tbody>${(vari || []).map((x, i) => `<tr><td>${esc(empS(x.empresa_id))}</td><td>${esc(x.codigo)}</td><td>${esc(x.descricao || "")}</td><td>${x.origem === "manual" ? "à mão" : "Velis"}</td><td>${x.origem === "manual" ? `<button class="link" data-pvx="${i}">tirar</button>` : ""}</td></tr>`).join("")}</tbody></table></div></details>`;
  tela.querySelectorAll("[data-pvc]").forEach(b => b.addEventListener("click", async () => { const x = pvel[b.dataset.pvc];
    const { error } = await sb.from("produtos_peso_velis").update({ a_confirmar: null, confirmado_em: new Date().toISOString() }).eq("empresa_id", x.empresa_id).eq("codigo", x.codigo);
    toast(error ? "Erro: " + error.message : "Peso confirmado."); if (!error) desenhar(); }));
  $("#pv-sinc").addEventListener("click", async ev => { ev.target.disabled = true; ev.target.textContent = "Atualizando…"; const r = await sincronizarPesaveis(true); toast(r); desenhar(); });
  $("#pv-ok").addEventListener("click", async () => { const codigo = $("#pv-cod").value.trim(); if (!codigo) { toast("Digite o código do produto."); return; }
    const { error } = await sb.from("produtos_variavel").upsert({ empresa_id: Number($("#pv-emp").value), codigo, descricao: $("#pv-desc").value.trim() || null, origem: "manual", atualizado_em: new Date().toISOString() }, { onConflict: "empresa_id,codigo" });
    toast(error ? "Erro: " + error.message : "Produto incluído como peso variável."); if (!error) desenhar(); });
  tela.querySelectorAll("[data-pvx]").forEach(b => b.addEventListener("click", async () => { const x = vari[b.dataset.pvx];
    const { error } = await sb.from("produtos_variavel").delete().eq("empresa_id", x.empresa_id).eq("codigo", x.codigo).eq("origem", "manual");
    toast(error ? "Erro: " + error.message : "Tirado da lista."); if (!error) desenhar(); }));
  tela.querySelectorAll("[data-vm]").forEach(c => c.addEventListener("change", () => { tela.querySelector(`[data-vmo="${c.dataset.vm}"]`).style.display = c.checked ? "" : "none"; }));
  tela.querySelectorAll("[data-vs]").forEach(b => b.addEventListener("click", async () => { const i = b.dataset.vs, v = veics[i];
    const cap = tela.querySelector(`[data-vc="${i}"]`).value;
    const man = tela.querySelector(`[data-vm="${i}"]`).checked;
    const { error } = await sb.from("veiculos").update({ descricao: tela.querySelector(`[data-vd="${i}"]`).value.trim() || null, capacidade_kg: cap === "" ? null : Number(cap), ativo: tela.querySelector(`[data-va="${i}"]`).checked,
      em_manutencao: man, manutencao_obs: man ? (tela.querySelector(`[data-vmo="${i}"]`).value.trim() || null) : null, manutencao_desde: man ? (v.em_manutencao ? v.manutencao_desde : hoje()) : null }).eq("placa", v.placa);
    toast(error ? "Erro: " + error.message : "Veículo " + v.placa + " salvo."); if (!error) desenhar(); }));
  $("#nv-ok").addEventListener("click", async () => { const placa = $("#nv-placa").value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!/^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/.test(placa)) { toast("Digite a placa completa (ex.: ABC1D23), não só as iniciais."); return; }
    const cap = $("#nv-cap").value; const { error } = await sb.from("veiculos").insert({ placa, descricao: $("#nv-desc").value.trim() || null, capacidade_kg: cap === "" ? null : Number(cap) });
    toast(error ? "Erro: " + error.message : "Veículo incluído."); if (!error) desenhar(); });
  tela.querySelectorAll("[data-ps]").forEach(b => b.addEventListener("click", async () => { const x = lf[b.dataset.ps]; const v = Number(tela.querySelector(`[data-pp="${b.dataset.ps}"]`).value);
    if (!(v > 0)) { toast("Informe o peso em kg de uma unidade, por exemplo 0,4 para 400 g."); return; }
    const { error } = await sb.from("produtos_peso").upsert({ empresa_id: x.empresa_id, codigo: x.codigo, peso_kg_unidade: v, descricao: x.descricao, atualizado_em: new Date().toISOString() });
    toast(error ? "Erro: " + error.message : "Peso salvo e notas recalculadas."); if (!error) desenhar(); }));
}

// ---------- Custos da frota (só gestor) ----------
// Lê as notas de entrada (o mesmo ZIP exportado do Kapty): posto (placa, km, litros) e autopeças. O resto do arquivo é ignorado e não é gravado.
async function abrirZip(arq) { // ZIP comum, lido no próprio navegador
  const b = new Uint8Array(await arq.arrayBuffer()), v = new DataView(b.buffer); let f = b.length - 22;
  while (f >= 0 && v.getUint32(f, true) !== 0x06054b50) f--;
  if (f < 0) throw new Error(arq.name + ": não consegui abrir o ZIP");
  const saida = []; let p = v.getUint32(f + 16, true);
  for (let i = v.getUint16(f + 10, true); i > 0; i--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error(arq.name + ": ZIP incompleto");
    const met = v.getUint16(p + 10, true), tam = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), loc = v.getUint32(p + 42, true);
    const nome = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl)); p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (!/\.xml$/i.test(nome)) continue;
    const ini = loc + 30 + v.getUint16(loc + 26, true) + v.getUint16(loc + 28, true), dados = b.subarray(ini, ini + tam);
    if (met !== 0 && met !== 8) throw new Error(nome + ": compactação não suportada");
    saida.push({ nome, texto: met ? await new Response(new Blob([dados]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text() : new TextDecoder().decode(dados) });
  }
  return saida;
}
const limpaPlaca = p => String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
function difPlaca(a, b) { // letras trocadas, faltando ou sobrando
  let ant = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) { const l = [i]; for (let j = 1; j <= b.length; j++) l[j] = Math.min(ant[j] + 1, l[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); ant = l; }
  return ant[b.length];
}
function sugerirPlaca(lida, frota) { // placa da frota mais parecida, se só uma servir; senão a própria (veículo de fora)
  const p = limpaPlaca(lida); if (!p) return null; if (frota.includes(p)) return p;
  const um = frota.filter(f => difPlaca(p, f) === 1); if (um.length === 1) return um[0];
  const pre = frota.filter(f => f.slice(0, 3) === p.slice(0, 3)); if (pre.length === 1 && (p.length < 7 || difPlaca(p, pre[0]) === 2)) return pre[0];
  return p.length === 7 ? p : null;
}
const NCM_AUTO = /^(870[89]|40[01]\d|84(09|13|21|82|83|84)|85(07|11|12|39)|2710|3403|3819|3820|6813|7007|7009|9029|31021)/;
const cent = v => Math.round(v * 100) / 100;
function lerCusto(texto, nomeArq, cnpjAv, frota) { // devolve a nota de posto ou de peças, ou null quando não é custo da frota
  const n = lerNFe(texto, nomeArq); if (!n.autorizada) throw new Error(`NF ${n.nNF}: nota não autorizada`);
  if (n.destDoc !== cnpjAv || n.emitCnpj.slice(0, 8) === cnpjAv.slice(0, 8)) return null;
  const doc = new DOMParser().parseFromString(texto, "application/xml"), t1 = (el, tag) => el?.getElementsByTagNameNS("*", tag)[0]?.textContent?.trim() || "";
  const inf = t1(doc, "infCpl"), emit = doc.getElementsByTagNameNS("*", "emit")[0], hora = t1(doc, "dhEmi");
  const ncm = [...doc.getElementsByTagNameNS("*", "det")].map(d => t1(d, "NCM"));
  const bruto = n.itens.reduce((t, i) => t + i.valor, 0), fator = bruto ? n.valor / bruto : 1; // o desconto da nota é dividido entre os itens
  const comb = n.itens.filter(i => /^LT?$/i.test(i.unidade) && /DIESEL|GASOLINA|ETANOL/i.test(i.descricao)), fora = n.itens.filter(i => !comb.includes(i));
  const nota = { chave: n.chave, nota: n.nNF, emissao: n.emissao, fornecedor: t1(emit, "xNome"), cnpj: n.emitCnpj, valor: n.valor, abastecimentos: [], pecas: [] };
  const peca = placa => i => ({ n_item: i.n_item, placa_lida: placa || null, placa: sugerirPlaca(placa, frota), descricao: i.descricao, quantidade: i.quantidade, valor: cent(i.valor * fator) });
  if (comb.length || /ODOM(ETRO)?:/i.test(inf)) {
    nota.tipo = "posto";
    const l = Math.round(comb.reduce((t, i) => t + i.quantidade, 0) * 1000) / 1000, v = cent(comb.reduce((t, i) => t + i.valor, 0) * fator), nomeC = comb.map(i => i.descricao).join(" / ").slice(0, 80) || null;
    const ab = (cupom, em, so_data, lida, km, mot, litros, valor) => { const placa = sugerirPlaca(lida, frota);
      nota.abastecimentos.push({ seq: nota.abastecimentos.length + 1, cupom, em, so_data, placa_lida: lida || null, placa, km_lido: Number(km) || 0, km: Number(km) || null, litros, valor, combustivel: nomeC, motorista: frota.includes(placa) ? (mot || "").replace(/[.\s]+$/, "").toUpperCase() || null : null }); };
    const cup = [...inf.matchAll(/N:(\d+)\|Data:\s*(\d\d)\/(\d\d)\/(\d{4}),\s*Placa:\s*([^,;]*),\s*Odometro:\s*(\d+)(?:[^;]*?MOT:\s*([^;]*))?/gi)];
    if (cup.length) for (const c of cup) ab(c[1], `${c[4]}-${c[3]}-${c[2]}T12:00:00-03:00`, true, c[5].trim(), c[6], c[7], cup.length === 1 ? l : null, cup.length === 1 ? v : null); // nota da quinzena: sem litros por cupom
    else ab(null, hora, false, (inf.match(/PLACA:\s*(?!ODOM)(\S+)/i) || [])[1], (inf.match(/ODOM:\s*(\d+)/i) || [])[1], (inf.match(/MOT:\s*(.*?)\s*(?:REQ:|\/|$)/i) || [])[1], l, v);
    nota.pecas = fora.map(peca(nota.abastecimentos.length === 1 ? nota.abastecimentos[0].placa_lida : null));
    return nota;
  }
  const lida = [...inf.matchAll(/PLACAS?:?\s*([A-Z]{3}-?\d[A-Z0-9]\d\d)\b/gi)].map(m => limpaPlaca(m[1])), daFrota = lida.find(p => frota.includes(sugerirPlaca(p, frota)));
  if (!daFrota && !ncm.some(x => NCM_AUTO.test(x))) return null;
  nota.tipo = "pecas"; nota.pecas = n.itens.map(peca(daFrota || lida[0])); return nota;
}
// Pedágio: fatura do Sem Parar em PDF, lida no próprio navegador (o leitor de PDF só é baixado nessa hora)
async function linhasPdf(arq) {
  const pdfjs = await import("./pdfjs/pdf.min.mjs"); pdfjs.GlobalWorkerOptions.workerSrc = "./pdfjs/pdf.worker.min.mjs";
  const tarefa = pdfjs.getDocument({ data: new Uint8Array(await arq.arrayBuffer()) }), doc = await tarefa.promise, saida = [];
  try { for (let n = 1; n <= doc.numPages; n++) {
    const porY = []; for (const i of (await (await doc.getPage(n)).getTextContent()).items) { if (!i.str?.trim()) continue; const y = i.transform[5]; let l = porY.find(l => Math.abs(l.y - y) < 2); if (!l) porY.push(l = { y, itens: [] }); l.itens.push(i); }
    for (const l of porY.sort((a, b) => b.y - a.y)) { let t = "", fim = null; for (const i of l.itens.sort((a, b) => a.transform[4] - b.transform[4])) { const x = i.transform[4]; t += (fim == null ? "" : x - fim > 5 ? "  " : x - fim > .8 ? " " : "") + i.str.trim(); fim = x + i.width; } saida.push(t); }
  } } finally { tarefa.destroy(); }
  return saida;
}
function lerFaturaPedagio(linhas, nomeArq, cnpjAv, frota) {
  const tudo = linhas.join("\n"), val = (v, s) => cent(Number(v.replace(/\./g, "").replace(",", ".")) * (s === "C" ? -1 : 1)), dt = (d, h) => `20${d.slice(6)}-${d.slice(3, 5)}-${d.slice(0, 2)}T${h || "12:00:00"}-03:00`;
  if (!/SEM PARAR/i.test(tudo)) throw new Error(nomeArq + ": não é fatura do Sem Parar");
  if (!tudo.replace(/\D/g, "").includes(cnpjAv)) throw new Error(nomeArq + ": a fatura não é da Avícola");
  const numero = (tudo.match(/FATURA:\s*(\d{6,})/i) || [])[1], fech = (tudo.match(/Data de Fechamento:\s*(\d\d\/\d\d\/\d\d)/i) || [])[1], total = (tudo.match(/Valor Total da Fatura\s+([\d.]+,\d\d) ([DC])/i) || []);
  if (!numero || !fech || !total[1]) throw new Error(nomeArq + ": não achei número, fechamento ou total da fatura");
  const f = { numero, fechamento: dt(fech).slice(0, 10), valor: val(total[1], total[2]), linhas: [] }; let placa = null;
  const poe = (pl, tipo, em, valor, r = {}) => { const da = frota.includes(pl); f.linhas.push({ seq: f.linhas.length + 1, placa: pl, tipo, em: da ? em : em.slice(0, 11) + "12:00:00-03:00", concessionaria: da && r.conc || null, praca: da && r.praca || null, categoria: r.cat || null, valor }); }; // de fora da frota não guarda local nem hora
  for (const l of linhas) { let m;
    if ((m = l.match(/Descritivo:\s*([A-Z]{3}\d[A-Z0-9]\d\d)\b/))) placa = m[1];
    else if ((m = l.match(/^([A-Z]{3}\d[A-Z0-9]\d\d)\s+PLANO CONTRATADO\s+(\d\d)\/(\d\d)\/(\d{4}) a .*?([\d.]+,\d\d) ([DC])$/))) poe(m[1], "mensalidade", `${m[4]}-${m[3]}-${m[2]}T12:00:00-03:00`, val(m[5], m[6]));
    else if ((m = l.match(/^(\d\d\/\d\d\/\d\d)\s+(\d\d:\d\d:\d\d)\s+(.+?)\s{2,}(.+?)\s{2,}(\d{1,2})\s+([\d.]+,\d\d) ([DC])$/))) poe(placa, "passagem", dt(m[1], m[2]), val(m[6], m[7]), { conc: m[3], praca: m[4], cat: Number(m[5]) });
    else if ((m = l.match(/^(\d\d\/\d\d\/\d\d)\s+(-\s+)?(\d\d:\d\d:\d\d)?.*?([\d.]+,\d\d) ([DC])$/))) poe(m[3] ? placa : null, "outro", dt(m[1], m[3]), val(m[4], m[5])); }
  const soma = cent(f.linhas.reduce((t, l) => t + l.valor, 0));
  if (soma !== f.valor) throw new Error(`${nomeArq}: li ${brl(soma)} e a fatura soma ${brl(f.valor)}. Não vou gravar; me mande o arquivo`);
  return f;
}
const nomePraca = p => ((p || "").match(/^SP.*,\s*([^,]+)$/) || [, p || ""])[1].replace(/^TAXA DE PRESERVA.*/, "UBATUBA (TAXA)").trim();
function destinoPedagio(l) { const t = l.map(x => `${x.concessionaria} ${x.praca}`).join(" ").toUpperCase(); return /TAMOIOS|UBATUBA/.test(t) ? "Litoral" : /ITATIAIA/.test(t) ? "Rio de Janeiro" : /BANDEIRAS|TIET/.test(t) ? "Interior (Campinas, Tietê)" : /JACAREI/.test(t) ? "Jacareí" : /CAÇAPAVA/.test(t) ? "Caçapava, São José" : /MOREIRA/.test(t) ? "Taubaté ou além" : "—"; }
// A passagem demora até uns 12 dias para entrar na fatura. O pedágio por km só usa os dias já completos: dos 30 dias antes do fechamento até 12 dias antes dele; a fatura seguinte completa o resto.
function diasComPedagio(faturas) { const j = []; for (const f of faturas.map(f => f.fechamento).sort()) { const de = addDias(f, -30), ate = addDias(f, -12), u = j[j.length - 1]; if (u && addDias(u.fech, 6) >= de) Object.assign(u, { ate, fech: f }); else j.push({ de, ate, fech: f }); } return j; }
const diaSP = s => new Date(s).toLocaleDateString("sv", { timeZone: "America/Sao_Paulo" });
const ordemAb = (a, b) => a.dia.localeCompare(b.dia) || (a.so_data || b.so_data ? (a.km || 0) - (b.km || 0) : a.em.localeCompare(b.em)) || a.id - b.id;
// Leituras que fazem sentido juntas: a maior sequência em que o km só sobe e não passa de 900 km por dia. No empate, perde a leitura com placa digitada errada. O resto fica fora da conta e vai para "A conferir".
function sequenciaKm(l) {
  const c = l.filter(r => r.km), peso = [], de = [];
  c.forEach((r, i) => { peso[i] = r.conferido ? 1000 : limpaPlaca(r.placa_lida) === r.placa ? 1 : .9; de[i] = -1; const p0 = peso[i];
    for (let j = 0; j < i; j++) { const d = r.km - c[j].km, dias = (new Date(r.dia) - new Date(c[j].dia)) / 864e5; if (d >= 0 && d <= 900 * (dias + 1) && peso[j] + p0 > peso[i]) { peso[i] = peso[j] + p0; de[i] = j; } } });
  const ok = new Set(); for (let i = peso.indexOf(Math.max(...peso)); i >= 0; i = de[i]) ok.add(c[i].id); return ok;
}
// Consumo só dos trechos em que se sabe os litros de todos os abastecimentos entre uma leitura e a outra. Trecho que vira o mês é dividido pelos dias de cada mês.
function medirFrota(abast, pecas, frota) {
  const trechos = [], segs = [], ok = new Set();
  for (const placa of frota) {
    const l = abast.filter(r => r.placa === placa).sort(ordemAb), s = sequenciaKm(l); s.forEach(i => ok.add(i));
    let ant = null, lt = 0, rs = 0, falta = false;
    for (const r of l) { if (r.litros == null) falta = true; else { lt += Number(r.litros); rs += Number(r.valor || 0); }
      if (!s.has(r.id)) continue;
      if (ant) { segs.push({ placa, de: ant.dia, ate: r.dia, km: r.km - ant.km }); const dias = Math.round((new Date(r.dia) - new Date(ant.dia)) / 864e5), porMes = {};
        for (let d = 1; d <= dias; d++) { const m = addDias(ant.dia, d).slice(0, 7); porMes[m] = (porMes[m] || 0) + 1 / dias; } if (!dias) porMes[r.dia.slice(0, 7)] = 1;
        for (const m in porMes) trechos.push({ placa, mes: m, km: (r.km - ant.km) * porMes[m], medido: !falta, lt: lt * porMes[m], rs: rs * porMes[m] }); }
      ant = r; lt = rs = 0; falta = false; }
  }
  const kmDias = (placa, dentro) => segs.filter(x => !placa || x.placa === placa).reduce((t, x) => { const n = Math.round((new Date(x.ate) - new Date(x.de)) / 864e5); if (!n) return t + (dentro(x.ate) ? x.km : 0);
    let k = 0; for (let d = 1; d <= n; d++) if (dentro(addDias(x.de, d))) k++; return t + x.km * k / n; }, 0);
  return { ok, kmDias, somar(placa, mes) { const t = trechos.filter(x => (!placa || x.placa === placa) && (!mes || x.mes === mes)), m = t.filter(x => x.medido), s = (l, k) => l.reduce((a, x) => a + x[k], 0);
    const doMes = l => l.filter(x => (placa ? x.placa === placa : frota.includes(x.placa)) && (!mes || x.dia.slice(0, 7) === mes));
    const kmM = s(m, "km"), lt = s(m, "lt"), rs = s(m, "rs");
    return { km: s(t, "km"), kmM, kml: lt && kmM ? kmM / lt : null, rkm: kmM && rs ? rs / kmM : null, litros: s(doMes(abast), "litrosN"), diesel: s(doMes(abast), "valorN"), pecas: s(doMes(pecas), "valorN") }; } };
}
async function lerTudo(tabela, desde) { const l = []; for (let i = 0; ; i += 1000) { const { data, error } = await sb.from(tabela).select("*").gte("em", desde).order("id").range(i, i + 999); if (error) throw error; l.push(...data); if (data.length < 1000) return l; } }
async function telaCustos() {
  const st = telaCustos.f || (telaCustos.f = { mes: null });
  const desde = addDias(hoje(), -400);
  const [{ data: veics, error: eV }, abast, pecas, { data: notas, error: eN }, pedag, { data: fatP, error: eF }] = await Promise.all([sb.from("veiculos").select("placa,descricao,capacidade_kg,ativo").order("placa"), lerTudo("custo_abastecimentos", desde), lerTudo("custo_pecas", desde), sb.from("custo_notas").select("chave,nota,fornecedor,valor,emissao").gte("emissao", desde).limit(1000).order("emissao", { ascending: false }), lerTudo("custo_pedagios", desde), sb.from("custo_faturas_pedagio").select("numero,fechamento,valor").gte("fechamento", desde).order("fechamento")]);
  if (eV || eN || eF) throw eV || eN || eF;
  const frota = veics.map(v => v.placa), nN = Object.fromEntries(notas.map(n => [n.chave, n]));
  for (const r of abast) Object.assign(r, { dia: diaSP(r.em), litrosN: Number(r.litros || 0), valorN: Number(r.valor || 0) });
  for (const r of pecas) Object.assign(r, { dia: r.em, valorN: Number(r.valor || 0) });
  for (const r of pedag) Object.assign(r, { dia: diaSP(r.em), valorN: Number(r.valor || 0) });
  const med = medirFrota(abast, pecas, frota), meses = [...new Set([...abast, ...pecas, ...pedag].map(r => r.dia.slice(0, 7)))].sort().reverse().filter((m, i, l) => i < 1 || [...abast, ...pecas].some(r => r.dia.slice(0, 7) === m)); // passagem atrasada não cria mês novo
  if (st.mes == null || (st.mes && !meses.includes(st.mes))) st.mes = meses[0] || "";
  const nomeMes = m => m.split("-").reverse().join("/"), noMes = r => !st.mes || r.dia.slice(0, 7) === st.mes;
  const jan = diasComPedagio(fatP), comPed = d => (!st.mes || d.slice(0, 7) === st.mes) && jan.some(j => d >= j.de && d <= j.ate);
  const pedDe = placa => { const l = pedag.filter(r => r.tipo === "passagem" && (placa ? r.placa === placa : frota.includes(r.placa))), k = med.kmDias(placa, comPed); // km = 0 não vira taxa
    return { pedMes: l.filter(noMes).reduce((t, r) => t + r.valorN, 0), pkm: k >= 1 ? l.filter(r => comPed(r.dia)).reduce((t, r) => t + r.valorN, 0) / k : null }; };
  const tot = { ...med.somar(null, st.mes), ...pedDe(null) }, linhas = veics.map(v => ({ ...v, tipo: (v.descricao || "").split(/[\s(]/)[0], ...med.somar(v.placa, st.mes), ...pedDe(v.placa) })).filter(v => v.ativo || v.km || v.diesel || v.pecas);
  // fora do padrão: 15% abaixo da mediana dos veículos de mesma capacidade (3 ou mais) ou 15% abaixo do próprio consumo nos meses anteriores
  const avisos = [];
  for (const v of linhas) { if (!v.kml || v.kmM < 500) continue;
    const par = linhas.filter(o => o.kml && o.kmM >= 500 && o.capacidade_kg && Math.abs(o.capacidade_kg / v.capacidade_kg - 1) <= .05).map(o => o.kml).sort((a, b) => a - b);
    const medi = par.length ? (par[(par.length - 1) >> 1] + par[par.length >> 1]) / 2 : 0;
    if (par.length >= 3 && v.kml < .85 * medi) { v.fora = true; avisos.push(`<b>${esc(v.placa)}</b> faz ${num(v.kml, 1)} km por litro; os parecidos com ele fazem perto de ${num(medi, 1)}. Se rodasse nesse padrão, gastaria uns ${brl(v.kmM * v.rkm * (1 - v.kml / medi))} a menos nos ${num(v.kmM)} km medidos.`); }
    const antes = st.mes ? meses.filter(m => m < st.mes).map(m => med.somar(v.placa, m)).filter(m => m.kml) : [], kA = antes.reduce((t, m) => t + m.kmM, 0), lA = antes.reduce((t, m) => t + m.kmM / m.kml, 0);
    if (kA >= 500 && v.kml < .85 * kA / lA) { v.fora = true; avisos.push(`<b>${esc(v.placa)}</b> caiu de ${num(kA / lA, 1)} para ${num(v.kml, 1)} km por litro em relação aos meses anteriores.`); } }
  // fatura do Sem Parar mais recente: tag paga sem uso e passagem cobrada em outra categoria
  const uf = fatP[fatP.length - 1], pu = uf ? pedag.filter(r => r.fatura === uf.numero) : [], parada = uf ? [...new Set(pu.filter(r => r.tipo === "mensalidade" && !frota.includes(r.placa)).map(r => r.placa))].filter(p => !pu.some(r => r.placa === p && r.tipo !== "mensalidade")) : [];
  if (parada.length) avisos.push(`Sem Parar: ${plural(parada.length, "placa de fora da frota paga", "placas de fora da frota pagam")} mensalidade sem nenhum uso (${brl(pu.filter(r => parada.includes(r.placa)).reduce((t, r) => t + r.valorN, 0))} na última fatura): ${parada.map(esc).join(", ")}.`);
  for (const p of frota) { const l = pu.filter(r => r.placa === p && r.tipo === "passagem" && r.categoria < 10), n = c => l.filter(r => r.categoria === c).length; for (const r of l) if (l.length >= 5 && n(r.categoria) <= l.length * .1) avisos.push(`<b>${esc(p)}</b> foi cobrado como categoria ${r.categoria} em ${horaBR(r.em)} (${esc(nomePraca(r.praca))}, ${brl(r.valor)}), diferente das outras passagens. Vale contestar.`); }
  const viag = {}; for (const r of pedag) if (r.tipo === "passagem" && noMes(r) && frota.includes(r.placa)) (viag[r.dia + r.placa] ||= []).push(r);
  const viagens = Object.entries(viag).sort(([a], [b]) => b.localeCompare(a)).map(([, l]) => l.sort((a, b) => a.em.localeCompare(b.em))), hm = s => new Date(s).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  // o que precisa de olho humano
  const duv = r => r.conferido ? null : !r.placa ? "sem placa na nota" : !frota.includes(r.placa) ? null : limpaPlaca(r.placa_lida) !== r.placa ? "placa digitada errada" : "km_lido" in r && !med.ok.has(r.id) ? (r.km ? "km não combina com os outros" : "sem km") : null;
  const duvidas = [...abast.map(r => ({ r, t: "a", m: duv(r) })), ...pecas.filter((r, i) => pecas.findIndex(x => x.chave === r.chave && !x.conferido) === i).map(r => ({ r, t: "p", m: duv(r) }))].filter(x => x.m).sort((a, b) => b.r.dia.localeCompare(a.r.dia));
  const viz = r => { const l = abast.filter(x => x.placa === r.placa && med.ok.has(x.id) && x.id !== r.id).sort(ordemAb); return [l.filter(x => ordemAb(x, r) < 0).pop(), l.find(x => ordemAb(x, r) > 0)].filter(Boolean).map(x => `${num(x.km)} em ${dataBR(x.dia).slice(0, 5)}`).join(" · "); };
  const outros = abast.filter(r => noMes(r) && r.placa && !frota.includes(r.placa)), porOutro = [...new Set(outros.map(r => r.placa))].map(p => ({ p, l: outros.filter(r => r.placa === p) })), semSep = [...new Set(abast.filter(r => noMes(r) && r.litros == null).map(r => r.chave))];
  const pecasMes = pecas.filter(r => noMes(r) && (!r.placa || frota.includes(r.placa))), semPl = pecasMes.filter(r => !r.placa).reduce((t, r) => t + r.valorN, 0);
  const abMes = abast.filter(r => noMes(r) && (!r.placa || frota.includes(r.placa))).sort(ordemAb).reverse(), traco = (v, f) => v ? f(v) : "—";
  tela.innerHTML = `<h1>Custos da frota</h1><p class="sub">Km, consumo e gasto por veículo, tirados das notas do posto e das autopeças. Só o gestor vê esta aba.</p>
    <div class="cartao sem-impr"><label for="cu-arq">Notas de entrada (ZIP do Kapty ou XMLs) e fatura do Sem Parar (PDF)</label><input id="cu-arq" type="file" accept=".zip,.xml,.pdf" multiple><p class="pequeno">Pode mandar o arquivo inteiro: o app separa o que é da frota e pula nota repetida.</p><div id="cu-prev"></div></div>
    ${meses.length ? `<label for="cu-mes">Mês</label><select id="cu-mes" style="max-width:14em">${meses.map(m => `<option value="${m}" ${m === st.mes ? "selected" : ""}>${nomeMes(m)}</option>`).join("")}<option value="" ${st.mes ? "" : "selected"}>Todos</option></select>
    <div class="numeros"><div><b>${num(tot.km)}</b><span>km rodados</span></div><div><b>${traco(tot.kml, v => num(v, 1))}</b><span>km por litro</span></div><div><b>${traco(tot.rkm, brl)}</b><span>de diesel por km</span></div>${fatP.length ? `<div><b>${tot.pkm == null ? "—" : brl(tot.pkm)}</b><span>de pedágio por km</span></div>` : ""}<div><b>R$ ${num(tot.pecas + semPl)}</b><span>em peças e óleo</span></div></div>
    ${avisos.map(a => `<p class="alerta">${a}</p>`).join("")}
    <div class="scroll"><table><thead><tr><th>Veículo</th><th class="v">Km</th><th class="v">Km por litro</th><th class="v">Diesel por km</th>${fatP.length ? `<th class="v">Pedágio por km</th><th class="v">Os dois por km</th><th class="v">Pedágio no mês</th>` : ""}<th class="v">Diesel com litros na nota</th><th class="v">Peças e óleo</th></tr></thead><tbody>
    ${linhas.sort((a, b) => b.km - a.km).map(v => `<tr><td><b>${esc(v.placa)}</b> <span class="pequeno">${esc(v.tipo)}</span></td><td class="v">${traco(v.km, num)}</td><td class="v ${v.fora ? "alerta" : ""}">${traco(v.kml, x => num(x, 1))}</td><td class="v">${traco(v.rkm, brl)}</td>${fatP.length ? `<td class="v">${v.pkm == null ? "—" : brl(v.pkm)}</td><td class="v"><b>${v.rkm && v.pkm != null ? brl(v.rkm + v.pkm) : "—"}</b></td><td class="v">${traco(v.pedMes, brl)}</td>` : ""}<td class="v">${traco(v.diesel, brl)}</td><td class="v">${traco(v.pecas, brl)}</td></tr>`).join("")}
    ${semPl ? `<tr><td colspan="${fatP.length ? 8 : 5}">Peças sem placa na nota</td><td class="v">${brl(semPl)}</td></tr>` : ""}<tr><td><b>Total</b></td><td class="v"><b>${num(tot.km)}</b></td><td class="v"><b>${traco(tot.kml, x => num(x, 1))}</b></td><td class="v"><b>${traco(tot.rkm, brl)}</b></td>${fatP.length ? `<td class="v">${tot.pkm == null ? "—" : brl(tot.pkm)}</td><td class="v"><b>${tot.rkm && tot.pkm != null ? brl(tot.rkm + tot.pkm) : "—"}</b></td><td class="v">${traco(tot.pedMes, brl)}</td>` : ""}<td class="v"><b>${brl(tot.diesel)}</b></td><td class="v"><b>${brl(tot.pecas + semPl)}</b></td></tr></tbody></table></div>
    <p class="pequeno">Km é a diferença entre as leituras feitas na bomba. O consumo usa só os trechos com litros conhecidos: ${num(tot.kmM)} dos ${num(tot.km)} km.${semSep.length ? ` ${plural(semSep.length, "nota junta", "notas juntam")} vários abastecimentos sem separar litros por placa (${semSep.map(c => `NF ${esc(nN[c]?.nota)}, ${brl(nN[c]?.valor)}`).join("; ")}): dão o km, mas não entram no gasto por veículo. O valor inclui veículos de fora da frota.` : ""} ${fatP.length ? `O pedágio por km usa só os dias já completos na fatura (${jan.map(j => `${dataBR(j.de).slice(0, 5)} a ${dataBR(j.ate).slice(0, 5)}`).join("; ")}), porque a passagem demora a ser lançada; a próxima fatura completa o mês. Mensalidade e estacionamento ficam fora.` : ""} Mão de obra de oficina vem em nota de serviço e não aparece aqui.</p>
    <h2>A conferir${duvidas.length ? ` (${duvidas.length})` : ""}</h2>${duvidas.length ? `<p class="sub">Já deixei a sugestão preenchida; onde está escrito "provável", confirme uma por uma. Km em branco fica fora da conta, sem estragar o resto. <button class="bt sec mini" id="cu-todas">Confirmar as que vieram com placa</button></p>
    <div class="scroll"><table><thead><tr><th>Data</th><th>O que veio na nota</th><th>Placa</th><th>Km</th><th></th></tr></thead><tbody>${duvidas.map(({ r, t, m }, i) => `<tr><td>${dataBR(r.dia).slice(0, 5)}<div class="pequeno">NF ${esc(nN[r.chave]?.nota || "")}</div></td><td><span class="alerta">${m}</span><div class="pequeno">${t === "a" ? `${esc(r.placa_lida || "sem placa")} · km ${num(r.km_lido)}${r.litros ? ` · ${num(r.litros, 1)} L` : ""}${r.motorista ? " · " + esc(r.motorista) : ""}${r.placa ? `<br>vizinhos: ${viz(r) || "nenhum"}` : ""}` : (l => `${esc(nN[r.chave]?.fornecedor || "")}<br>${esc(l[0].descricao)}${l.length > 1 ? ` e mais ${l.length - 1}` : ""} · ${brl(l.reduce((s, x) => s + x.valorN, 0))}`)(pecas.filter(x => x.chave === r.chave && !x.conferido))}</div>${!r.placa && r.sugestao ? `<div class="pequeno"><b>Provável ${esc(r.sugestao)}:</b> ${esc(r.sugestao_motivo)}</div>` : ""}</td>
      <td><select data-cp="${i}" aria-label="Placa" style="min-width:8.5em"><option value="">não sei</option>${[...new Set([...frota, ...(r.placa ? [r.placa] : [])])].map(p => `<option ${p === (r.placa || r.sugestao) ? "selected" : ""}>${esc(p)}</option>`).join("")}<option value="FORA">outro veículo</option></select></td>
      <td>${t === "a" ? `<input data-ck="${i}" type="number" min="0" aria-label="Km" style="width:7.5em" value="${med.ok.has(r.id) ? r.km : ""}">` : ""}</td><td><button class="bt sec mini" data-cs="${i}">Confirmar</button></td></tr>`).join("")}</tbody></table></div>` : `<p class="vazio">Nada pendente.</p>`}
    <details><summary>Abastecimentos da frota (${abMes.length})</summary><div class="scroll"><table><thead><tr><th>Data</th><th>Placa</th><th class="v">Km</th><th class="v">Litros</th><th class="v">Valor</th><th>Motorista</th></tr></thead><tbody>${abMes.map(r => `<tr><td>${dataBR(r.dia).slice(0, 5)}</td><td>${esc(r.placa || "?")}</td><td class="v">${med.ok.has(r.id) ? num(r.km) : `<span class="alerta">${r.km_lido ? num(r.km_lido) + " fora" : "—"}</span>`}</td><td class="v">${r.litros == null ? "—" : num(r.litros, 1)}</td><td class="v">${r.valor == null ? "—" : brl(r.valor)}</td><td>${esc(r.motorista || "")}</td></tr>`).join("")}</tbody></table></div></details>
    <details><summary>Peças e óleo (${pecasMes.length})</summary><div class="scroll"><table><thead><tr><th>Data</th><th>Placa</th><th>Item</th><th>Fornecedor</th><th class="v">Valor</th></tr></thead><tbody>${pecasMes.map(r => `<tr><td>${dataBR(r.dia).slice(0, 5)}</td><td>${esc(r.placa || "?")}</td><td>${esc(r.descricao)}</td><td>${esc(nN[r.chave]?.fornecedor || "")}</td><td class="v">${brl(r.valor)}</td></tr>`).join("")}</tbody></table></div></details>
    ${porOutro.length ? `<details><summary>Outros veículos no posto (${porOutro.length})</summary><p class="pequeno">Vendedores e carros de passeio. Não entram no custo de entrega.</p><div class="scroll"><table><thead><tr><th>Placa</th><th class="v">Vezes</th><th class="v">Gasto com valor na nota</th></tr></thead><tbody>${porOutro.map(x => `<tr><td>${esc(x.p)}</td><td class="v">${x.l.length}</td><td class="v">${brl(x.l.reduce((t, r) => t + r.valorN, 0))}</td></tr>`).join("")}</tbody></table></div></details>` : ""}
    ${viagens.length ? `<details><summary>Viagens pelo pedágio (${viagens.length})</summary><p class="pequeno">Um dia de um veículo por linha. Destino deduzido das praças. Quem não passa em pedágio (Campos do Jordão, Cunha, Lorena) não aparece.</p><div class="scroll"><table><thead><tr><th>Dia</th><th>Placa</th><th>Destino</th><th>Primeira e última</th><th>Praças</th><th class="v">Pedágio</th></tr></thead><tbody>${viagens.map(l => `<tr><td>${dataBR(l[0].dia).slice(0, 5)}</td><td>${esc(l[0].placa)}</td><td>${destinoPedagio(l)}</td><td>${hm(l[0].em)} a ${hm(l[l.length - 1].em)}</td><td class="pequeno">${esc([...new Set(l.map(r => nomePraca(r.praca)))].join(", "))}</td><td class="v">${brl(l.reduce((t, r) => t + r.valorN, 0))}</td></tr>`).join("")}</tbody></table></div></details>` : ""}` : `<p class="vazio">Nenhuma nota ainda. Envie o arquivo de entradas acima.</p>`}`;
  $("#cu-mes")?.addEventListener("change", e => { st.mes = e.target.value; desenhar(); });
  const salvar = async i => { const { r, t } = duvidas[i], p = tela.querySelector(`[data-cp="${i}"]`).value;
    if (!p) throw new Error("Escolha a placa ou “outro veículo”.");
    const lida = limpaPlaca(r.placa_lida), upd = { placa: p === "FORA" ? (lida && !frota.includes(lida) ? lida : "FORA") : p, conferido: true }; if (t === "a") upd.km = Number(tela.querySelector(`[data-ck="${i}"]`).value) || null;
    const { data, error } = await (t === "a" ? sb.from("custo_abastecimentos").update(upd).eq("id", r.id) : sb.from("custo_pecas").update(upd).eq("chave", r.chave).eq("conferido", false)).select("chave"); /* peça: vale para a nota inteira */ if (error) throw error; if (!data?.length) throw new Error("não gravou"); };
  tela.querySelectorAll("[data-cs]").forEach(b => b.addEventListener("click", async () => { b.disabled = true; try { await salvar(Number(b.dataset.cs)); desenhar(); } catch (e) { b.disabled = false; toast(e.message); } }));
  $("#cu-todas")?.addEventListener("click", async e => { e.target.disabled = true; try { for (let i = 0; i < duvidas.length; i++) if (duvidas[i].r.placa) await salvar(i); /* sugestão só provável: uma por uma */ } catch (er) { toast("Parou no meio: " + er.message); } desenhar(); });
  $("#cu-arq").addEventListener("change", async e => {
    const cx = $("#cu-prev"), av = empresas.find(x => x.codigo === "avicola")?.cnpj; cx.innerHTML = `<p class="carregando">Lendo…</p>`;
    const erros = [], novas = new Map(), canc = new Set(), fats = new Map(); let lidas = 0;
    for (const f of e.target.files) if (/\.pdf$/i.test(f.name)) try { const p = lerFaturaPedagio(await linhasPdf(f), f.name, av, frota); fats.set(p.numero, p); } catch (er) { erros.push(er.message); }
    try { for (const f of [...e.target.files].filter(f => !/\.pdf$/i.test(f.name))) for (const x of /\.zip$/i.test(f.name) ? await abrirZip(f) : [{ nome: f.name, texto: await f.text() }]) {
      if (/<(\w+:)?infEvento\b/.test(x.texto)) { if (/<tpEvento>11011[12]</.test(x.texto)) canc.add((x.texto.match(/<chNFe>(\d{44})</) || [])[1]); continue; } // cancelamento
      lidas++; try { const n = lerCusto(x.texto, x.nome, av, frota); if (n) novas.set(n.chave, n); } catch (er) { erros.push(er.message); } }
    } catch (er) { erros.push(er.message); }
    canc.forEach(c => novas.delete(c));
    const ch = [...novas.keys()]; let ja = 0;
    for (let j = 0; j < ch.length; j += 100) { const { data, error } = await sb.from("custo_notas").select("chave").in("chave", ch.slice(j, j + 100)); if (error) { cx.innerHTML = `<p class="erro">Não consegui ver o que já foi importado: ${esc(error.message)}</p>`; return; } data.forEach(x => { novas.delete(x.chave); ja++; }); }
    for (const f of fatP) if (fats.delete(f.numero)) ja++;
    const l = [...novas.values()], lf = [...fats.values()], so = t => l.filter(n => n.tipo === t), v = x => brl(x.reduce((t, n) => t + n.valor, 0));
    cx.innerHTML = `${erros.length ? `<p class="erro">${erros.map(esc).join("<br>")}</p>` : ""}${lf.map(f => `<p>Fatura do Sem Parar ${esc(f.numero)}, fechada em ${dataBR(f.fechamento)}: <b>${plural(f.linhas.filter(x => x.tipo === "passagem").length, "passagem", "passagens")}</b>, ${brl(f.valor)}, soma conferida.</p>`).join("")}${!lidas ? (ja && !lf.length ? "<p>Esta fatura já estava no app.</p>" : "") : `<p>${plural(lidas, "nota lida", "notas lidas")}: <b>${so("posto").length} do posto</b> (${v(so("posto"))}) e <b>${so("pecas").length} de peças</b> (${v(so("pecas"))}) para gravar.${ja ? ` ${plural(ja, "já estava", "já estavam")} no app.` : ""} O resto é mercadoria e fica de fora.</p>`}${l.length || lf.length ? `<button class="bt" id="cu-ok">Gravar</button>` : ""}`;
    $("#cu-ok")?.addEventListener("click", async ev => { ev.target.disabled = true; let data = 0, error = null; for (const [fn, p] of [["custos_gravar", l], ["custos_gravar_pedagio", lf]]) if (p.length && !error) { const x = await sb.rpc(fn, { p }); error = x.error; data += x.data || 0; } if (error) { ev.target.disabled = false; toast("Não gravou: " + error.message, 8000); return; } st.mes = null; toast(`${plural(data, "documento gravado", "documentos gravados")}.`); desenhar(); });
  });
}

// ---------- TESTE (fase 1): sugestão de cargas pelos pedidos do Velis ----------
// Só lê: os pedidos vêm do Velis por GET (função do servidor). Não cria carga, não mexe na fila de notas, não grava no Velis.
const MARGEM_VAR = 0.10;
const REF_BONGO_ALERTA = 1600, REF_BONGO = 1790; // Marcelo 24/12: "geralmente é um bongo, em torno de 1600 a 1800 kg" (estimativa, não capacidade cadastrada) // peso variável do pedido é estimado: mostra ±10%
// Santa Massa (Marcelo, 02/01/2027): pedido até as 16h sai na carga do dia seguinte; às 16h ele é faturado no portal e aí se separa. O portal não mostra a hora do pedido:
// depois que as notas do dia são lidas, o pedido que sobrou em "a faturar" é da carga seguinte. Só feriados nacionais de data fixa; nos outros, a gestão muda a data na tela.
const FERIADO_FIXO = new Set(["01-01", "04-21", "05-01", "09-07", "10-12", "11-02", "11-15", "11-20", "12-25"]), CORTE_SM = "T16:00:00";
const utilSm = s => ![0, 6].includes(new Date(s + "T12:00:00").getDay()) && !FERIADO_FIXO.has(s.slice(5));
const andaSm = (s, p) => { let d = addDias(s, p); while (!utilSm(d)) d = addDias(d, p); return d; };
function cargaSm(sai, pedidos, notas, notasLidasEm, h = hoje()) {
  const fat = andaSm(sai, -1), fechouHoje = notas.some(n => n.emissao === h) && !!notasLidasEm && new Date(notasLidasEm) >= new Date(h + CORTE_SM);
  const aberto = utilSm(h) && !fechouHoje ? h : andaSm(h, 1), doDia = notas.filter(n => n.emissao >= fat && n.emissao < sai), vai = (p, ate) => p.liberado || p.previsto <= ate; // aberto = faturamento que ainda recebe pedido
  if (fat < aberto) return { fase: "fechada", fat, notas: doDia, pedidos: [], depois: pedidos.filter(p => vai(p, aberto)), depoisSai: andaSm(aberto, 1) };
  if (fat === aberto) return { fase: "aberta", fat, notas: doDia, pedidos: pedidos.filter(p => vai(p, fat)), depois: [] };
  const antes = andaSm(fat, -1); return { fase: "futura", fat, notas: [], pedidos: pedidos.filter(p => !p.liberado && p.previsto > antes && p.previsto <= fat), depois: [] };
}
const semAcentoUp = s => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();
function pesoPedidoVelis(itens, manual, velis) {
  let kg = 0, kgVar = 0, sem = 0; const semLista = [];
  for (const it of itens || []) {
    const q = Number(it.qtd || 0), un = (it.unidade || "").toUpperCase();
    if (it.pesavel || un === "KG") { kg += q; if (it.pesavel) kgVar += q; continue; }
    const r = pesoItem({ codigo: it.codigo, quantidade: q, unidade: un, descricao: it.descricao }, manual, 1, velis);
    if (r.peso_kg == null) { sem++; semLista.push(it); } else kg += r.peso_kg;
  }
  return { kg, kgVar, sem, semLista };
}
// Junta os pedidos por cliente e divide por região: Ubatuba e São José = 1 carga; Guará/Aparecida/Pinda = até 2;
// as outras, quantas a referência de capacidade pedir. Cidade inteira fica junta quando cabe.
function sugerirCargas(clientes, regioes, ref) {
  const porReg = new Map();
  for (const c of clientes) {
    const r = regioes[c.cidade] || { regiao: "Sem região: " + (c.cidade || "cidade?"), max_caminhoes: null, semRegiao: true };
    if (!porReg.has(r.regiao)) porReg.set(r.regiao, { r, cl: [] });
    porReg.get(r.regiao).cl.push(c);
  }
  const cargas = [];
  for (const [regiao, { r, cl }] of porReg) {
    const total = cl.reduce((t, c) => t + c.kg, 0);
    let n = r.max_caminhoes === 1 ? 1 : Math.max(1, Math.ceil(total / ref)); let aviso = "";
    if (r.max_caminhoes && n > r.max_caminhoes) { n = r.max_caminhoes; aviso = `Passa de ${r.max_caminhoes} × ${num(ref)} kg: não cabe em ${r.max_caminhoes} caminhão(ões) da referência.`; }
    const cam = Array.from({ length: n }, (_, i) => ({ regiao, i, n, cl: [], kg: 0 }));
    const cidades = new Map(); for (const c of cl) { if (!cidades.has(c.cidade)) cidades.set(c.cidade, []); cidades.get(c.cidade).push(c); }
    const menor = () => cam.reduce((a, b) => b.kg < a.kg ? b : a);
    for (const lc of [...cidades.values()].sort((a, b) => b.reduce((t, c) => t + c.kg, 0) - a.reduce((t, c) => t + c.kg, 0))) {
      const kc = lc.reduce((t, c) => t + c.kg, 0);
      if (n === 1 || kc <= ref) { const m = menor(); m.cl.push(...lc); m.kg += kc; }
      else for (const c of [...lc].sort((a, b) => b.kg - a.kg)) { const m = menor(); m.cl.push(c); m.kg += c.kg; }
    }
    for (const c of cam) if (c.cl.length) cargas.push({ ...c, aviso, semRegiao: !!r.semRegiao, chave: regiao + "#" + c.i });
  }
  return cargas.sort((a, b) => (a.semRegiao - b.semRegiao) || b.kg - a.kg);
}
function casarPedidosNotas(pedidos, notas) { // nota do app (importada) com mesmo CNPJ e valor (±1% ou R$ 1), emitida no dia do pedido ou depois
  const usada = new Set(), m = new Map();
  for (const p of [...pedidos].sort((a, b) => (a.enviado_em || "").localeCompare(b.enviado_em || ""))) {
    const v = Number(p.valor || 0);
    const n = notas.find(n => n.velis_pedido_id === p.id) || notas.find(n => !n.velis_pedido_id && !usada.has(n.id) && n.cnpj && n.cnpj === p.cnpj && n.emissao >= (p.enviado_em || "").slice(0, 10) && Math.abs(Number(n.valor) - v) <= Math.max(1, v * 0.01));
    if (n) { usada.add(n.id); m.set(p.id, n); }
  }
  return m;
}
function inicioPadraoPedidos() { // último dia útil antes de hoje, 17h
  const d = new Date(); d.setDate(d.getDate() - 1); while ([0, 6].includes(d.getDay())) d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10) + "T17:00";
}
async function inicioPelasNotas() { // pedidos depois das 17h do dia anterior à última nota importada: os de antes já viraram nota
  const { data } = await sb.from("entregas").select("emissao").eq("empresa_id", 1).not("emissao", "is", null).order("emissao", { ascending: false }).limit(1);
  const ult = data?.[0]?.emissao; if (!ult) return inicioPadraoPedidos();
  return addDias(ult, -1) + "T17:00";
}
// ---------- Previsão de carga com ordem de entrega (antes do faturamento) ----------
// Lista de paradas guardada em previsoes_carga; itens e pesos vêm na hora dos pedidos do Velis (pedidos_velis) e das notas já na fila.
// Não é carga real: não cria carga, não mexe na fila, não grava no Velis.
// O K2 põe no fim do nome do produto a embalagem DAQUELA nota ("... 9MMK 2 CX", "... K 3 PC").
// Somando várias notas, esse texto não vale como total: tira do nome e soma o de cada nota.
const EMB_NOTA = /\s+(\d+)\s+(CX|PC|PCS|PCT|PT|UN|SC|FD|BD)\s*$/i;
function embNota(desc) { const d = desc || "", m = d.match(EMB_NOTA);
  if (!m || /(?:C\/|COM|X)\s*$/i.test(d.slice(0, m.index))) return { base: d, n: null, un: null };
  return { base: d.slice(0, m.index).trim(), n: Number(m[1]), un: m[2].toUpperCase() }; }
function somaEmb(x, desc) { const e = embNota(desc); if (e.n == null) { x.embFalta = true; return; } x.emb = x.emb || {}; x.emb[e.un] = (x.emb[e.un] || 0) + e.n; }
const embTotal = x => { const ks = Object.keys(x.emb || {}); return !x.embFalta && ks.length === 1 ? `${num(x.emb[ks[0]], 0)} ${ks[0]}` : ""; };
const embHtml = x => { const t = embTotal(x); return t ? `<div class="pequeno">Total das notas: <b>${esc(t)}</b></div>` : (x.emb ? `<div class="pequeno">Embalagens: confira nas notas</div>` : ""); };
const cxTxt = (desc, un, q) => { const d = (desc || "").toUpperCase();
  if (un === "CX") return qtdN(q) + " cx";
  let m = d.match(/(?:CX|CAIXAS?)\s*(?:C\/|COM)\s*(\d+(?:,\d+)?)\s*K/);
  if (un === "KG" && m) return num(q / Number(m[1].replace(",", ".")), 1).replace(/,0$/, "") + " cx";
  m = d.match(/(?:CX|CAIXA)\s*(?:C\/|COM)\s*(\d+)\s*(?:UN|PACOTES|PCT)/);
  if ((un === "UN" || un === "PT") && m) return num(q / Number(m[1]), 1).replace(/,0$/, "") + " cx";
  return ""; };
const qtdN = q => num(q, 2).replace(/,?0+$/, "");
// Caixa fechada: item em KG cuja descrição traz o peso da caixa ("CX C/ 14 KG") e que, nas notas já importadas
// (pelo menos 2), sempre saiu em caixas inteiras. Só então a previsão arredonda o pedido para cima, para caixas inteiras.
const caixaKgDesc = desc => { const m = (desc || "").toUpperCase().match(/(?:CX|CAIXAS?)\s*(?:C\/|COM)?\s*(\d+(?:,\d+)?)\s*K/); return m ? Number(m[1].replace(",", ".")) : null; };
const multiplo = (q, c) => Math.abs(q / c - Math.round(q / c)) < 0.005;
async function mapaCaixaFechada(codigos) {
  const m = new Map(); if (!codigos.length) return m;
  const { data } = await sb.from("entrega_itens").select("codigo,descricao,quantidade,unidade").in("codigo", codigos).limit(5000);
  const por = new Map(); for (const i of data || []) { if ((i.unidade || "").toUpperCase() !== "KG") continue; if (!por.has(i.codigo)) por.set(i.codigo, []); por.get(i.codigo).push(i); }
  for (const [cod, l] of por) { const c = caixaKgDesc(l[0].descricao); if (!c || l.length < 2) continue;
    if (l.every(i => multiplo(Number(i.quantidade), c))) m.set(cod, { caixa: c, notas: l.length }); }
  return m;
}
// Diferença entre a primeira leitura do pedido (itens_originais) e a leitura atual do Velis, por produto
function mudancasPedido(p) {
  if (!p.itens_originais) return [];
  const soma = l => { const m = new Map(); for (const i of l || []) { const k = String(i.codigo); m.set(k, { q: (m.get(k)?.q || 0) + Number(i.qtd || 0), d: i.descricao, u: (i.unidade || "").toUpperCase() }); } return m; };
  const a = soma(p.itens_originais), b = soma(p.itens), r = [];
  for (const [k, x] of a) { const y = b.get(k); if (!y) r.push({ codigo: k, descricao: x.d, de: x.q, para: 0, u: x.u }); else if (Math.abs(y.q - x.q) > 0.001) r.push({ codigo: k, descricao: x.d, de: x.q, para: y.q, u: x.u }); }
  for (const [k, y] of b) if (!a.has(k)) r.push({ codigo: k, descricao: y.d, de: 0, para: y.q, u: y.u });
  return r;
}
const txtMud = m => m.de === 0 ? `entrou ${m.codigo} ${qtdN(m.para)} ${m.u}` : m.para === 0 ? `saiu ${m.codigo} (${qtdN(m.de)} ${m.u})` : `${m.codigo} ${qtdN(m.de)} → ${qtdN(m.para)} ${m.u}`;
async function dadosPrevisoes() {
  const hoje = new Date(); hoje.setDate(hoje.getDate() - 1);
  const { data: oficina } = await sb.from("veiculos").select("placa,manutencao_obs").eq("em_manutencao", true);
  const { data: capV } = await sb.from("veiculos").select("placa,capacidade_kg,descricao");
  const ofM = new Map((oficina || []).map(v => [v.placa, v]));
  const { data: prevs } = await sb.from("previsoes_carga").select("*").gte("data_viagem", hoje.toISOString().slice(0, 10)).order("data_viagem").order("id");
  const ids = [...new Set((prevs || []).flatMap(p => (p.paradas || []).flatMap(s => s.pedidos || [])))];
  const nfs = [...new Set((prevs || []).flatMap(p => (p.paradas || []).flatMap(s => s.notas || [])))];
  const [{ data: peds }, { data: nts }, manual, velis, varS] = await Promise.all([
    ids.length ? sb.from("pedidos_velis").select("id,enviado_em,valor,itens,itens_originais,cliente_nome").in("id", ids) : { data: [] },
    nfs.length ? sb.from("entregas").select("id,nota_k2,valor,emissao,carga_id,status,entrega_itens(n_item,codigo,descricao,unidade,quantidade,peso_kg)").eq("empresa_id", 1).in("nota_k2", nfs) : { data: [] },
    mapaPesoManual(), mapaPesoVelis(), mapaVariavel()]);
  const pedM = new Map((peds || []).map(p => [Number(p.id), p])), ntM = new Map((nts || []).map(n => [String(n.nota_k2), n]));
  const cxF = await mapaCaixaFechada([...new Set((peds || []).flatMap(p => (p.itens || []).filter(i => (i.unidade || "").toUpperCase() === "KG").map(i => String(i.codigo))))]);
  const montar = prev => (prev.paradas || []).slice().sort((a, b) => a.ordem - b.ordem).map(s => {
    const itens = [], falta = [], mudou = []; let valor = 0;
    for (const id of s.pedidos || []) { const p = pedM.get(Number(id)); if (!p) { falta.push("pedido " + id); continue; } valor += Number(p.valor || 0);
      for (const m of mudancasPedido(p)) mudou.push({ ...m, pedido: id });
      for (const it of p.itens || []) { let q = Number(it.qtd || 0); const un = (it.unidade || "").toUpperCase(), pes = !!it.pesavel || varS.has("1|" + it.codigo);
        let kg = null, est = false, arred = null; const cf = !pes && un === "KG" ? cxF.get(String(it.codigo)) : null;
        if (cf && q >= cf.caixa && !multiplo(q, cf.caixa)) { /* abaixo de 1 caixa pode sair fracionado: fica o pedido */ const cx = Math.ceil(q / cf.caixa - 0.005); arred = { de: q, cx, caixa: cf.caixa }; q = Math.round(cx * cf.caixa * 1000) / 1000; }
        if (pes || un === "KG") kg = q; else { const r = pesoItem({ codigo: it.codigo, quantidade: q, unidade: un, descricao: it.descricao }, manual, 1, velis); kg = r.peso_kg; est = true; }
        itens.push({ codigo: it.codigo, descricao: it.descricao, unidade: un, qtd: q, pes, kg, est, arred, origem: "pedido " + id }); } }
    for (const nf of s.notas || []) { const n = ntM.get(String(nf)); if (!n) { falta.push("NF " + nf); continue; } valor += Number(n.valor || 0);
      for (const it of (n.entrega_itens || []).sort((a, b) => a.n_item - b.n_item)) { const un = (it.unidade || "").toUpperCase();
        itens.push({ codigo: it.codigo, descricao: it.descricao, unidade: un, qtd: Number(it.quantidade || 0), pes: varS.has("1|" + it.codigo), kg: it.peso_kg == null ? null : Number(it.peso_kg), est: false, origem: "NF " + nf, nota: true }); } }
    for (const sm of s.sm || []) { valor += Number(sm.valor || 0); // Santa Massa: notas/pedidos lidos do portal (só leitura), caixas x kg líquido
      for (const it of sm.itens || []) itens.push({ codigo: it.codigo, descricao: it.descricao, unidade: "CX", qtd: Number(it.qtd || 0), pes: false, kg: it.kg == null ? null : Number(it.kg), est: false, origem: "SM NF " + sm.nota, sm: true }); }
    const kg = itens.reduce((t, i) => t + (i.kg || 0), 0), kgVar = itens.filter(i => i.pes).reduce((t, i) => t + (i.kg || 0), 0);
    return { ...s, itens, falta, mudou, valor, kg, kgVar, kgSM: itens.filter(i => i.sm).reduce((t, i) => t + (i.kg || 0), 0), semPeso: itens.filter(i => i.kg == null).length, soNota: !(s.pedidos || []).length && (s.notas || []).length > 0 };
  });
  const { data: sinc } = await sb.from("sincronizacoes").select("ultima_ok").eq("nome", "pedidos_velis").maybeSingle();
  const lidoEm = sinc?.ultima_ok || null, maisAntigo = (peds || []).map(p => p.enviado_em).filter(Boolean).sort()[0] || null;
  return (prevs || []).map(p => { const par = montar(p); return { ...p, par, lidoEm, maisAntigo, mudou: par.reduce((t, s) => t + (s.mudou.length ? 1 : 0), 0), arred: par.flatMap(s => s.itens.filter(i => i.arred)), oficina: ofM.get(p.veiculo) || null, cap: Number((capV || []).find(v => v.placa === p.veiculo)?.capacidade_kg) || null, kgRede: par.filter(s => s.rede).reduce((t, s) => t + s.kg, 0), kgSM: par.reduce((t, s) => t + s.kgSM, 0), kg: par.reduce((t, s) => t + s.kg, 0), kgVar: par.reduce((t, s) => t + s.kgVar, 0), valor: par.reduce((t, s) => t + s.valor, 0) }; });
}
const nomePrev = p => `${esc(p.regiao)} · ${new Date(p.data_viagem + "T12:00").toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" })}${p.veiculo ? " · " + esc(p.veiculo) : ""}`;
const txtArred = a => `pedido ${qtdN(a.de)} kg → ${a.cx} cx de ${qtdN(a.caixa)} kg`;
const quandoLido = p => p.lidoEm ? new Date(p.lidoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "nunca";
const htmlMud = s => s.mudou.length ? `<div class="pequeno alerta">Mudou no Velis desde a 1ª leitura: ${esc(s.mudou.map(txtMud).join("; "))}</div>` : "";
const kgEst = i => i.kg == null ? `<span class="selo semplaca">sem peso</span>` : (i.pes || i.est ? "~" : "") + num(i.kg, 1);
function resumoPrev(p) {
  return `<p><b>${p.par.length} paradas · ${num(p.kg, 0)} kg</b>${p.kgSM ? ` (Avícola ${num(p.kg - p.kgSM, 0)} kg + Santa Massa ${num(p.kgSM, 0)} kg)` : ""}${p.kgVar ? ` · peso variável ~${num(p.kgVar, 0)} kg` : ""} · R$ ${num(p.valor, 2)}</p>
    ${p.veiculo ? barraOcupacao(p.kg, p.cap) : ""}
    ${p.kgRede ? `<p class="pequeno">Lojas de rede (rota Redes) nesta previsão: <b>${num(p.kgRede, 0)} kg</b> em ${p.par.filter(s => s.rede).length} parada(s). Sem elas: <b>${num(p.kg - p.kgRede, 0)} kg</b>.</p>` : ""}`; }
function htmlPrevisoes(prevs) {
  if (!prevs.length) return "";
  return `<h2>Previsão de carga com ordem de entrega</h2>` + prevs.map(p => `<div class="cartao prev-carga">
    <h2 style="margin-top:0">${nomePrev(p)} <span class="selo semplaca">previsão</span></h2>
    ${resumoPrev(p)}
    ${p.oficina ? `<p class="alerta">O ${esc(inic(p.veiculo))} (${esc(p.veiculo)}) está marcado como em manutenção${p.oficina.manutencao_obs ? ": " + esc(p.oficina.manutencao_obs) : ""}. Escolha outro caminhão para esta carga.</p>` : ""}
    ${p.rota_obs ? `<p class="pequeno">${esc(p.rota_obs)}</p>` : ""}
    <p class="pequeno">Feita pelos pedidos do Velis antes do faturamento: não é carga real e não mexe na fila. Quantidade e peso podem mudar na nota.</p>
    <p class="pequeno"><b>Pedidos lidos do Velis em ${esc(quandoLido(p))}.</b> Antes de separar, aperte "Ler pedidos do Velis agora" (abaixo) para pegar o que o vendedor mudou.${p.mudou ? ` <span class="alerta"><b>${p.mudou} parada(s) com pedido mudado desde a 1ª leitura</b> (em vermelho).</span>` : ""}</p>
    ${p.arred.length ? `<p class="pequeno">Arredondado para caixa fechada (como a nota sai): ${esc(p.arred.map(i => `${i.codigo} ${txtArred(i.arred)}`).join("; "))}.</p>` : ""}
    <div class="fila sem-impr" style="flex-wrap:wrap;gap:.4em"><button class="bt sec mini" data-pv-rom="${p.id}">Romaneio prévio (PDF)</button><button class="bt sec mini" data-pv-sep="${p.id}">Separação por produto (PDF)</button></div>
    <div class="scroll"><table><thead><tr><th class="v">Nº</th><th>Cliente</th><th>Bairro</th><th>Endereço</th><th>Pedidos / notas</th><th class="v">Kg</th><th class="v">Valor</th><th class="sem-impr">Ordem</th></tr></thead><tbody>
    ${p.par.map((s, i) => `<tr><td class="v"><b>${i + 1}</b></td><td>${esc(s.nome)}${s.obs ? `<div class="pequeno">${esc(s.obs)}</div>` : ""}${htmlMud(s)}${s.falta.length ? `<div class="pequeno alerta">não achado: ${esc(s.falta.join(", "))}</div>` : ""}</td><td>${esc(s.bairro || "")}</td><td>${esc(s.endereco || "")}</td>
      <td>${[...(s.pedidos || []).map(String), ...(s.notas || []).map(n => "NF " + n)].map(esc).join(", ")}${s.soNota ? ` <span class="selo">já faturado</span>` : ""}</td><td class="v">${num(s.kg, 0)}${s.kgVar ? `<div class="pequeno origem-peso">~${num(s.kgVar, 0)} variável</div>` : ""}</td><td class="v">${num(s.valor, 2)}</td>
      <td class="sem-impr" style="white-space:nowrap"><button class="link" data-pv-sobe="${p.id}|${i}" ${i ? "" : "disabled"} aria-label="Subir ${esc(s.nome)}">↑</button> <button class="link" data-pv-desce="${p.id}|${i}" ${i < p.par.length - 1 ? "" : "disabled"} aria-label="Descer ${esc(s.nome)}">↓</button></td></tr>`).join("")}
    </tbody></table></div></div>`).join("");
}
function ligarPrevisoes(prevs, st) {
  const mover = async (pid, i, d) => { const p = prevs.find(x => String(x.id) === pid); const par = (p.paradas || []).slice().sort((a, b) => a.ordem - b.ordem).map(s => ({ ...s })); // guarda tudo (Santa Massa, rede)
    const j = i + d; if (j < 0 || j >= par.length) return; [par[i], par[j]] = [par[j], par[i]]; par.forEach((s, k) => s.ordem = k + 1);
    const { error } = await sb.from("previsoes_carga").update({ paradas: par, atualizado_em: new Date().toISOString() }).eq("id", p.id);
    if (error) toast("Erro: " + error.message); desenhar(); };
  tela.querySelectorAll("[data-pv-sobe]").forEach(b => b.addEventListener("click", () => { const [p, i] = b.dataset.pvSobe.split("|"); mover(p, Number(i), -1); }));
  tela.querySelectorAll("[data-pv-desce]").forEach(b => b.addEventListener("click", () => { const [p, i] = b.dataset.pvDesce.split("|"); mover(p, Number(i), 1); }));
  tela.querySelectorAll("[data-pv-rom]").forEach(b => b.addEventListener("click", () => { st.vista = { id: b.dataset.pvRom, tipo: "rom" }; desenhar(); }));
  tela.querySelectorAll("[data-pv-sep]").forEach(b => b.addEventListener("click", () => { st.vista = { id: b.dataset.pvSep, tipo: "sep" }; desenhar(); }));
}
async function telaPrevisaoVista(st) {
  tela.innerHTML = `<p class="vazio">Carregando…</p>`;
  const p = (await dadosPrevisoes()).find(x => String(x.id) === String(st.vista.id));
  const voltar = `<div class="fila sem-impr" style="justify-content:space-between"><button class="bt sec" id="pv-volta">← Voltar</button><button class="bt" id="pv-imp">Gerar PDF</button></div>`;
  if (!p) { tela.innerHTML = voltar + `<p class="vazio">Previsão não encontrada.</p>`; }
  else if (st.vista.tipo === "rom") {
    tela.innerHTML = voltar + `<h1>Romaneio PRÉVIO · ${nomePrev(p)}</h1>
      <p class="alerta"><b>Estimativa, não é o romaneio definitivo.</b> Itens dos pedidos do Velis (e das notas já na fila). Quantidade e peso podem mudar no faturamento; o romaneio que vale sai pela aba Romaneio quando as notas forem importadas. Peso variável com o peso pedido (~). Itens em kg vendidos em caixa fechada já arredondados para caixas inteiras. ${p.kgSM ? "Santa Massa pelas notas/pedidos do portal (caixas × peso líquido)." : "Só Avícola."} Pedidos lidos do Velis em ${esc(quandoLido(p))}. Impresso em ${esc(new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }))}.</p>
      ${p.rota_obs ? `<p class="pequeno">${esc(p.rota_obs)}</p>` : ""}
      ${resumoPrev(p)}
      ${p.par.map((s, i) => `<div class="prev-par"><div class="fila" style="justify-content:space-between"><b>${i + 1}. ${esc(s.nome)}${s.rede ? ' <span class="selo semplaca">rede</span>' : ""}${(s.sm || []).length ? ' <span class="selo">SM</span>' : ""}</b><b>${num(s.kg, 1)} kg · R$ ${num(s.valor, 2)}</b></div>
        <div class="pequeno">${esc([s.bairro, s.endereco, [...(s.pedidos || []).map(x => "pedido " + x), ...(s.notas || []).map(n => "NF " + n), ...(s.sm || []).map(m => "SM NF " + m.nota)].join(", ") + (s.soNota ? " (já faturado)" : ""), s.obs].filter(Boolean).join(" · "))}</div>${htmlMud(s)}
        <table><thead><tr><th>✓</th><th>Cód.</th><th>Produto</th><th class="v">Qtd</th><th>Un.</th><th class="v">Caixas</th><th class="v">Kg</th></tr></thead><tbody>
        ${s.itens.map(it => `<tr><td>☐</td><td>${esc(it.codigo)}</td><td>${it.sm ? "<b>SM</b> " : ""}${esc(it.descricao || "")}${it.pes ? ` <span class="selo">pesável</span>` : ""}${it.arred ? `<div class="pequeno">${esc(txtArred(it.arred))}</div>` : ""}</td><td class="v">${qtdN(it.qtd)}</td><td>${esc(it.unidade)}</td><td class="v">${cxTxt(it.descricao, it.unidade, it.qtd)}</td><td class="v">${kgEst(it)}</td></tr>`).join("")}</tbody></table></div>`).join("")}
      <div class="fila" style="margin-top:2em;gap:2em"><div style="flex:1;border-top:1px solid #333">Conferente</div><div style="flex:1;border-top:1px solid #333">Motorista</div><div style="flex:1;border-top:1px solid #333">Data / hora de saída</div></div>`;
  } else {
    const prod = new Map(), jaNota = [];
    p.par.forEach((s, i) => s.itens.forEach(it => { if (it.nota) { jaNota.push({ ...it, parada: i + 1 }); return; }
      if (!prod.has(it.codigo)) prod.set(it.codigo, it.sm ? { ...it, descricao: "Santa Massa · " + (it.descricao || ""), qtd: 0, kg: 0, semKg: false, por: [] } : { ...it, qtd: 0, kg: 0, semKg: false, por: [] });
      const x = prod.get(it.codigo); x.qtd += it.qtd; if (it.kg == null) x.semKg = true; else x.kg += it.kg; x.por.push(`${i + 1}: ${qtdN(it.qtd)}`); }));
    const bloco = (tit, sub, l) => { l.sort((a, b) => (a.descricao || "").localeCompare(b.descricao || ""));
      return `<h2>${tit}</h2><p class="sub">${sub}</p><div class="scroll"><table><thead><tr><th>✓</th><th>Cód.</th><th>Produto</th><th class="v">Qtd total</th><th>Un.</th><th class="v">Caixas</th><th class="v">Kg</th><th>Por parada (nº: qtd)</th></tr></thead><tbody>
      ${l.map(x => `<tr><td>☐</td><td>${esc(x.codigo)}</td><td>${esc(x.descricao || "")}</td><td class="v"><b>${qtdN(x.qtd)}</b></td><td>${esc(x.unidade)}</td><td class="v">${cxTxt(x.descricao, x.unidade, x.qtd)}</td><td class="v">${(x.pes || x.est ? "~" : "") + num(x.kg, 1)}${x.semKg ? " + sem peso" : ""}</td><td class="pequeno">${esc(x.por.join(" · "))}</td></tr>`).join("")}
      <tr><td></td><td></td><td><b>Total (${l.length} produtos)</b></td><td></td><td></td><td></td><td class="v"><b>${num(l.reduce((t, x) => t + x.kg, 0), 0)} kg</b></td><td></td></tr></tbody></table></div>`; };
    const pes = [...prod.values()].filter(x => x.pes), np = [...prod.values()].filter(x => !x.pes);
    tela.innerHTML = voltar + `<h1>Separação por produto (estimativa) · ${nomePrev(p)}</h1>
      <p class="alerta"><b>Para adiantar a separação enquanto o faturamento acontece.</b> Soma dos pedidos do Velis; a nota pode mudar quantidade e peso. "Por parada" usa a ordem de entrega. Pesáveis = marcados como pesáveis no Velis: peso pedido, o real sai na pesagem. Peso de item vendido por unidade estimado pela descrição (~). Itens em kg vendidos em caixa fechada já arredondados para caixas inteiras${p.arred.length ? ` (${esc(p.arred.map(i => i.codigo).filter((c, k, a) => a.indexOf(c) === k).join(", "))})` : ""}. Pedidos lidos do Velis em ${esc(quandoLido(p))}${p.mudou ? `; ${p.mudou} parada(s) com pedido mudado desde a 1ª leitura` : ""}. ${p.kgSM ? "Santa Massa pelas notas/pedidos do portal (caixas × peso líquido), marcada como Santa Massa." : "Só Avícola."} Impresso em ${esc(new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }))}.</p>
      <p><b>Pesáveis ~${num(pes.reduce((t, x) => t + x.kg, 0), 0)} kg</b> (${pes.length} produtos) · <b>Não pesáveis ~${num(np.reduce((t, x) => t + x.kg, 0), 0)} kg</b> (${np.length} produtos)</p>
      ${bloco("1. Pesáveis (pesar na separação)", "Separar e pesar; anotar o peso real de cada parada para o faturamento.", pes)}
      ${bloco("2. Não pesáveis", "Peso fixo por caixa, pacote ou unidade.", np)}
      ${jaNota.length ? `<h2>Já faturado (notas na fila)</h2><p class="sub">Conferir se já está separado; não somado acima.</p><div class="scroll"><table><thead><tr><th>✓</th><th class="v">Parada</th><th>Nota</th><th>Cód.</th><th>Produto</th><th class="v">Qtd</th><th>Un.</th><th class="v">Caixas</th></tr></thead><tbody>
        ${jaNota.map(x => `<tr><td>☐</td><td class="v">${x.parada}</td><td>${esc(x.origem)}</td><td>${esc(x.codigo)}</td><td>${esc(x.descricao || "")}</td><td class="v">${qtdN(x.qtd)}</td><td>${esc(x.unidade)}</td><td class="v">${cxTxt(x.descricao, x.unidade, x.qtd)}</td></tr>`).join("")}</tbody></table></div>` : ""}
      <div class="fila" style="margin-top:2em;gap:2em"><div style="flex:1;border-top:1px solid #333">Separado por</div><div style="flex:1;border-top:1px solid #333">Conferido por</div></div>`;
  }
  $("#pv-volta").addEventListener("click", () => { st.vista = null; desenhar(); });
  $("#pv-imp").addEventListener("click", () => window.print());
}

async function telaCargasTeste() {
  if (!telaCargasTeste.st) telaCargasTeste.st = { desde: await inicioPelasNotas(), ate: "", ref: 1790, aguard: true, fat: false, sm: true, mov: {} };
  const st = telaCargasTeste.st || (telaCargasTeste.st = { desde: inicioPadraoPedidos(), ate: "", ref: 1790, aguard: true, fat: false, sm: true, mov: {} });
  if (st.vista) return telaPrevisaoVista(st);
  tela.innerHTML = `<p class="vazio">Carregando pedidos…</p>`;
  const prevs = await dadosPrevisoes();
  const desde = st.desde.replace("T", " "), ate = st.ate ? st.ate.replace("T", " ") : "9999-12-31";
  const [{ data: peds }, { data: regs }, { data: sinc }, manual, velis, varS] = await Promise.all([
    sb.from("pedidos_velis").select("*").gte("enviado_em", desde).lte("enviado_em", ate).order("enviado_em").limit(2000),
    sb.from("regioes_cidades").select("*").order("regiao"), sb.from("sincronizacoes").select("*").eq("nome", "pedidos_velis").maybeSingle(),
    mapaPesoManual(), mapaPesoVelis(), mapaVariavel()]);
  const { data: frota } = await sb.from("veiculos").select("placa,descricao,capacidade_kg,ativo,em_manutencao").eq("ativo", true).eq("em_manutencao", false).not("capacidade_kg", "is", null).order("capacidade_kg");
  const { data: naOficina } = await sb.from("veiculos").select("placa,manutencao_obs").eq("ativo", true).eq("em_manutencao", true);
  const cabeEm = (k, cx = 0) => { const f = (frota || []).filter(v => Number(v.capacidade_kg) >= k && !(limiteCaixasSm(v) < cx && limiteCaixasSm(v) != null)); return f.length ? f.filter(v => Number(v.capacidade_kg) === Number(f[0].capacidade_kg)) : []; };
  const regioes = Object.fromEntries((regs || []).map(r => [r.cidade, r]));
  const lp = (peds || []).filter(p => p.cliente_velis_id); // linha só com a foto, ainda sem a primeira leitura completa, fica de fora
  const { data: nts } = await sb.from("entregas").select("id,velis_pedido_id,valor,emissao,nota_k2,peso_calc_kg,carga_id,status,clientes(cnpj)").eq("empresa_id", 1).gte("emissao", desde.slice(0, 10)).limit(3000);
  const notas = (nts || []).map(n => ({ ...n, cnpj: (n.clientes?.cnpj || "").replace(/\D/g, "") }));
  const casa = casarPedidosNotas(lp, notas);
  const situ = p => casa.has(p.id) ? "faturado" : (p.itens || []).every(i => i.qtd_faturada == null) ? "aguardando" : "sem_nota";
  const NOME_SIT = { faturado: "nota já no app", aguardando: "ainda não faturado", sem_nota: "faturado, nota ainda não importada" };
  const cont = { faturado: 0, aguardando: 0, sem_nota: 0 }; lp.forEach(p => cont[situ(p)]++);
  const cortes = await situacaoPedidos(), ficam = lp.filter(p => { const c = cortes.get(Number(p.id))?.corte; return c && !c.ok_em && c.sai_em > (st.smSai || andaSm(hoje(), 1)); }), ficaSet = new Set(ficam.map(p => p.id));
  const entra = lp.filter(p => { if (ficaSet.has(p.id)) return false; const s = situ(p); return s === "sem_nota" || (s === "aguardando" && st.aguard) || (s === "faturado" && st.fat); });
  const porCli = new Map();
  for (const p of entra) {
    const k = p.cnpj || "v" + p.cliente_velis_id;
    if (!porCli.has(k)) porCli.set(k, { chave: k, nome: p.cliente_nome, cidade: semAcentoUp(p.cidade), uf: p.uf, peds: [], kg: 0, kgVar: 0, sem: 0, semLista: [], valor: 0 });
    const c = porCli.get(k), w = pesoPedidoVelis(p.itens, manual, velis);
    c.peds.push(p); c.kg += w.kg; c.kgVar += w.kgVar; c.sem += w.sem; c.semLista.push(...w.semLista); c.valor += Number(p.valor || 0);
  }
  // Santa Massa: pedidos a faturar lidos do portal, caixas de peso fixo. Só logística: não entra em valor nem em nota.
  const smSai = st.smSai || andaSm(hoje(), 1); // dia em que a carga sai
  const { data: smPeds } = st.sm ? await sb.from("pedidos_sm").select("*").is("saiu_em", null).limit(2000) : { data: [] };
  const { data: smNotas } = st.sm ? await sb.from("notas_sm").select("*").is("saiu_em", null).gte("emissao", addDias(andaSm(smSai, -1), -1)).limit(2000) : { data: [] };
  const { data: smSincs } = await sb.from("sincronizacoes").select("nome,ultima_ok").in("nome", ["pedidos_sm", "notas_sm"]);
  const smSinc = smSincs?.find(x => x.nome === "pedidos_sm"), smNotaEm = smSincs?.find(x => x.nome === "notas_sm")?.ultima_ok;
  const smC = cargaSm(smSai, smPeds || [], smNotas || [], smNotaEm), smLista = smC.notas, smDia = smC.fat;
  const { data: smApp } = smLista.length ? await sb.from("entregas").select("nota_k2").eq("empresa_id", 2).gte("emissao", addDias(smDia, -1)).limit(2000) : { data: [] };
  const noApp = new Set((smApp || []).map(e => String(e.nota_k2 || "").replace(/^0+/, ""))), smFora = smLista.filter(n => noApp.has(n.nota)).length; // XML já importado: segue por Montar carga
  const smAtras = smC.fase === "aberta" && smNotaEm && smSinc?.ultima_ok && new Date(smNotaEm) - new Date(smSinc.ultima_ok) > 30 * 60000, smPassou = smC.fase === "aberta" && smC.fat === hoje() && new Date() >= new Date(hoje() + CORTE_SM);
  for (const p of [...smC.pedidos, ...smLista.filter(n => !noApp.has(n.nota))]) {
    const cid = semAcentoUp(p.cidade), k = "sm|" + semAcentoUp(p.cliente) + "|" + cid;
    if (!porCli.has(k)) porCli.set(k, { chave: k, sm: true, nome: p.cliente, cidade: cid, uf: p.uf, peds: [], kg: 0, kgVar: 0, cx: 0, sem: 0, semLista: [], valor: 0 });
    const c = porCli.get(k); c.peds.push({ id: p.nota ? "NF " + p.nota : p.pedido, nota: !!p.nota, ag: !p.nota && !p.liberado ? p.previsto : null });
    for (const i of p.itens || []) { c.cx += Number(i.cx || 0); const kb = brutoSm(i); if (kb == null) { c.sem++; c.semLista.push({ codigo: i.codigo, descricao: i.nome, unidade: "CX" }); } else c.kg += kb; }
  }
  const kgSM = l => l.filter(x => x.sm).reduce((t, x) => t + x.kg, 0), cxSM = l => l.filter(x => x.sm).reduce((t, x) => t + x.cx, 0);
  const smTxt = !st.sm ? "A Santa Massa <b>não</b> está somada: o peso dela entra a mais no caminhão." : !smSinc?.ultima_ok ? "A Santa Massa ainda <b>não</b> foi lida do portal: o peso dela entra a mais no caminhão." : `Santa Massa da carga que sai em <b>${dataBR(smSai).slice(0, 5)}</b>, pelo peso bruto da caixa: ${({ aberta: `previsão com os pedidos a faturar, os agendados até ${dataBR(smC.fat).slice(0, 5)} e as notas já emitidas. Recebe pedido até as 16h de ${dataBR(smC.fat).slice(0, 5)}.`, fechada: smLista.length ? `já faturada, ${plural(smLista.length, "nota", "notas")} de ${dataBR(smC.fat).slice(0, 5)}.` : `o faturamento de ${dataBR(smC.fat).slice(0, 5)} já passou e não há nota dele no app.`, futura: `só os pedidos agendados para ${dataBR(smC.fat).slice(0, 5)}; os novos ainda vão entrar.` })[smC.fase]}${smFora ? ` ${plural(smFora, "nota já está", "notas já estão")} em Montar carga e não ${smFora === 1 ? "soma" : "somam"} aqui.` : ""}${smC.depois.length ? ` ${plural(smC.depois.length, "pedido ficou", "pedidos ficaram")} para a carga que sai em ${dataBR(smC.depoisSai).slice(0, 5)}.` : ""} ${smLido(smC.fase === "fechada" && smNotaEm || smSinc.ultima_ok)}${smPassou ? ` <b class="erro">Já passou das 16h: cole as notas emitidas para fechar a carga. Até lá, pode haver aqui pedido que entrou depois das 16h.</b>` : smAtras ? ` <b class="erro">As notas foram lidas depois dos pedidos: cole de novo os pedidos a faturar, para não contar em dobro.</b>` : ""}`;
  const clientes = [...porCli.values()];
  let cargas = sugerirCargas(clientes, regioes, Number(st.ref) || 1800);
  // ajustes feitos na tela (mover cliente de carga): só nesta tela, não grava nada
  for (const [k, destino] of Object.entries(st.mov)) {
    const de = cargas.find(c => c.cl.some(x => x.chave === k)), para = cargas.find(c => c.chave === destino);
    if (!de || !para || de === para) continue;
    const x = de.cl.find(x => x.chave === k); de.cl = de.cl.filter(y => y !== x); de.kg -= x.kg; para.cl.push(x); para.kg += x.kg;
  }
  cargas = cargas.filter(c => c.cl.length);
  const ref = Number(st.ref) || 1800, tot = clientes.reduce((t, c) => t + c.kg, 0), totVar = clientes.reduce((t, c) => t + c.kgVar, 0);
  const nomeCarga = c => `${esc(c.regiao)}${c.n > 1 ? ` · caminhão ${c.i + 1} de ${c.n}` : ""}`;
  // Prova de peso: pedido (foto antes de faturar) x nota
  const prova = (peds || []).filter(p => p.itens_originais && casa.has(p.id));
  let provaHtml = "";
  const comFoto = (peds || []).filter(p => p.itens_originais), semPar = comFoto.filter(p => !casa.has(p.id));
  const semParAg = semPar.filter(p => situ(p) === "aguardando").length, semParAp = semPar.length - semParAg;
  const usadas = new Set([...casa.values()].map(n => n.id)), notasSemPar = notas.filter(n => !usadas.has(n.id)).length;
  if (prova.length) {
    const ids = prova.map(p => casa.get(p.id).id);
    const { data: its } = await sb.from("entrega_itens").select("entrega_id,codigo,peso_kg").in("entrega_id", ids);
    const varNota = {}; for (const it of its || []) if (varS.has("1|" + it.codigo)) varNota[it.entrega_id] = (varNota[it.entrega_id] || 0) + Number(it.peso_kg || 0);
    let sp = 0, sn = 0, spv = 0, snv = 0;
    const linhas = prova.map(p => { const n = casa.get(p.id), w = pesoPedidoVelis(p.itens_originais, manual, velis), kn = Number(n.peso_calc_kg || 0), kv = varNota[n.id] || 0;
      sp += w.kg; sn += kn; spv += w.kgVar; snv += kv;
      return `<tr><td>${esc(p.cliente_nome || "")}</td><td>${esc(String(p.id))}</td><td>${esc(n.nota_k2 || "")}</td><td class="v">${num(w.kg, 1)}</td><td class="v">${num(kn, 1)}</td><td class="v">${w.kg ? num((kn - w.kg) / w.kg * 100, 1) + "%" : "—"}</td><td class="v">${num(w.kgVar, 1)} → ${num(kv, 1)}</td></tr>`; }).join("");
    provaHtml = `<div class="sem-impr"><h2>Prova de peso: pedido antes de faturar × nota</h2><p class="sub">Compara a quantidade do pedido guardada antes do faturamento com o peso da nota importada. Só pedidos cuja nota casou por CNPJ e valor.</p>
      <p class="alerta pequeno">Limitação: o par pedido × nota é feito por CNPJ e valor (±1%). Se o valor bate, a quantidade quase sempre bate também, então o peso igual aqui é esperado e <b>ainda não prova</b> o peso. Pedidos que mudaram de quantidade no faturamento mudam de valor e ficam sem par. A prova de verdade é o peso variável (carnes pesadas na separação), que só aparece quando houver item pesável casado.</p>
      <p class="pequeno">Sem par: <b>${semPar.length} de ${comFoto.length} pedidos</b> com foto antes de faturar (${semParAg} ainda não faturados, ${semParAp} faturados sem nota casada) e <b>${notasSemPar} de ${notas.length} notas</b> do período sem pedido casado. A diferença de quantidade desses não entra na conta acima.</p>
      <p><b>${prova.length} pedidos:</b> pedido ${num(sp, 0)} kg × nota ${num(sn, 0)} kg (${sp ? num((sn - sp) / sp * 100, 1) : 0}%). Só peso variável: ${num(spv, 0)} kg × ${num(snv, 0)} kg.</p>
      <details><summary>Ver pedido a pedido</summary><div class="scroll"><table><thead><tr><th>Cliente</th><th>Pedido</th><th>Nota</th><th class="v">Kg pedido</th><th class="v">Kg nota</th><th class="v">Dif.</th><th class="v">Variável (pedido → nota)</th></tr></thead><tbody>${linhas}</tbody></table></div></details></div>`;
  }
  const leitura = sinc?.ultima_ok ? new Date(sinc.ultima_ok).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "não lida";
  const fmtDH = v => v ? new Date(v).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "agora";
  tela.innerHTML = `<div class="fila sem-impr" style="justify-content:flex-end"><button class="bt sec" id="ct-pdf">Gerar PDF</button></div>
    <h1>Cargas pelos pedidos do Velis <span class="selo semplaca">teste</span></h1>
    <p class="so-impr"><b>Pedidos de ${esc(fmtDH(st.desde))} até ${esc(fmtDH(st.ate))}</b> · leitura do Velis em ${esc(leitura)} · referência ${num(ref)} kg por caminhão (um Bongo) · impresso em ${esc(new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }))}</p>
    <p class="alerta sem-impr">Teste: só lê os pedidos do Velis. Não cria carga, não mexe nas notas da fila nem no Velis. ${smTxt}</p>
    <p class="alerta so-impr">Teste da sugestão de cargas pelos pedidos do Velis, antes do faturamento. Só leitura: nada foi criado nem alterado. Pesos estimados pelos pedidos. ${smTxt}</p>
    ${htmlPrevisoes(prevs)}
    <h2>Sugestão de cargas por região</h2>
    <div class="cartao sem-impr"><div class="fila" style="flex-wrap:wrap;align-items:flex-end">
      <div style="flex:1 1 11em"><label for="ct-de">Pedidos desde <span class="pequeno">(padrão: 17h da véspera da última nota importada)</span></label><input id="ct-de" type="datetime-local" value="${esc(st.desde)}"></div>
      <div style="flex:1 1 11em"><label for="ct-ate">até (vazio = agora)</label><input id="ct-ate" type="datetime-local" value="${esc(st.ate)}"></div>
      <div style="flex:0 1 10em"><label for="ct-ref">Referência por caminhão (kg)</label><input id="ct-ref" type="number" min="100" step="50" value="${esc(String(st.ref))}"></div>
      <div style="flex:0 0 auto"><button class="bt sec" id="ct-ok">Recalcular</button></div>
      <div style="flex:0 0 auto"><button class="bt" id="ct-ler">Ler pedidos do Velis agora</button></div></div>
      <p class="pequeno">Referência = um Bongo (1.790 kg pela lista da frota); serve para dividir as regiões. Cada carga mostra também o menor veículo cadastrado que comporta o peso. Paraibuna está com Ubatuba; para mandar com São José, use "Mover para" ou mude em Regiões por cidade. ${sinc ? `Última leitura: ${sinc.ultima_ok ? new Date(sinc.ultima_ok).toLocaleString("pt-BR") : "nunca"} · ${esc(sinc.resultado || "")}` : "Pedidos ainda não lidos."}</p>
      <label class="pequeno" style="display:block;margin-top:.4em"><input type="checkbox" style="width:auto;display:inline;margin-right:.4em" id="ct-ag" ${st.aguard ? "checked" : ""}> incluir pedidos ainda não faturados</label> &nbsp;
      <label class="pequeno" style="display:block;margin-top:.4em"><input type="checkbox" style="width:auto;display:inline;margin-right:.4em" id="ct-fat" ${st.fat ? "checked" : ""}> incluir os que já têm nota no app (para comparar)</label>
      <label class="pequeno" style="display:block;margin-top:.4em"><input type="checkbox" style="width:auto;display:inline;margin-right:.4em" id="ct-sm" ${st.sm ? "checked" : ""}> somar a Santa Massa. Carga que sai em <input type="date" id="ct-smsai" value="${smSai}" style="width:auto;display:inline" aria-label="Dia em que sai a carga"></label></div>
    <p><b>${lp.length} pedidos</b> no período: ${cont.sem_nota} faturados com a nota ainda não importada, ${cont.aguardando} ainda não faturados, ${cont.faturado} com a nota já no app${st.fat ? "" : " (fora da sugestão)"}. Na sugestão: <b>${clientes.length} clientes, ${num(tot, 0)} kg</b>${totVar ? `, dos quais ${num(totVar, 0)} kg de peso variável (±${num(totVar * MARGEM_VAR, 0)} kg)` : ""}${cxSM(clientes) ? `, e ${num(kgSM(clientes), 0)} kg da Santa Massa (${num(cxSM(clientes), 0)} caixas)` : ""}.</p>
    ${ficam.length ? `<p class="alerta pequeno">Fora da sugestão por terem passado do corte das 17h: ${ficam.map(p => `${esc(p.id_erp || "V" + p.id)} ${esc(p.cliente_nome || "")} (sai em ${diaCurto(cortes.get(Number(p.id)).corte.sai_em)})`).join(", ")}. Para saírem antes, autorize em Pode faturar.</p>` : ""}
    ${(naOficina || []).length ? `<p class="alerta pequeno">Fora da sugestão por estar na oficina: ${naOficina.map(v => `<b>${esc(inic(v.placa))}</b> (${esc(v.placa)}${v.manutencao_obs ? " · " + esc(v.manutencao_obs) : ""})`).join(", ")}.</p>` : ""}
    ${cargas.map(c => { const kv = c.cl.reduce((t, x) => t + x.kgVar, 0), sem = c.cl.reduce((t, x) => t + x.sem, 0);
      return `<div class="cartao"><h2 style="margin-top:0">${nomeCarga(c)}${c.semRegiao ? ' <span class="selo semplaca">cidade sem região</span>' : ""}</h2>
      <p><b>${num(c.kg, 0)} kg</b>${kv ? ` · peso variável ${num(kv, 0)} kg (±${num(kv * MARGEM_VAR, 0)} kg)` : ""}${cxSM(c.cl) ? ` · Santa Massa ${num(kgSM(c.cl), 0)} kg (${num(cxSM(c.cl), 0)} cx)` : ""} · ${c.cl.length} cliente(s), ${c.cl.reduce((t, x) => t + x.peds.length, 0)} pedido(s)${sem ? ` · <span class="selo semplaca">${sem} item(ns) sem peso</span>` : ""}</p>
      ${(() => { const cx = cxSM(c.cl), cv = cabeEm(c.kg, cx), lim = cv.length ? limiteCaixasSm(cv[0]) : null, soPeso = cabeEm(c.kg)[0], limP = limiteCaixasSm(soPeso);
        const nomeV = v => { const d = v.descricao || ""; return /conferir/i.test(d) ? (/^van/i.test(d) ? "uma van" : /^bongo/i.test(d) ? "um Bongo" : "um veículo") : inic(v.placa) + " (" + v.placa + ")"; };
        const avisoCx = !cx ? "" : limP != null && cx > limP ? `<p class="alerta">${num(cx, 0)} caixas de pão: pelo peso caberia em ${esc(nomeV(soPeso))}, mas passa das cerca de ${limP} caixas (estimativa).</p>` : lim != null && cx > lim * 0.9 ? `<p class="alerta pequeno">${num(cx, 0)} caixas de pão: perto das cerca de ${lim} que cabem (estimativa).</p>` : "";
        return cv.length ? `<p class="pequeno">Menor veículo cadastrado que comporta: <b>${[...new Set(cv.map(nomeV))].map(esc).join(" ou ")}</b> (${num(Number(cv[0].capacidade_kg))} kg)${c.kg > Number(cv[0].capacidade_kg) * 0.9 ? " — perto do limite" : ""}.</p>${avisoCx}` : `<p class="alerta">Nenhum veículo cadastrado comporta ${num(c.kg, 0)} kg.</p>${avisoCx}`; })()}
      ${barraOcupacao(c.kg, ref)}<p class="pequeno sem-impr">Barra contra a referência de ${num(ref)} kg (um Bongo).${st.sm ? "" : " + Santa Massa, se for no mesmo caminhão."}</p>
      ${c.kg > ref ? `<p class="alerta">Passa de ${num(ref)} kg: mais de um Bongo.</p>` : c.kg > REF_BONGO_ALERTA && ref === REF_BONGO ? `<p class="alerta pequeno">Perto do limite de um Bongo (${num(REF_BONGO_ALERTA)} a ${num(REF_BONGO)} kg).</p>` : ""}
      ${c.aviso ? `<p class="alerta">${esc(c.aviso)}</p>` : ""}
      <div class="scroll"><table><thead><tr><th>Cliente</th><th>Cidade</th><th>Pedidos</th><th>Situação</th><th class="v">Kg</th><th class="sem-impr">Mover para</th></tr></thead><tbody>
      ${c.cl.sort((a, b) => (a.cidade + a.nome).localeCompare(b.cidade + b.nome)).map(x => `<tr><td>${x.sm ? "<b>SM</b> " : ""}${esc(x.nome || "")}${x.sem ? `<div class="pequeno alerta">sem peso: ${x.semLista.map(i => esc(i.codigo + " " + (i.descricao || "") + " (" + (i.unidade || "?") + ")")).join("; ")}</div>` : ""}</td><td>${esc(x.cidade)}</td><td>${x.peds.map(p => esc(String(p.id))).join(", ")}</td><td>${x.sm ? `Santa Massa ${x.peds.every(p => p.nota) ? "com nota" : x.peds.some(p => p.nota) ? "com nota e a faturar" : x.peds.every(p => p.ag) ? "agendada para " + [...new Set(x.peds.map(p => dataBR(p.ag).slice(0, 5)))].join(" e ") : "a faturar"}, ${num(x.cx, x.cx % 1 ? 1 : 0)} cx` : [...new Set(x.peds.map(situ))].map(s => esc(NOME_SIT[s])).join(", ")}</td><td class="v">${num(x.kg, 0)}${x.kgVar ? `<div class="pequeno origem-peso">${num(x.kgVar, 0)} variável</div>` : ""}</td>
        <td class="sem-impr"><select data-mov="${esc(x.chave)}" aria-label="Mover ${esc(x.nome || "")}"><option value="">—</option>${cargas.filter(o => o !== c).map(o => `<option value="${esc(o.chave)}">${nomeCarga(o)}</option>`).join("")}</select></td></tr>`).join("")}
      </tbody></table></div></div>`; }).join("") || `<p class="vazio">Nenhum pedido em aberto nesse período.</p>`}
    ${Object.keys(st.mov).length ? `<p class="sem-impr"><button class="bt sec mini" id="ct-desf">Desfazer os ajustes</button></p>` : ""}
    ${provaHtml}
    <details class="sem-impr"><summary>Regiões por cidade (${(regs || []).length})</summary>
      <p class="sub">Define em que carga cada cidade cai. Máx. caminhões vazio = quantos a referência pedir.</p>
      <div class="fila" style="flex-wrap:wrap;align-items:flex-end"><div style="flex:1 1 12em"><label for="rg-cid">Cidade</label><input id="rg-cid" placeholder="ex.: TAUBATE"></div><div style="flex:1 1 12em"><label for="rg-reg">Região</label><input id="rg-reg" list="rg-lista"><datalist id="rg-lista">${[...new Set((regs || []).map(r => r.regiao))].map(r => `<option value="${esc(r)}">`).join("")}</datalist></div><div style="flex:0 0 8em"><label for="rg-max">Máx. caminhões</label><input id="rg-max" type="number" min="1" step="1"></div><div><button class="bt mini" id="rg-ok">Salvar</button></div></div>
      <div class="scroll"><table><thead><tr><th>Cidade</th><th>Região</th><th class="v">Máx.</th></tr></thead><tbody>${(regs || []).map(r => `<tr><td>${esc(r.cidade)}</td><td>${esc(r.regiao)}</td><td class="v">${r.max_caminhoes ?? ""}</td></tr>`).join("")}</tbody></table></div></details>`;
  const ler = () => { st.desde = $("#ct-de").value || st.desde; st.ate = $("#ct-ate").value; st.ref = Number($("#ct-ref").value) || 1800; st.aguard = $("#ct-ag").checked; st.fat = $("#ct-fat").checked; st.sm = $("#ct-sm").checked; st.smSai = $("#ct-smsai").value; };
  $("#ct-ok").addEventListener("click", () => { ler(); desenhar(); });
  $("#ct-pdf").addEventListener("click", () => { window.print(); });
  ligarPrevisoes(prevs, st);
  $("#ct-ag").addEventListener("change", () => { ler(); desenhar(); });
  $("#ct-fat").addEventListener("change", () => { ler(); desenhar(); });
  $("#ct-sm").addEventListener("change", () => { ler(); desenhar(); });
  $("#ct-smsai").addEventListener("change", () => { ler(); desenhar(); });
  $("#ct-ler").addEventListener("click", async ev => { ler(); ev.target.disabled = true; ev.target.textContent = "Lendo o Velis…";
    try { const ant = prevs.map(p => p.maisAntigo).filter(Boolean).sort()[0], desde = [st.desde.replace("T", " "), ant ? ant.slice(0, 16).replace("T", " ") : null].filter(Boolean).sort()[0]; // relê também os pedidos das previsões
      const { data, error } = await sb.functions.invoke("pedidos-velis", { body: { desde } });
      if (error) { let m = error.message; try { m = (await error.context.json()).erro || m; } catch {} toast("Não leu: " + m); } else toast("Pedidos lidos: " + (data?.resumo || "ok")); }
    catch (e) { toast("Não leu: " + e.message); }
    desenhar(); });
  tela.querySelectorAll("[data-mov]").forEach(s => s.addEventListener("change", () => { if (s.value) { st.mov[s.dataset.mov] = s.value; desenhar(); } }));
  $("#ct-desf")?.addEventListener("click", () => { st.mov = {}; desenhar(); });
  $("#rg-ok").addEventListener("click", async () => { const cidade = semAcentoUp($("#rg-cid").value), regiao = $("#rg-reg").value.trim(), mx = $("#rg-max").value;
    if (!cidade || !regiao) { toast("Informe a cidade e a região."); return; }
    const { error } = await sb.from("regioes_cidades").upsert({ cidade, regiao, max_caminhoes: mx ? Number(mx) : null, atualizado_em: new Date().toISOString() });
    toast(error ? "Erro: " + error.message : "Região salva."); if (!error) desenhar(); });
}

// ---------- Pessoas (gestores) ----------
async function telaPessoas() {
  const [{ data: ps }, { data: pe }] = await Promise.all([sb.from("pessoas").select("*").order("papel").order("nome"), sb.from("pessoa_empresas").select("*")]);
  const empDe = id => (pe || []).filter(x => x.pessoa_id === id).map(x => empresas.find(e => e.id === x.empresa_id)?.nome).join(", ");
  tela.innerHTML = `<h1>Pessoas</h1><p class="sub">Quem usa o app. A pessoa entra com o usuário e a senha criados aqui, ou com o e-mail cadastrado ("Primeiro acesso" na tela de entrada).</p>
    <button class="bt" id="pp-novo">Cadastrar pessoa</button>
    <div class="scroll"><table><thead><tr><th>Nome</th><th>Papel</th><th class="esconde-cel">E-mail</th><th>Empresas</th><th>Avisos</th><th></th></tr></thead><tbody>
    ${(ps || []).map((p, i) => `<tr><td>${esc(p.nome)}${p.nome_k2 ? `<div class="pequeno">na nota: ${esc(p.nome_k2)}</div>` : ""}${p.placa ? `<div class="pequeno">placa ${esc(p.placa)}</div>` : ""}${p.ativo ? "" : ` <span class="pequeno">(inativo)</span>`}</td><td>${NOME_PAPEL[p.papel]}</td><td class="esconde-cel">${esc(p.usuario ? "" : (p.email || ""))}${p.usuario ? `<div class="pequeno">usuário: ${esc(p.usuario)}</div>` : ""}${p.auth_user_id ? "" : `<div class="pequeno">sem acesso ainda</div>`}</td><td>${esc(empDe(p.id))}</td><td>${p.recebe_avisos ? "Sim" : "Não"}</td><td><button class="link" data-ed="${i}">editar</button></td></tr>`).join("")}
    </tbody></table></div>`;
  $("#pp-novo").addEventListener("click", () => formPessoa(null, []));
  tela.querySelectorAll("[data-ed]").forEach(b => b.addEventListener("click", () => { const p = ps[Number(b.dataset.ed)]; formPessoa(p, (pe || []).filter(x => x.pessoa_id === p.id).map(x => x.empresa_id)); }));
}
function formPessoa(p, emps) {
  p = p || { papel: "vendedor", ativo: true, recebe_avisos: true, aviso_app: true };
  abrirModal(`<h2>${p.id ? "Editar" : "Cadastrar"} pessoa</h2><form id="f-p">
    <label for="fp-nome">Nome</label><input id="fp-nome" required value="${esc(p.nome || "")}">
    <label for="fp-email">E-mail de acesso <span class="pequeno">(opcional: quem não tem e-mail entra com usuário e senha, criados abaixo)</span></label><input id="fp-email" type="email" value="${esc(p.usuario ? "" : (p.email || ""))}">
    ${p.id ? `<div class="cartao"><b>Acesso sem e-mail</b><p class="pequeno">${p.usuario ? `Usuário atual: <b>${esc(p.usuario)}</b>. Para trocar a senha, escreva a nova e toque em Salvar acesso.` : "Para quem não tem e-mail ou para teste. A pessoa entra com o usuário no lugar do e-mail."}</p>
      <div class="fila"><input id="fp-usu" placeholder="usuário, ex.: roni" value="${esc(p.usuario || "")}" autocapitalize="none"><input id="fp-pin" type="text" placeholder="senha (6 ou mais)" autocomplete="off"></div>
      <p><button class="bt sec" type="button" id="fp-acesso">Salvar acesso</button></p><p class="erro" id="fp-amsg" role="status"></p></div>` : `<p class="pequeno">Para criar usuário e senha sem e-mail, salve a pessoa e depois abra "editar".</p>`}
    <label for="fp-papel">Papel</label><select id="fp-papel">${Object.entries(NOME_PAPEL).map(([k, v]) => `<option value="${k}" ${p.papel === k ? "selected" : ""}>${v}</option>`).join("")}</select>
    <label for="fp-k2">Nome do vendedor como aparece na nota (REPRESENTANTE)</label><input id="fp-k2" value="${esc(p.nome_k2 || "")}" placeholder="ex.: RODOLPHO">
    <label for="fp-placa">Placa do caminhão (motorista)</label><input id="fp-placa" value="${esc(p.placa || "")}" placeholder="ex.: FQR6855">
    <label for="fp-tel">Telefone</label><input id="fp-tel" type="tel" value="${esc(p.telefone || "")}">
    <label>Empresas</label>${empresas.map(e => `<label class="chk"><input type="checkbox" data-emp="${e.id}" ${emps.includes(e.id) ? "checked" : ""}> ${esc(e.nome)}</label>`).join("")}
    <label class="chk"><input type="checkbox" id="fp-av" ${p.recebe_avisos ? "checked" : ""}> Recebe aviso de não entrega</label>
    <label class="chk"><input type="checkbox" id="fp-at" ${p.ativo ? "checked" : ""}> Ativo</label>
    <p class="erro" id="fp-msg"></p>
    <div class="fila"><button class="bt sec" type="button" id="fp-c">Cancelar</button><button class="bt">Salvar</button></div></form>`);
  $("#fp-c").addEventListener("click", fecharModal);
  $("#fp-acesso")?.addEventListener("click", async () => {
    const am = $("#fp-amsg"), usu = $("#fp-usu").value.trim().toLowerCase(), senha = $("#fp-pin").value;
    if (!/^[a-z0-9._-]{3,30}$/.test(usu)) { am.textContent = "Usuário: de 3 a 30 letras sem acento, números, ponto ou traço, sem espaço."; return; }
    if (senha.length < 6) { am.textContent = "A senha precisa ter pelo menos 6 caracteres."; return; }
    am.textContent = "Salvando acesso…";
    const { data, error } = await sb.functions.invoke("criar-acesso", { body: { pessoa_id: p.id, usuario: usu, senha } });
    let msg = data?.erro; if (error && !msg) { try { msg = (await error.context.json()).erro; } catch { msg = error.message; } }
    am.textContent = msg ? "Não deu certo: " + msg : `Pronto: entra com o usuário ${data.usuario} e a senha que você escreveu.`;
    am.style.color = msg ? "" : "var(--ok)";
    if (!msg) { p.usuario = data.usuario; toast("Acesso criado para " + data.usuario + "."); }
  });
  $("#f-p").addEventListener("submit", async e => {
    e.preventDefault();
    const emailDig = $("#fp-email").value.trim().toLowerCase();
    const dados = { nome: $("#fp-nome").value.trim(), email: p.usuario && !emailDig ? p.email : (emailDig || null), papel: $("#fp-papel").value, nome_k2: $("#fp-k2").value.trim().toUpperCase() || null, telefone: $("#fp-tel").value.trim() || null, placa: $("#fp-placa").value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "") || null, recebe_avisos: $("#fp-av").checked, ativo: $("#fp-at").checked };
    const { data: mesmo } = dados.email ? await sb.from("pessoas").select("id,nome").ilike("email", dados.email) : { data: [] };
    const outro = (mesmo || []).find(x => x.id !== p.id);
    if (outro) { $("#fp-msg").textContent = `Esse e-mail já é de ${outro.nome}. Cada pessoa precisa de um e-mail próprio para entrar no app.`; return; }
    const r = p.id ? await sb.from("pessoas").update(dados).eq("id", p.id).select("id").single() : await sb.from("pessoas").insert(dados).select("id").single();
    if (r.error) { $("#fp-msg").textContent = r.error.message; return; }
    const id = r.data.id, marc = [...document.querySelectorAll("[data-emp]")].filter(x => x.checked).map(x => Number(x.dataset.emp));
    await sb.from("pessoa_empresas").delete().eq("pessoa_id", id);
    if (marc.length) { const r2 = await sb.from("pessoa_empresas").insert(marc.map(m => ({ pessoa_id: id, empresa_id: m }))); if (r2.error) { $("#fp-msg").textContent = r2.error.message; return; } }
    fecharModal(); toast("Salvo."); desenhar();
  });
}

// ---------- Pesagem, TV do pátio e fila do faturamento ----------
// Só lê o Velis (pela função do servidor) e grava pesos no banco do app. Nada muda no Velis nem no K2.
const PZ = { sm: [], smEm: null, ped: [], rotas: [], lidoEm: null, aberto: null, busca: "", rota: "", pag: 0, erro: null, rasc: {}, pediu: 0, fDia: "", fRota: "", fBusca: "" };
const PZ_NOME = { aguardando: "Aguardando", pesando: "Pesando", pesado: "Pesado", conferir: "Conferir", mudou: "Pedido mudou" };
const PZ_ORDEM = { mudou: 0, pesando: 1, aguardando: 2, conferir: 3, pesado: 4 };
const PZ_ABAS = ["pesagem", "tv", "faturar"];
const kgP = v => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 3 });
const lerPeso = s => { s = String(s).trim(); return !s ? NaN : s.includes(",") ? Number(s.replace(/\./g, "").replace(",", ".")) : Number(s); };
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const semApi = async e => { let m = e?.message || String(e); try { m = (await e.context.json()).erro || m; } catch {} return m; };
const PZ_RASC = () => "pesagem_rasc_v1:" + eu.id;
function salvarRasc() { try { localStorage.setItem(PZ_RASC(), JSON.stringify(PZ.rasc)); } catch {} }
async function pedirLeituraVelis() { // o servidor decide se já passou tempo bastante desde a última leitura
  if (Date.now() - PZ.pediu < 60000 || !navigator.onLine) return;
  PZ.pediu = Date.now();
  try { const { data, error } = await sb.functions.invoke("pedidos-velis", { body: { auto: true } });
    if (error) console.warn(await semApi(error)); else if (!data?.recente) await atualizarPz(); } catch (e) { console.warn(e); }
}
async function buscarPz() {
  const alvo = aba, r = await comPrazo(sb.rpc(alvo === "faturar" ? "faturar_lista" : "pesagem_lista"), 15000);
  if (r.error) throw r.error;
  if (!PZ.rotas.length) { const { data } = await sb.from("rotas").select("*").eq("ativo", true).order("nome"); PZ.rotas = data || []; }
  if (alvo !== aba) return false; // trocou de aba enquanto carregava
  PZ.lidoEm = r.data.lido_em; PZ.erro = null; if (alvo !== "faturar") { PZ.sm = r.data.sm || []; PZ.smEm = r.data.sm_lido_em; }
  PZ.ped = r.data.pedidos.map(p => ({ ...p, numero: p.numero || "V" + p.id, semK2: !p.numero, k2: r.data.k2?.[p.id] || null, corte: corteVivo(r.data.corte?.[p.id]), itens: p.itens || [], rota: PZ.rotas.find(o => naRota(o, p, PZ.rotas))?.nome || p.cidade || "Sem rota" }));
  return true;
}
async function atualizarPz() { // atualização de fundo: não mexe na tela de quem está digitando
  if (!PZ_ABAS.includes(aba)) return;
  try { if (!await buscarPz()) return; } catch (e) { console.warn(e); PZ.erro = e; if (aba === "tv") pintarTv(); else if ($("#pz-lido")) $("#pz-lido").innerHTML = pzLido(); return; }
  if (!$("#modal").hidden) return;
  if (aba === "tv") pintarTv(); else if (aba === "faturar") pintarFaturar(); else if (!PZ.aberto) { if ($("#pz-l")) { $("#pz-l").innerHTML = listaPz(); $("#pz-lido").innerHTML = pzLido(); } }
}
setInterval(() => { if (eu && PZ_ABAS.includes(aba) && !document.hidden) { atualizarPz(); pedirLeituraVelis(); } }, 20000);
setInterval(() => { if (eu && aba === "tv" && $("#tv")) { PZ.pag++; pintarTv(); } }, 12000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && eu && PZ_ABAS.includes(aba)) { atualizarPz(); if (aba === "tv") manterTelaLigada(); } });
function pzLido() {
  if (PZ.erro) return `<b class="erro">Sem conexão. Mostrando a última lista.</b>`;
  if (!PZ.lidoEm) return "Pedidos do Velis ainda não lidos hoje. A lista enche em até um minuto.";
  const min = (Date.now() - new Date(PZ.lidoEm)) / 60000, txt = `Velis lido às ${new Date(PZ.lidoEm).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
  return min > 20 ? `<b class="erro">${txt}. Pedidos novos podem não estar aqui.</b>` : txt;
}
const seloPz = p => `<span class="st ${p.situacao}">${PZ_NOME[p.situacao] || p.situacao}</span>`;
const ordenarPz = (a, b) => PZ_ORDEM[a.situacao] - PZ_ORDEM[b.situacao] || a.rota.localeCompare(b.rota) || a.id - b.id;
const erroPz = e => toast((e?.code === "P0001" || e?.code === "42501") ? e.message : "Não gravou. Confira a internet e tente de novo.", 6000);

// Pesagem (operador)
async function telaPesagem() {
  try { PZ.rasc = JSON.parse(localStorage.getItem(PZ_RASC()) || "{}"); } catch { PZ.rasc = {}; }
  PZ.aberto = null; await buscarPz(); pintarPesagem(); pedirLeituraVelis();
}
function listaPz() {
  const b = semAcentoUp(PZ.busca), f = PZ.ped.filter(p => (!PZ.rota || p.rota === PZ.rota) && semAcentoUp(p.numero + " " + p.cliente + " " + p.cidade + " " + p.itens.map(i => i.codigo + " " + i.descricao).join(" ")).includes(b)).sort(ordenarPz);
  return [["mudou", "Pedido mudou depois de pesado"], ["pesando", "Pesando agora"], ["aguardando", "Para pesar"], ["conferir", "Conferir a observação antes"], ["pesado", "Pesados"]].map(([s, t]) => { const l = f.filter(p => p.situacao === s);
    return l.length ? `<h2>${t} (${l.length})</h2>` + l.map(p => `<button class="ped" data-ab="${p.id}"><span class="n">${esc(p.numero)}</span><span>${esc(p.cliente)}</span>${seloPz(p)}<small>${esc(p.rota)} · ${plural(p.pesaveis, "item", "itens")} · ${kgP(p.itens.reduce((t, i) => t + Number(i.qtd), 0))} kg no pedido${p.obs ? " · com observação" : ""}</small></button>`).join("") : ""; }).join("") || `<p class="vazio">Nenhum pedido${PZ.busca || PZ.rota ? " com esse filtro" : " com item pesável em aberto"}.</p>`;
}
const pedPz = () => PZ.ped.find(p => p.id === PZ.aberto);
const chavePz = (p, i) => `${p.id}|${i.chave}|${i.qtd}`;
function pintarPesagem() {
  const p = pedPz();
  if (PZ.aberto && !p) { PZ.aberto = null; toast("Este pedido saiu da lista: foi faturado ou cancelado.", 6000); }
  if (!p) {
    tela.innerHTML = `<div class="pz"><h1>Pedidos com itens pesáveis</h1><p class="sub" id="pz-lido">${pzLido()}</p><div class="busca"><input id="pz-q" type="search" placeholder="Pedido, cliente ou produto" aria-label="Buscar" value="${esc(PZ.busca)}"><select id="pz-ro" aria-label="Rota"><option value="">Todas as rotas</option>${[...new Set(PZ.ped.map(x => x.rota))].sort().map(r => `<option ${r === PZ.rota ? "selected" : ""}>${esc(r)}</option>`).join("")}</select></div><div id="pz-l">${listaPz()}</div></div>`;
    $("#pz-q").addEventListener("input", e => { PZ.busca = e.target.value; $("#pz-l").innerHTML = listaPz(); });
    $("#pz-ro").addEventListener("change", e => { PZ.rota = e.target.value; $("#pz-l").innerHTML = listaPz(); });
    $("#pz-l").addEventListener("click", e => { const b = e.target.closest("[data-ab]"); if (b) { PZ.aberto = Number(b.dataset.ab); pintarPesagem(); scrollTo(0, 0); } });
    return;
  }
  const s = p.situacao, trava = ["conferir", "pesado", "mudou"].includes(s);
  tela.innerHTML = `<div class="pz"><h1>Pedido ${esc(p.numero)}</h1><p>${esc(p.cliente)}, ${esc(p.cidade)} ${seloPz(p)}</p>
    ${s === "mudou" ? `<div class="obs"><b>O pedido mudou no Velis depois da pesagem.</b> Toque em "Pesar de novo" e confira os itens sem confirmação.</div>` : ""}
    ${p.obs ? `<div class="obs"><b>Observação do pedido:</b> ${esc(p.obs)}</div>` : ""}
    ${p.itens.map((i, x) => { const r = i.ok ? null : PZ.rasc[chavePz(p, i)]; const peso = r?.p ?? kgP(i.peso ?? i.qtd).replace(/\./g, ""), comp = r?.c ?? (i.peso != null ? i.complemento : i.obs) ?? "";
      return `<section class="item ${i.ok ? "ok" : ""}" data-x="${x}"><h3><span>${esc(i.codigo)}</span>${esc(i.descricao)}</h3>${i.mudou ? `<p class="alerta"><b>A quantidade deste item mudou no Velis. Pese de novo.</b></p>` : ""}${i.obs ? `<p>Observação do item: ${esc(i.obs)}</p>` : ""}${i.obs_produto ? `<p>Observação do produto: ${esc(i.obs_produto)}</p>` : ""}
      <div class="cam"><label>Complemento<input data-c maxlength="80" value="${esc(comp)}" placeholder="Ex.: 2 CX" ${trava || i.ok ? "disabled" : ""}></label><label>Peso (kg)<input class="peso" data-p inputmode="decimal" enterkeyhint="done" autocomplete="off" value="${esc(peso)}" ${trava || i.ok ? "disabled" : ""}></label></div><p class="dif"></p>${trava ? "" : `<button class="bt sec" data-ok="${i.ok ? 0 : 1}">${i.ok ? "Peso confirmado. Corrigir" : "Confirmar peso"}</button>`}</section>`; }).join("")}
    ${p.outros ? `<p class="sub">Mais ${plural(p.outros, "item", "itens")} sem pesagem neste pedido.</p>` : ""}
    <div class="pe"><button class="bt sec" data-volta>Voltar</button>${s === "conferir" ? `<button class="bt" data-lib>Já conferi, pode pesar</button>` : s === "pesado" ? `<button class="bt" data-reabre>Reabrir para corrigir</button>` : s === "mudou" ? `<button class="bt" data-reabre>Pesar de novo</button>` : `<button class="bt" data-fim ${p.itens.every(i => i.ok) ? "" : "disabled"}>Concluir pesagem</button>`}</div></div>`;
  const cx = tela.firstElementChild;
  p.itens.forEach((_, x) => difPz(p, x));
  cx.addEventListener("input", e => { const sec = e.target.closest(".item"); if (!sec) return; const i = p.itens[+sec.dataset.x];
    PZ.rasc[chavePz(p, i)] = { c: sec.querySelector("[data-c]").value, p: sec.querySelector("[data-p]").value }; salvarRasc(); difPz(p, +sec.dataset.x); });
  cx.addEventListener("keydown", e => { if (e.key !== "Enter" || !e.target.matches(".item input")) return; e.preventDefault(); // Enter confirma e vai para o próximo item
    PZ.enter = true; e.target.closest(".item").querySelector("[data-ok]")?.click(); });
  cx.addEventListener("click", async e => { const b = e.target.closest("button"); if (!b) return; const d = b.dataset, porEnter = PZ.enter; PZ.enter = false;
    if ("volta" in d) { PZ.aberto = null; pintarPesagem(); scrollTo(0, 0); atualizarPz(); return; }
    let r, x = null; const fim = "fim" in d;
    if ("ok" in d) { x = +b.closest(".item").dataset.x; const i = p.itens[x], sec = b.closest(".item"); if (!difPz(p, x)) { sec.querySelector("[data-p]").focus(); return; }
      b.disabled = true; r = await chamarPz("pesagem_salvar_item", { p_pedido: p.id, p_chave: i.chave, p_qtd: i.qtd, p_peso: lerPeso(sec.querySelector("[data-p]").value), p_complemento: sec.querySelector("[data-c]").value, p_confirmado: d.ok === "1" });
      if (!r) { delete PZ.rasc[chavePz(p, i)]; salvarRasc(); } }
    else if (fim || "lib" in d || "reabre" in d) { b.disabled = true; r = await chamarPz(fim ? "pesagem_concluir" : "lib" in d ? "pesagem_liberar" : "pesagem_reabrir", { p_pedido: p.id }); }
    else return;
    if (r) erroPz(r);
    try { await buscarPz(); } catch (e2) { console.warn(e2); b.disabled = false; return; }
    if (aba !== "pesagem") return;
    if (r && x != null && pedPz()?.itens[x]?.chave === p.itens[x].chave && pedPz()?.itens[x]?.qtd === p.itens[x].qtd) { b.disabled = false; return; } // erro: mantém o que foi digitado
    if (fim && !r) { PZ.aberto = null; toast(p.pix === "falta" ? "Pesagem concluída. O faturamento espera o Pix." : "Pesagem concluída."); scrollTo(0, 0); }
    pintarPesagem();
    if (d.ok === "0" && !r) $(`.item[data-x="${x}"] [data-p]`)?.select();
    else if (porEnter && !r) ($(".item:not(.ok) [data-p]") || $("[data-fim]"))?.focus(); });
}
async function chamarPz(fn, args) { try { const { error } = await comPrazo(sb.rpc(fn, args), 15000); return error || null; } catch (e) { return e; } }
function difPz(p, x) {
  const s = $(`.item[data-x="${x}"]`), ped = Number(p.itens[x].qtd), v = lerPeso(s.querySelector("[data-p]").value), d = (v / ped - 1) * 100, q = s.querySelector(".dif"), ok = v > 0 && v <= 5000; // sem limite de diferença: o peso varia muito (Marcelo, 29/12)
  q.className = "dif" + (ok ? "" : " al");
  q.textContent = !ok ? "Digite o peso da balança." : Math.abs(d) < .05 ? `Pedido: ${kgP(ped)} kg` : `Pedido: ${kgP(ped)} kg. Diferença de ${d > 0 ? "+" : ""}${kgP(Math.round((v - ped) * 1000) / 1000)} kg (${d > 0 ? "+" : ""}${num(d, 1)}%)`;
  return ok;
}

// TV do pátio (só leitura, sem preço e sem observação)
let travaTela = null;
async function manterTelaLigada() { try { if (!travaTela || travaTela.released) travaTela = await navigator.wakeLock?.request("screen"); } catch {} }
async function telaTv() { await buscarPz(); pintarTv(); pedirLeituraVelis(); manterTelaLigada(); }
function pintarTv() {
  let t = $("#tv"); if (!t) { tela.innerHTML = `<section id="tv"></section>`; t = $("#tv"); t.addEventListener("click", e => { const d = e.target.dataset; if ("prox" in d) { PZ.pag++; pintarTv(); } else if ("cheia" in d) (document.fullscreenElement ? document.exitFullscreen() : t.requestFullscreen?.())?.catch?.(() => {}); }); }
  const f = PZ.ped.filter(p => p.situacao !== "pesado").sort(ordenarPz), N = innerWidth < 700 ? 5 : 7, pp = Math.max(1, Math.ceil(f.length / N)), sm = rotasSm(), NS = 5, tp = pp + Math.ceil(sm.length / NS); PZ.pag %= tp;
  if (PZ.pag >= pp) return pintarTvSm(t, sm, sm.slice((PZ.pag - pp) * NS, (PZ.pag - pp) * NS + NS), tp);
  const c = s => PZ.ped.filter(p => s.includes(p.situacao)).length, falta = f.filter(p => p.situacao !== "conferir").reduce((a, p) => a + p.itens.filter(i => !i.ok).reduce((b, i) => b + Number(i.qtd), 0), 0);
  t.innerHTML = `<div class="tvcab"><h1>Pedidos para pesar</h1><div><b>${c(["aguardando", "mudou"])}</b>aguardando</div><div><b>${c(["pesando"])}</b>pesando</div><div><b>${c(["conferir"])}</b>conferir</div><div><b>${c(["pesado"])}</b>pesados</div><div><b>${kgP(Math.round(falta))}</b>kg a pesar</div></div>
  ${f.slice(PZ.pag * N, PZ.pag * N + N).map(p => `<div class="lin ${p.situacao}"><span class="n">${esc(p.numero)}</span><span class="cl">${esc(p.cliente)}<small>${esc(p.rota)}</small></span><span class="its">${p.itens.slice(0, 4).map(i => `<span class="it"><b>${kgP(i.qtd)} kg</b><span>${i.ok ? "✓ " : ""}${esc(i.descricao)}${i.obs ? `, ${esc(i.obs)}` : ""}</span></span>`).join("")}${p.itens.length > 4 ? `<span class="it"><b></b><span>e mais ${p.itens.length - 4}</span></span>` : ""}</span><span class="s">${PZ_NOME[p.situacao]}</span></div>`).join("") || `<p class="nada">${PZ.ped.length ? "Tudo pesado." : "Nenhum pedido para pesar."}</p>`}
  ${rodapeTv(pzLido(), tp)}`;
}
const rodapeTv = (lido, tp) => `<footer><span>${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · ${lido}</span><span>Página ${PZ.pag + 1} de ${tp}</span><span><button data-prox>Próxima</button> <button data-cheia>Tela cheia</button></span></footer>`;
// Santa Massa: caixas de peso fixo, sem balança. Soma por rota e produto os pedidos a faturar lidos do portal.
function rotasSm() {
  const m = new Map();
  for (const p of PZ.sm) { const rota = PZ.rotas.find(o => naRota(o, p, PZ.rotas))?.nome || p.cidade || "Sem cidade";
    if (!m.has(rota)) m.set(rota, { rota, cli: new Set(), cx: 0, cxNota: 0, prod: new Map() });
    const x = m.get(rota); x.cli.add(p.cliente + "|" + p.cidade);
    for (const i of p.itens || []) { x.cx += Number(i.cx || 0); if (p.nota) x.cxNota += Number(i.cx || 0); x.prod.set(i.nome, (x.prod.get(i.nome) || 0) + Number(i.cx || 0)); } }
  return [...m.values()].sort((a, b) => a.rota.localeCompare(b.rota));
}
// Peso bruto da caixa (o que pesa no caminhão), conferido nos XMLs de 23 e 28/12/2026. O portal só dá a quantidade; o "kg" guardado é o líquido.
const BRUTO_SM = { T4: 5, P4: 5, T2: 2.866, PP: 2.866, B3: 3.5, DB: 3.94, PU: 0.85, PT: 0.85, PD: 0.85, PL: 0.85, FT: 4.34, FP: 4.34 };
function brutoSm(i) { return BRUTO_SM[i.codigo] ? Number(i.cx || 0) * BRUTO_SM[i.codigo] : i.kg == null ? null : Number(i.kg); }
// Caixas de pão por veículo, junto com a carga da Avícola. Van 100 e Bongo 220: Marcelo, 29/12/2026, "em torno de".
// Caminhões maiores (Marcelo, 02/01/2027: "proporcionalmente com as capacidades"): a mesma proporção do Bongo, 220 caixas para 1.790 kg, até a dezena de baixo.
function limiteCaixasSm(v) { const d = v?.descricao || "", cap = Number(v?.capacidade_kg); return /^van/i.test(d) ? 100 : /^bongo/i.test(d) ? 220 : cap ? Math.floor(cap * 220 / 1790 / 10) * 10 : null; }
function smLido(em) {
  if (!em) return "Nenhuma nota da Santa Massa ainda";
  const d = new Date(em), txt = `Santa Massa atualizada em ${horaBR(em)}`;
  return d.toDateString() === new Date().toDateString() ? txt : `<b class="erro">${txt}. Notas novas podem não estar aqui.</b>`;
}
function pintarTvSm(t, todas, vis, tp) {
  const cx = todas.reduce((a, x) => a + x.cx, 0), cxN = todas.reduce((a, x) => a + x.cxNota, 0), dias = [...new Set(PZ.sm.filter(p => p.nota && p.emissao).map(p => p.emissao))], em = dias.length;
  t.innerHTML = `<div class="tvcab"><h1>Santa Massa: caixas para separar</h1><div><b>${kgP(cx)}</b>caixas</div>${em ? `<div><b>${kgP(cxN)}</b>com nota${em === 1 ? " de " + dataBR(dias[0]).slice(0, 5) : ""}</div>` : ""}${cx > cxN ? `<div><b>${kgP(cx - cxN)}</b>a faturar</div>` : ""}<div><b>${todas.length}</b>${todas.length === 1 ? "rota" : "rotas"}</div></div>
  ${vis.map(x => `<div class="lin sm"><span class="n">${kgP(x.cx)} cx</span><span class="cl">${esc(x.rota)}<small>${plural(x.cli.size, "cliente", "clientes")}${x.cxNota && x.cx > x.cxNota ? ` · ${kgP(x.cx - x.cxNota)} cx a faturar` : ""}</small></span><span class="its">${[...x.prod].sort((a, b) => b[1] - a[1]).map(([n, q]) => `<span class="it"><b>${kgP(q)} cx</b><span>${esc(n)}</span></span>`).join("")}</span></div>`).join("")}
  ${rodapeTv(smLido(PZ.smEm), tp)}`;
}

// Pode faturar (gestão e faturamento)
async function telaFaturar() { await atualizarFila(); await buscarPz(); await pintarFaturar(); pedirLeituraVelis(); }
async function pintarFaturar() {
  const { data: fat } = await sb.from("entregas").select("id,pedido_k2,velis_pedido_id,nota_k2,faturado_em,clientes(nome)").not("velis_pedido_id", "is", null).gte("faturado_em", new Date(Date.now() - 864e5).toISOString()).order("faturado_em", { ascending: false }).limit(50);
  const { data: fc, error: ec } = await sb.rpc("fila_cargas_dos_pedidos"); if (ec) console.warn(ec);
  if (aba !== "faturar") return;
  const cargaDe = p => fc?.cargas?.[p.id] || null;
  // Filtros (Marcelo, 01/01/2027): data de entrada, rota e cliente ou número, para não mexer no pedido errado
  const diaDe = p => (p.enviado_em || "").slice(0, 10), hojeF = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }), semAc = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const passa = p => (!PZ.fDia || diaDe(p) === PZ.fDia) && (!PZ.fRota || p.rota === PZ.fRota) && (!PZ.fBusca.trim() || semAc(p.numero + " " + p.cliente).includes(semAc(PZ.fBusca.trim())));
  const filtrado = !!(PZ.fDia || PZ.fRota || PZ.fBusca.trim()), vistos = PZ.ped.filter(passa), nomeDia = d => d === hojeF ? "Hoje" : dataBR(d).slice(0, 5);
  const dias = [...new Set([hojeF, ...PZ.ped.map(diaDe), PZ.fDia])].filter(Boolean).sort().reverse(), rotasF = [...new Set([...PZ.ped.map(p => p.rota), PZ.fRota])].filter(Boolean).sort((a, b) => a.localeCompare(b));
  const de = s => vistos.filter(p => s(p)).sort((a, b) => a.rota.localeCompare(b.rota) || a.id - b.id);
  const pronto = p => ["pesado", "livre"].includes(p.situacao), pix = de(p => p.pix === "falta" && pronto(p)); // o Pix só é pago depois de pesar (Marcelo, 31/12)
  const seg = de(p => p.pesaveis === 0 && p.situacao === "conferir"), falta = de(p => p.pesaveis > 0 && p.situacao !== "pesado");
  // Dois passos (Marcelo, 01/01/2027): liberar no K2 não espera a carga; placa e motorista entram só no romaneio do K2
  const pagoOk = p => pronto(p) && p.pix !== "falta", ok = p => pagoOk(p) && (!p.corte?.segurado || p.k2 === "liberado"), ordemLib = p => p.k2 === "mudou" ? 0 : p.situacao === "livre" ? 1 : 2;
  const liberar = de(p => ok(p) && p.k2 !== "liberado").sort((a, b) => ordemLib(a) - ordemLib(b)), liberados = de(p => ok(p) && p.k2 === "liberado"), corte = de(p => pagoOk(p) && !ok(p));
  const acLib = p => p.reservado_por && !p.reserva_minha ? `<span class="pequeno">Com ${esc(p.reservado_por)}</span>` : `<div class="fatb"><button class="bt mini" data-lib="${p.id}" data-sim="1">${p.k2 === "mudou" ? "Já acertei no K2" : "Liberado no K2"}</button>${p.pix === "pago" ? `<button class="bt sec mini" data-pix="${p.id}" data-pago="0">Pix não foi pago</button>` : ""}${p.corte?.ok_em && !p.k2 ? `<button class="bt sec mini" data-corte="${p.id}" data-sim="0">Tirar a autorização</button>` : ""}</div>`;
  const acGerar = p => `<div class="fatb"><button class="bt sec mini" data-lib="${p.id}" data-sim="0">Não foi liberado</button>${CONFIG.treino ? `<button class="bt mini" data-simula="${p.id}">Treino: nota gerada</button>` : ""}</div>`;
  const tab = (l, col, meio, fim) => l.length ? `<div class="scroll"><table><tr><th>Pedido</th><th>${col}</th><th></th></tr>${l.map(p => `<tr><td><b>${esc(p.numero)}</b><br>${esc(p.cliente)}<br><small>${esc(p.rota)}${p.enviado_em ? `<br>Entrou ${diaDe(p) === hojeF ? "hoje" : dataBR(diaDe(p)).slice(0, 5)}, ${p.enviado_em.slice(11, 16)}` : ""}${p.corte ? `<br>${corteTxt(p.corte)}` : ""}</small></td><td>${meio(p)}</td><td>${fim(p)}</td></tr>`).join("")}</table></div>` : `<p class="vazio">Nenhum agora.</p>`;
  const obs = p => p.obs ? `<span class="${p.alerta ? "alerta" : ""}">${esc(p.obs)}</span>` : "Sem observação";
  const itemK2 = i => `${esc(i.codigo)} ${esc(i.descricao)}: ${i.pesavel ? `<b>${kgP(i.peso)} kg</b> (pedido ${kgP(i.qtd)}), ${esc(i.complemento || "sem complemento")}` : `${kgP(i.qtd)} ${esc(i.unidade || "")}, ${i.obs ? `<b>${esc(i.obs)}</b>` : "sem complemento"}`}`;
  const digitar = p => (p.semK2 ? `<span class="alerta">Ainda sem número do K2. Confira se o sincronizador está ligado.</span><br>` : "") + (p.k2 === "mudou" ? `<span class="alerta">Mudou depois de liberado. Acerte no K2.</span><br>` : "") + `<b>${p.situacao === "pesado" ? "Pesado" : p.pesaveis ? PZ_NOME[p.situacao] : "Sem pesagem"}.</b><br>` + p.itens.map(itemK2).join("<br>") + (p.pix === "pago" ? "<br><b>Pix pago.</b>" : "") + (p.obs ? `<br><small>Observação: ${obs(p)}</small>` : "");
  const porCarga = new Map(); for (const p of liberados) { const c = cargaDe(p), k = c?.id || 0; if (!porCarga.has(k)) porCarga.set(k, { c, l: [] }); porCarga.get(k).l.push(p); }
  const grupos = [...porCarga.values()].sort((a, b) => !a.c - !b.c || (a.c ? a.c.data.localeCompare(b.c.data) || a.c.id - b.c.id : 0)); for (const g of grupos) if (g.c) { g.l.sort((a, b) => (cargaDe(a).ordem ?? 9999) - (cargaDe(b).ordem ?? 9999)); g.falta = PZ.ped.filter(p => cargaDe(p)?.id === g.c.id && !(ok(p) && p.k2 === "liberado")); g.fora = PZ.ped.filter(p => cargaDe(p)?.id === g.c.id && ok(p) && p.k2 === "liberado" && !passa(p)).length; }
  const naFolha = liberar.filter(p => !p.semK2 && (!p.reservado_por || p.reserva_minha)).sort((a, b) => Number(a.numero) - Number(b.numero)), semK2 = liberar.filter(p => p.semK2).length;
  const impressa = lerFolhaK2(), daFolha = PZ.ped.filter(p => impressa?.itens[p.id] && ok(p) && p.k2 !== "liberado");
  const at = document.activeElement, foco = at?.id?.startsWith("ff-") ? { id: at.id, pos: at.id === "ff-busca" ? at.selectionStart : null } : null; // a lista se atualiza sozinha: não perde o que está sendo digitado
  tela.innerHTML = `<div class="pz fat"><h1>O que já pode ser faturado</h1><p class="sub" id="pz-lido">${pzLido()}</p>
    <div class="filtros-fat"><label>Entrada do pedido<select id="ff-dia"><option value="">Todos os dias (${PZ.ped.length})</option>${dias.map(d => `<option value="${d}" ${d === PZ.fDia ? "selected" : ""}>${nomeDia(d)} (${PZ.ped.filter(p => diaDe(p) === d).length})</option>`).join("")}</select></label>
      <label>Rota<select id="ff-rota"><option value="">Todas as rotas</option>${rotasF.map(o => `<option ${o === PZ.fRota ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>
      <label>Cliente ou número<input id="ff-busca" type="search" autocomplete="off" value="${esc(PZ.fBusca)}"></label></div>
    ${filtrado ? `<p class="filtro-on">Mostrando ${vistos.length} de ${PZ.ped.length} pedidos em aberto. <button class="bt sec mini" data-limpa>Mostrar todos</button></p>` : ""}
    <div class="numeros"><div><b>${liberar.length}</b><span>para liberar no K2</span></div><div><b>${liberados.length}</b><span>liberados, sem nota</span></div><div><b>${falta.length}</b><span>esperando pesagem</span></div><div><b>${pix.length}</b><span>aguardando o Pix</span></div><div><b>${seg.length}</b><span>com observação a conferir</span></div>${corte.length ? `<div><b>${corte.length}</b><span>depois do corte das 17h</span></div>` : ""}</div>
    ${pix.length ? `<h2>Aguardando o Pix</h2><p class="sub">Só entram na lista para faturar depois de marcar o Pix como pago.</p>${tab(pix, "Valor e peso final", p => `Valor a cobrar: ${p.valor_pix == null ? "sem preço de algum item, confira no Velis" : `<b class="valor-pix">${brl(p.valor_pix)}</b>`}<br>` + digitar(p), p => `<button class="bt mini" data-pix="${p.id}" data-pago="1">Pix pago</button>`)}` : ""}
    <h2>1. Liberar no K2</h2><p class="sub">Não precisa esperar a carga. No pedido do K2, acerte o peso e o complemento, aperte Liberar e marque aqui. Para trabalhar só na tela do K2, imprima a lista e marque todos no fim.</p>
    <div class="fatb">${naFolha.length ? `<button class="bt" data-folha>Imprimir a lista (${naFolha.length})</button>` : ""}${daFolha.length ? `<button class="bt sec" data-marcar>Marcar a lista impressa (${daFolha.length})</button>` : ""}</div>
    ${semK2 ? `<p class="alerta">${plural(semK2, "pedido fica", "pedidos ficam")} fora da impressão, porque ainda não ${semK2 === 1 ? "tem" : "têm"} número do K2.</p>` : ""}${tab(liberar, "O que digitar no pedido", digitar, acLib)}
    ${corte.length ? `<h2>Entraram depois do corte das 17h</h2><p class="sub">Ou em dia sem expediente. Ficam para o próximo dia útil e voltam sozinhos para a lista 1. Se precisar faturar antes, autorize: o app guarda seu nome e a hora.</p>${tab(corte, "O que tem no pedido", digitar, p => `<button class="bt mini" data-corte="${p.id}" data-sim="1">Autorizar agora</button>`)}` : ""}
    <h2>2. Gerar as notas no romaneio do K2</h2><p class="sub">Selecione no K2 só os pedidos da carga e informe a placa e o motorista. Depois de gerar a nota não precisa digitar nada aqui: o pedido sai desta lista quando o Velis mostrar que foi faturado, o que pode levar alguns minutos.</p>
    ${grupos.map(g => `<h3>${g.c ? `Carga de ${dataBR(g.c.data)} · ${esc(g.c.regiao || "")}` : "Liberados, esperando a carga"}</h3>
      ${!g.c ? `<p class="alerta">Monte a carga antes de gerar a nota: a placa e o motorista entram no romaneio do K2.</p>` : g.c.placa ? `<p class="placa-k2">Romaneio do K2: placa <b>${esc(g.c.placa)}</b> · UF <b>SP</b>${g.c.motorista ? ` · motorista <b>${esc(g.c.motorista)}</b>` : " · sem motorista"}</p>` : `<p class="alerta">Carga sem veículo. Escolha no Romaneio antes de gerar as notas.</p>`}
      ${g.falta?.length ? `<p class="alerta">Ainda não liberados nesta carga: ${g.falta.map(p => `${esc(p.numero)} ${esc(p.cliente)}`).join(", ")}.</p>` : ""}
      ${g.fora ? `<p class="alerta">O filtro está escondendo ${plural(g.fora, "pedido liberado", "pedidos liberados")} desta carga. Mostre todos antes de gerar as notas.</p>` : ""}
      ${tab(g.l, "Conferir no K2", digitar, acGerar)}`).join("") || `<p class="vazio">Nenhum pedido liberado agora.</p>`}
    <h2>Sem pesagem, mas a observação pede conferência</h2>${tab(seg, "Observação", obs, p => `<button class="bt sec mini" data-conf="${p.id}">Já conferi</button>`)}
    ${fat?.length ? `<h2>Faturados nas últimas 24 horas</h2><div class="scroll"><table><tr><th>Pedido</th><th>Visto no Velis</th></tr>${fat.map(f => `<tr><td><b>${esc(f.pedido_k2 || "V" + f.velis_pedido_id)}</b><br>${esc(f.clientes?.nome)}</td><td>${horaBR(f.faturado_em)}${f.nota_k2 ? `<br><small>NF ${esc(f.nota_k2)}</small>` : ""}</td></tr>`).join("")}</table></div>` : ""}</div>`;
  $("#ff-dia").addEventListener("change", e => { PZ.fDia = e.target.value; pintarFaturar(); });
  $("#ff-rota").addEventListener("change", e => { PZ.fRota = e.target.value; pintarFaturar(); });
  $("#ff-busca").addEventListener("input", e => { PZ.fBusca = e.target.value; clearTimeout(PZ.fT); PZ.fT = setTimeout(() => { if (aba === "faturar") pintarFaturar(); }, 300); });
  if (foco) { const c = $("#" + foco.id); c?.focus(); if (foco.pos != null) c?.setSelectionRange(foco.pos, foco.pos); }
  tela.firstElementChild.addEventListener("click", async e => { const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
    if ("limpa" in d) { PZ.fDia = PZ.fRota = PZ.fBusca = ""; return pintarFaturar(); }
    if ("folha" in d) { b.disabled = true; await imprimirFolhaK2(naFolha, filtrado); return atualizarPz(); }
    if ("marcar" in d) return formMarcarK2(daFolha, impressa);
    const [fn, args] = d.corte ? ["corte_autorizar", { p_pedido: Number(d.corte), p_autorizar: d.sim === "1" }] : d.lib ? ["faturar_liberado_k2", { p_pedido: Number(d.lib), p_liberado: d.sim === "1" }] : d.pix ? ["faturar_pix", { p_pedido: Number(d.pix), p_pago: d.pago === "1" }] : d.conf ? ["pesagem_liberar", { p_pedido: Number(d.conf) }] : d.simula ? ["treino_faturar", { p_pedido: Number(d.simula) }] : [];
    if (!fn) return; b.disabled = true; const er = await chamarPz(fn, args); if (er) erroPz(er); await atualizarPz(); b.disabled = false; });
}
// Lista impressa para liberar no K2 sem trocar de tela (Marcelo, 01/01/2027). Guarda o que foi impresso: se o pedido mudar depois, não é marcado junto.
const FOLHA_K2 = () => "folha_k2_v1:" + eu.id, retratoK2 = p => JSON.stringify(p.itens.map(i => [i.chave, Number(i.qtd), i.peso == null ? null : Number(i.peso), i.complemento || i.obs || ""]));
function lerFolhaK2() { try { const f = JSON.parse(localStorage.getItem(FOLHA_K2())); return f && Date.now() - f.em < 24 * 3600e3 ? f : null; } catch { return null; } }
async function imprimirFolhaK2(lista, filtrado) {
  const vai = [], fora = [];
  for (const p of lista) (await chamarPz("faturar_reservar", { p_pedido: p.id, p_reservar: true }) ? fora : vai).push(p); // reserva por 30 minutos: duas pessoas não imprimem o mesmo pedido
  if (!vai.length) return toast("Não deu para preparar a lista. Confira a internet e tente de novo.", 6000);
  const ant = lerFolhaK2(), f = { em: Date.now(), itens: { ...ant?.itens, ...Object.fromEntries(vai.map(p => [p.id, retratoK2(p)])) } };
  try { localStorage.setItem(FOLHA_K2(), JSON.stringify(f)); } catch {}
  $("#folha-k2")?.remove();
  document.body.insertAdjacentHTML("beforeend", `<section id="folha-k2"><h1>Liberar no K2: ${plural(vai.length, "pedido", "pedidos")}</h1><p>Impressa em ${horaBR(new Date().toISOString())} por ${esc(eu.nome)}${filtrado ? ", com filtro ligado" : ""}. No pedido do K2, acerte o peso e o complemento, aperte Liberar e risque aqui.</p>
    <table><thead><tr><th></th><th>Pedido K2</th><th>Cliente</th><th>Produto</th><th class="d">Quantidade</th><th>Complemento</th></tr></thead>${vai.map(p => `<tbody>${p.itens.map((i, k) => `<tr>${k ? "" : `<td rowspan="${p.itens.length}"><span class="qd"></span></td><td rowspan="${p.itens.length}" class="nk">${esc(p.numero)}</td><td rowspan="${p.itens.length}">${esc(p.cliente)}<br><small>${esc(p.rota)}</small>${p.k2 === "mudou" ? "<br><b>CORRIGIR: mudou depois de liberado</b>" : ""}${p.obs ? `<br><small>Obs.: ${esc(p.obs)}</small>` : ""}</td>`}<td>${esc(i.codigo)} ${esc(i.descricao)}</td><td class="d">${i.pesavel ? `<b>${kgP(i.peso)} kg</b><br><small>pesado, pedido ${kgP(i.qtd)}</small>` : `${kgP(i.qtd)} ${esc(i.unidade || "")}`}</td><td>${esc((i.pesavel ? i.complemento : i.obs) || "")}</td></tr>`).join("")}</tbody>`).join("")}</table></section>`);
  document.body.classList.add("imprime-k2");
  addEventListener("afterprint", () => { document.body.classList.remove("imprime-k2"); $("#folha-k2")?.remove(); }, { once: true });
  window.print();
  if (fora.length) toast(`${plural(fora.length, "pedido ficou", "pedidos ficaram")} fora da lista: outra pessoa está com ele ou a internet falhou.`, 8000);
}
function formMarcarK2(lista, impressa) {
  const mudou = p => impressa.itens[p.id] !== retratoK2(p);
  abrirModal(`<h2>Marcar como liberados no K2</h2><p>Desmarque os que ficaram sem liberar. Isso só marca aqui: nada é gravado no K2.</p><form id="f-k2">${lista.map(p => `<label class="chk"><input type="checkbox" value="${p.id}" ${mudou(p) ? "disabled" : "checked"}> <span><b>${esc(p.numero)}</b> ${esc(p.cliente)}${mudou(p) ? ` <span class="alerta">Mudou depois de impresso. Confira na tela.</span>` : ""}</span></label>`).join("")}<p class="erro" id="k2-m"></p><div class="fila"><button class="bt sec" type="button" id="k2-c">Cancelar</button><button class="bt">Marcar liberados</button></div></form>`);
  $("#k2-c").addEventListener("click", fecharModal);
  $("#f-k2").addEventListener("submit", async e => { e.preventDefault(); const sel = [...e.target.querySelectorAll("input:checked")]; if (!sel.length) { $("#k2-m").textContent = "Escolha ao menos um pedido."; return; }
    const b = e.target.querySelector(".fila .bt:not(.sec)"); b.disabled = true; let n = 0; const erros = [];
    for (const c of sel) { const er = await chamarPz("faturar_liberado_k2", { p_pedido: Number(c.value), p_liberado: true }); if (er) erros.push(`${lista.find(p => p.id === Number(c.value)).numero}: ${er.code === "P0001" ? er.message : "não gravou, tente de novo"}`); else { n++; c.checked = false; c.disabled = true; } }
    if (erros.length) { b.disabled = false; $("#k2-m").textContent = `${n} marcados. Faltou ${erros.join("; ")}.`; return; }
    fecharModal(); toast(`${plural(n, "pedido marcado", "pedidos marcados")} como liberado${n === 1 ? "" : "s"}.`); atualizarPz(); });
}

// ---------- Minha conta ----------
async function telaConta() {
  tela.innerHTML = `<h1>${esc(eu.nome)}</h1><p class="sub">${NOME_PAPEL[eu.papel]} · ${esc(empresas.filter(e => minhasEmpresas.includes(e.id)).map(e => e.nome).join(", "))}</p>
    <div class="cartao"><h2 style="margin-top:0">Avisos de não entrega</h2>
    <label class="chk"><input type="checkbox" id="c-av" ${eu.recebe_avisos ? "checked" : ""}> Quero receber avisos</label>
    <label class="chk"><input type="checkbox" id="c-app" ${eu.aviso_app ? "checked" : ""}> Pelo app</label>
    <label class="chk"><input type="checkbox" disabled> Pelo WhatsApp <span class="pequeno">(em breve)</span></label>
    <button class="bt" id="c-salvar">Salvar</button></div>`;
  $("#c-salvar").addEventListener("click", async () => {
    const d = { recebe_avisos: $("#c-av").checked, aviso_app: $("#c-app").checked };
    const { error } = await sb.from("pessoas").update(d).eq("id", eu.id);
    if (error) toast("Não salvou: " + error.message); else { Object.assign(eu, d); toast("Salvo."); }
  });
}

sb.auth.onAuthStateChange((ev) => {
  if (ev === "PASSWORD_RECOVERY") telaNovaSenha();
  else if (ev === "SIGNED_IN" && !eu) iniciar();
});
iniciar();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(e => console.warn(e));
}
