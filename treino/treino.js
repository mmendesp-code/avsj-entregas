// Ambiente de TREINO do app de entregas.
// Usa o mesmo app.js da operação, apontado para outro banco (projeto avsj-treino), com pessoas, clientes e pedidos inventados.
// Não há Velis, K2 nem Santa Massa aqui: as chamadas que iriam ao Velis são trocadas por treino_ler, que só renova o horário.
{
window.CONFIG = { url: "https://hffuzzqrevlimvlfcszg.supabase.co", chave: "sb_publishable_RubEMDBlZK_E1Il81HqATA_pqQ0impY", bucket: "fotos-entregas", treino: true, retirada: true, etapas: true, fotoRecusa: true, semFotoRevisao: true,
  tempos: { perguntar: 15 }, // tempo parado: depois de quantos minutos sem registro o app pergunta o motivo
  // TV do mapa: o celular é o TRA1A01; os outros três andam sozinhos em estradas de verdade
  mapa: { treino: { real: "TRA1A01", rotas: { TRA1A01: "Cruzeiro", VEL2B02: "Campos do Jordão", SOL3C03: "Taubaté / Pinda", MAR4D04: "São José" } } } };
const PAPEIS = {
  gestor: { nome: "Gerente", onde: "Notebook", txt: "Monta a carga, libera a nota e acompanha as entregas." },
  tv: { nome: "TV do pátio", onde: "Tela extra", txt: "Pedidos para separar e pesar. Muda sozinha." },
  operador: { nome: "Pesagem", onde: "Celular", txt: "O operador digita o peso da balança." },
  conferente: { nome: "Conferente", onde: "Celular", txt: "Conta o que sobe no caminhão e o que volta." },
  motorista: { nome: "Motorista", onde: "Celular", txt: "Beto, com a placa TRA1A01." },
  vendedor: { nome: "Vendedor", onde: "Celular ou monitor", txt: "Malu acompanha os clientes dela, retira com o motorista e entrega." },
  mapa: { nome: "TV do mapa", onde: "Tela extra", txt: "Onde cada veículo está, pelo GPS do celular.", login: "tv" }
};
const $ = s => document.querySelector(s);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
CONFIG.redes = true; // Montar carga: separar a rede só quando compensa
const ler = Storage.prototype.getItem, gravar = Storage.prototype.setItem, apagar = Storage.prototype.removeItem, L = localStorage;
const COD = "treino:codigo";
const criar = supabase.createClient;
const como = new URLSearchParams(location.search).get("como");
const papel = Object.hasOwn(PAPEIS, como || "") ? como : null;
CONFIG.mapa.primeiro = papel === "mapa";

// O código chega ao celular pelo QR, na parte do endereço que não vai para nenhum servidor, e sai da barra em seguida
const h = new URLSearchParams(location.hash.slice(1));
if (h.get("c")) { gravar.call(L, COD, h.get("c")); history.replaceState(null, "", location.pathname + location.search); }
const codigo = () => ler.call(L, COD);
const conta = (chave, cfg = {}) => criar(CONFIG.url, CONFIG.chave, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: "treino-auth-" + chave, ...cfg } });
const entrar = (cli, quem, senha) => cli.auth.signInWithPassword({ email: quem + "@treino.invalid", password: senha });
const semRede = e => !navigator.onLine || e?.name === "AuthRetryableFetchError";

if (papel) abrirApp(); else abrirPainel();

// ---------- Uma tela do app ----------
async function abrirApp() {
  document.title = "TREINO · " + PAPEIS[papel].nome;
  $("#faixa-txt").textContent = PAPEIS[papel].nome + " · dados inventados"; $("#faixa-volta").hidden = false;
  if (!codigo()) return location.replace("./");
  // Cada papel com o próprio armazenamento: gerente e TV ficam abertos no mesmo navegador, e nada se mistura com o app da operação
  const P = "treino:" + papel + ":";
  Storage.prototype.getItem = function (k) { return ler.call(this, P + k); };
  Storage.prototype.setItem = function (k, v) { return gravar.call(this, P + k, v); };
  Storage.prototype.removeItem = function (k) { return apagar.call(this, P + k); };
  const cli = conta(papel);
  Object.defineProperty(cli, "functions", { value: { invoke: async nome => {
    if (nome === "pedidos-velis") { await cli.rpc("treino_ler"); return { data: { lidos: 0, resumo: "treino: a lista já está completa" }, error: null }; }
    if (nome === "criar-acesso") return { data: { erro: "no treino os acessos já vêm prontos." }, error: null };
    return { data: { resumo: "treino: nada a atualizar" }, error: null };
  } } });
  supabase.createClient = () => cli;
  const { data: { session } } = await cli.auth.getSession().catch(() => ({ data: {} }));
  if (!session) { const { error } = await entrar(cli, PAPEIS[papel].login || papel, codigo());
    if (error && !semRede(error)) { if (error.status === 400) { apagar.call(L, COD); return location.replace("./#e=codigo"); }
      $("#tela").innerHTML = `<p class="erro">Não consegui entrar no treino: ${esc(error.message)}</p>`; return; } }
  // Simulação zerada em outra tela: esta joga fora o que guardou da rodada anterior e recarrega
  const RODADA = "treino-rodada:" + papel;
  const conferir = async () => { try { const { data } = await cli.rpc("treino_estado"); if (!data) return false;
      $("#faixa-txt").textContent = PAPEIS[papel].nome + (data.fase === "real" ? " · pedidos REAIS, só para teste" : " · dados inventados");
      const antes = ler.call(L, RODADA); gravar.call(L, RODADA, String(data.rodada)); if (antes == null || antes === String(data.rodada)) return false;
      for (const k of Object.keys(L)) if (k.startsWith(P) && !k.includes("treino-auth-") && !k.includes("gps_aceite_")) apagar.call(L, k);
      return true; } catch { return false; } };
  await Promise.race([conferir(), new Promise(r => setTimeout(r, 4000))]);
  setInterval(async () => { if (navigator.onLine && await conferir()) location.reload(); }, 10000);
  const s = document.createElement("script"); s.src = "../app.js"; document.body.append(s);
}

// ---------- Painel do treino ----------
async function abrirPainel() {
  $("#topo .marca").textContent = "Pesou, Partiu · Treino";
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(e => console.warn(e));
  const cli = conta("painel");
  const erroCod = h.get("e") === "codigo"; if (erroCod) history.replaceState(null, "", location.pathname);
  const { data: est, error } = await cli.rpc("treino_estado");
  if (error || !est) { $("#tela").innerHTML = `<p class="erro">Não consegui falar com o banco do treino. Confira a internet e recarregue a página.</p>${codigo() ? telas() : ""}`; return; }
  if (!est.tem_codigo || !codigo()) return pedirCodigo(cli, est.tem_codigo, erroCod ? "O código não confere. Escreva o mesmo que você criou." : "");
  let { data: { session } } = await cli.auth.getSession();
  if (!session) { const r = await entrar(cli, "gestor", codigo());
    if (r.error) { if (r.error.status === 400) { apagar.call(L, COD); return pedirCodigo(cli, true, "O código não confere. Escreva o mesmo que você criou."); }
      $("#tela").innerHTML = `<p class="erro">Não consegui entrar: ${esc(r.error.message)}</p>`; return; } }
  if (!est.rodada) { const r = await cli.rpc("treino_zerar", { p_fase: "separacao" }); if (r.error) { $("#tela").innerHTML = `<p class="erro">${esc(r.error.message)}</p>`; return; } est.fase = "separacao"; est.zerado_em = new Date().toISOString(); }
  pintarPainel(cli, est);
}
function pedirCodigo(cli, existe, msg) {
  $("#tela").innerHTML = `<div class="painel-t"><h1>${existe ? "Código do treino" : "Crie o código do treino"}</h1>
    <p class="sub">${existe ? "Escreva o código criado no primeiro acesso. No celular, é mais fácil ler o QR que aparece no notebook." : "É o que impede outra pessoa de entrar na simulação. Você só digita uma vez: o celular entra pelo QR. Não use uma senha sua."}</p>
    <form class="cartao" id="t-f"><label for="t-c">Código (8 letras ou números, no mínimo)</label><input id="t-c" minlength="8" maxlength="60" required autocomplete="off" autocapitalize="none" spellcheck="false">
    <p class="erro" id="t-m" role="alert">${esc(msg)}</p><button class="bt">${existe ? "Entrar" : "Criar e começar"}</button></form></div>`;
  $("#t-f").addEventListener("submit", async e => { e.preventDefault(); const c = $("#t-c").value.trim(), b = e.submitter || $("#t-f button"); b.disabled = true;
    const r = existe ? await entrar(cli, "gestor", c) : await cli.rpc("treino_criar_codigo", { p_codigo: c });
    if (r.error) { $("#t-m").textContent = r.error.status === 400 && existe ? "O código não confere." : r.error.message; b.disabled = false; return; }
    gravar.call(L, COD, c); abrirPainel(); });
}
function telas() {
  return `<div class="grade">${Object.entries(PAPEIS).map(([k, p]) => `<div class="cartao"><h3>${p.nome}</h3><p class="pequeno">${p.onde}. ${p.txt}</p>${p.onde.startsWith("Celular") ? `<div data-qr-de="${k}"></div><button class="bt sec" data-qr="${k}">Mostrar QR para o celular</button>` : ""}<a class="bt" href="./?como=${k}" data-abre="${k}">${p.onde.startsWith("Celular") && innerWidth >= 700 ? "Abrir neste computador" : "Abrir aqui"}</a></div>`).join("")}</div>`;
}
const passo = (onde, faz, ve) => `<li><span class="onde">${onde}</span>${faz}<span class="espera">Deve acontecer: ${ve}</span></li>`;
function pintarPainel(cli, est) {
  const quando = est.zerado_em ? new Date(est.zerado_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  $("#tela").innerHTML = `<div class="painel-t"><h1>Simulação de separação, pesagem e entrega</h1>
    <p class="sub" id="t-est">Rodada começou em ${quando}, ${{ entrega: "já pronta para a entrega", real: "com os pedidos reais", vazio: "vazia: o prazo dos pedidos reais acabou e eles foram apagados. Toque em Zerar" }[est.fase] || "a partir dos pedidos"}.</p>
    <h2>Telas</h2>${telas()}
    <h2>Comandos</h2>
    <div class="cartao"><div class="fila" style="flex-wrap:wrap;gap:8px"><button class="bt sec" data-cmd="treino_pedido_novo">Chegar um pedido novo</button><button class="bt sec" data-cmd="treino_mudar_pedido">Cliente muda um pedido</button><button class="bt sec" data-cmd="treino_redes">Chegarem pedidos de rede</button></div>
      <div class="fila" style="flex-wrap:wrap;gap:8px;margin-top:8px"><button class="bt" data-zera="separacao">Zerar e começar pelos pedidos</button><button class="bt" data-zera="entrega">Zerar e pular para a entrega</button></div>
      <p id="t-msg" role="status"></p></div>
    <div id="t-real"></div>
    <details class="cartao" open><summary><b>Parte 1: separação e pesagem</b></summary><ol>
      ${passo("Notebook", "Abra a <b>TV do pátio</b>, arraste a janela para a tela extra e aperte F11. Depois abra o <b>Gerente</b>.", "a TV mostra 13 pedidos aguardando, e passa sozinha para as caixas da Santa Massa.")}
      ${passo("Celular", "Aponte a câmera para o QR do quadro <b>Pesagem</b>, no alto desta página.", "aparece a lista de pedidos com itens de balança.")}
      ${passo("Celular", "Abra o <b>BAR VESUVIO</b>. Digite 23,6 na mussarela e confirme. Digite 15,3 no presunto, confirme e conclua.", "a tela mostra a diferença para o pedido. Em até 20 segundos a TV passa para Pesando e depois conta 1 pesado.")}
      ${passo("Celular", "Pese o <b>ACOUGUE NACIB</b>, que paga com Pix.", "ele pesa normalmente. No Gerente, em Pode faturar, fica em “Aguardando o Pix” com o valor a cobrar pelo peso da balança, até você tocar em Pix pago. O LANCHES ILHEUS também está lá: paga com Pix e não passa na balança.")}
      ${passo("Notebook", "Aqui no painel, toque em <b>Cliente muda um pedido</b>.", "o Bar Vesuvio volta para o topo da TV como “Pedido mudou”, e o celular pede para pesar de novo.")}
      ${passo("Notebook", "Toque em <b>Chegar um pedido novo</b>.", "ele entra na TV e no celular em até 20 segundos.")}
      ${passo("Celular", "Pese os outros pedidos de Cruzeiro: PADARIA DONA FLOR, LANCHONETE PEDRO BALA e MERCADO QUINCAS.", "os pesados saem da lista da TV.")}
      ${passo("Notebook", "No Gerente, em <b>Montar carga</b>, escolha a rota Cruzeiro, marque todas, ponha a <b>data de hoje</b> na viagem e crie a carga. No <b>Romaneio</b>, escolha a placa TRA1A01 e o motorista Beto.", "o peso da carga aparece contra a capacidade do Bongo.")}
      ${passo("Notebook", "Em <b>Pode faturar</b>, toque em Vou faturar e informe um número de nota qualquer, como 70001. Repita com números diferentes nos outros da carga.", "a placa aparece para a nota e o pedido sai da lista. Nenhuma nota é emitida.")}
      ${passo("Celular", "No <b>Motorista</b> (“trocar de tela”, no alto), veja a rota de Cruzeiro.", "não há botão de saída: aparece “Ainda não pode sair”, com o motivo. É a trava.")}
      ${passo("Celular", "Abra o <b>Conferente</b> e escolha Cruzeiro. Conte cada produto e digite: caixas fechadas, ou o peso de cada etiqueta. Como as caixas são inventadas, veja as quantidades no Romaneio do Gerente. Num produto, digite errado de propósito.", "o app não mostra a quantidade do pedido. Se bater, fica verde; se não, diz “conte de novo”, sem dizer se falta ou sobra.")}
      ${passo("Celular", "Toque em “Tem produto que não está na lista”, registre um qualquer e depois diga que já tirou do caminhão. Deixe um produto errado e conclua.", "o app avisa que a logística precisa liberar a diferença. O motorista da carga também pode conferir, em <b>Conferir carga</b>, se o conferente faltar; o nome de quem conferiu fica registrado.")}
      ${passo("Notebook", "No Gerente, em <b>Romaneio</b>, veja o quadro “Saída travada”, que mostra quanto faltou ou sobrou. Escreva o motivo e toque em <b>Liberar a saída</b>.", "o quadro vira “Pronta para sair”, com nome, hora e motivo. No Motorista, toque em “Ver se já liberou” e o botão de saída aparece.")}
    </ol></details>
    <details class="cartao" ${est.fase === "entrega" ? "open" : ""}><summary><b>Parte 2: entrega</b></summary><p class="pequeno">Continue a carga da parte 1 ou use “Zerar e pular para a entrega”, que já deixa a carga conferida. O celular pede a localização: pode negar, o teste segue igual.</p><ol>
      ${passo("Celular", "No alto da tela, toque em “trocar de tela” e abra o <b>Motorista</b>, ou leia o QR dele.", "aparece a carga de Cruzeiro, com 6 paradas.")}
      ${passo("Celular", "Mude a ordem de uma parada e toque em <b>Saí da empresa</b>.", "no Gerente, em Romaneio, escolha a carga de Cruzeiro: ela mostra a hora da saída.")}
      ${passo("Celular", "Marque a primeira parada como <b>Entregue</b>.", "a barra da rota anda.")}
      ${passo("Celular", "Na segunda, toque em <b>Não entregue</b>, motivo “Estabelecimento fechado”.", "o app exige a foto, seja qual for o motivo. Se a câmera falhar, escolha o porquê logo abaixo. Depois de salvar, o Gerente recebe o aviso, com a foto, em Avisos.")}
      ${passo("Celular", "Na terceira, toque em <b>Entregou só uma parte?</b>, escolha o motivo <b>Fora do horário de recebimento</b> e informe o que voltou.", "o Gerente vê o produto e os quilos que voltaram.")}
      ${passo("Celular", "Ligue o modo avião e marque a quarta como <b>Entregue</b>. Depois desligue o modo avião.", "fica “aguardando sinal” e é enviada sozinha quando o sinal volta.")}
      ${passo("Celular", "Na quinta, toque em <b>Retornar</b> e, depois, em Entregue.", "a parada continua na rota até ser resolvida.")}
      ${passo("Notebook", "No Gerente, toque em <b>Painel</b>. Ele só se atualiza quando você toca de novo.", "percentual entregue, o que não foi entregue e os motivos.")}
      ${passo("Celular", "No Motorista, deixe a última parada sem marcar e toque em <b>Cheguei na empresa</b>.", "o app avisa que falta uma parada e registra a hora da chegada.")}
      ${passo("Celular", "No <b>Conferente</b>, abra <b>Volta</b>. Confira a nota não entregue e a parcial: mude uma quantidade, como se tivesse voltado menos.", "a diferença entre o que o motorista informou e o que voltou aparece em vermelho.")}
      ${passo("Notebook", "No Gerente, em <b>Volta</b>, marque a parada esquecida como <b>Foi entregue</b>. A sobra da entrega parcial já terá voltado sozinha para a fila. Para a nota não entregue, escolha <b>Devolver</b>. Depois toque em <b>Fechar a viagem</b>.", "a sobra aparece em Montar carga com a etiqueta “entregar de novo”. A devolvida fica em “Para acertar no K2” até você marcar. Sobra por recusa, avaria ou temperatura não volta sozinha: espera a sua decisão. O botão de fechar só libera quando toda nota tem destino.")}
    </ol></details>
    <details class="cartao"><summary><b>Parte 3: mapa dos entregadores</b></summary><p class="pequeno">Precisa da carga de Cruzeiro pronta (parte 2). Os outros três veículos andam sozinhos, 4 vezes mais rápido que o normal, marcados como “simulado”.</p><ol>
      ${passo("Notebook", "Abra a <b>TV do mapa</b> e arraste para a tela extra.", "aparecem VEL, SOL e MAR andando.")}
      ${passo("Celular", "No <b>Motorista</b>, toque em <b>Saí da empresa</b>. Só na primeira vez, toque também em <b>Entendi, ligar localização</b> e permita a localização.", "em até 30 segundos o TRA aparece no mapa, onde você está.")}
      ${passo("Celular", "Apague a tela, ou abra o Waze, por 6 minutos.", "a TV mostra o TRA em cinza, “sem sinal desde” a hora em que parou. Ao reabrir o app, volta sozinho.")}
      ${passo("Celular", "Se puder, dê uma volta com o app aberto na tela.", "o rastro amarelo acompanha o caminho.")}
      ${passo("Celular", "Marque uma parada como <b>Não entregue</b> e outra como <b>Entregou só uma parte?</b>.", "em até 15 segundos elas aparecem na TV do mapa: um número vermelho onde foram marcadas e, na lista, cliente, cidade, motivo e hora.")}
      ${passo("Celular", "Toque em <b>Cheguei na empresa</b>.", "o TRA sai do mapa, o celular para de enviar e a viagem fica com a hora da chegada.")}
    </ol><p class="pequeno">Para ver o TRA rodar sem sair de casa: zere, saia de novo e toque em “Treino: fingir que estou rodando”.</p></details>
    <details class="cartao"><summary><b>Tempo parado em cada local</b></summary><p class="pequeno">Faça durante a parte 2 ou a 3, com a carga de Cruzeiro na rua. No Gerente, a aba <b>Tempo parado</b> também tem uma viagem de exemplo pronta.</p><ol>
      ${passo("Celular", "No <b>Motorista</b>, na primeira parada, toque em <b>Cheguei no cliente</b>. Espere uns minutos e marque <b>Entregue</b>.", "a parada mostra desde que horas você está no cliente; a marcação fecha o tempo.")}
      ${passo("Celular", "Toque em <b>Outra parada</b>, escolha <b>Abastecimento</b> e, depois de uns minutos, <b>Voltei à rota</b>.", "o motivo e a hora ficam na tela até você voltar à rota.")}
      ${passo("Celular", "Toque em <b>Saí para almoçar</b> e, depois, em <b>Voltei do almoço</b>. Não é obrigatório.", "o horário real de saída e de volta fica registrado.")}
      ${passo("Celular", "Marque outra parada como <b>Entregue</b> sem tocar em Cheguei no cliente.", "a entrega é registrada do mesmo jeito.")}
      ${passo("Celular", "Com a localização ligada, deixe o app aberto e parado por 15 minutos, sem registrar nada.", "o app pergunta o motivo da parada.")}
      ${passo("Notebook", "No Gerente, abra <b>Tempo parado</b>.", "cada local aparece com a hora e a duração. O cliente do passo 4 aparece como “sem hora de chegada”.")}
    </ol></details>
    <details class="cartao"><summary><b>Parte 4: vendedor</b></summary><p class="pequeno">Precisa da carga de Cruzeiro pronta e com paradas ainda não marcadas: use “Zerar e pular para a entrega”. A Malu atende o Bar Vesuvio, a Lanchonete Pedro Bala e a Pizzaria Vadinho nessa rota.</p><ol>
      ${passo("Notebook", "Abra o <b>Vendedor</b> neste computador, ou leia o QR dele em outro celular.", "aparecem só os clientes da Malu. Em Rota do motorista, a rota de Cruzeiro mostra as 6 paradas; as dos outros vendedores vêm só com cliente, cidade e situação.")}
      ${passo("Celular", "No <b>Motorista</b>, toque em <b>Saí da empresa</b> e marque a primeira parada como Entregue.", "em até 30 segundos o Vendedor mostra a saída e quantas paradas faltam antes de cada cliente.")}
      ${passo("Vendedor", "Na <b>PIZZARIA VADINHO</b>, toque em <b>Retirei com o motorista</b>, confira os itens e confirme.", "ela passa para “Comigo, para entregar”. No celular do motorista, a parada mostra que a Malu retirou e fica sem botões, em até 2 minutos.")}
      ${passo("Vendedor", "Toque em <b>Entreguei ao cliente</b>, escreva quem recebeu e confirme.", "vai para “Entregues hoje”. No Gerente, o Painel conta como entregue.")}
      ${passo("Vendedor", "Retire a <b>LANCHONETE PEDRO BALA</b>, toque em <b>Cliente recusou</b>, escolha o motivo e marque <b>Comigo, vou devolver depois</b>.", "o app exige a foto. Se a câmera falhar, escolha o porquê logo abaixo. O Gerente recebe o aviso e vê que a mercadoria está com a Malu.")}
      ${passo("Notebook", "Repita uma recusa, no Vendedor ou no Motorista, escolhendo <b>A câmera não funcionou</b> no lugar da foto. Depois abra o <b>Painel</b> do Gerente.", "aparece em “Sem foto, para revisar”, com quem registrou e quantas vezes cada um usou essa saída. Toque em <b>Marcar como revisada</b> para tirar da fila.")}
      ${passo("Vendedor", "Toque em <b>Devolvi a mercadoria</b> e em <b>Devolvi ao motorista</b>.", "no celular do motorista, a parada diz que a mercadoria voltou para ele levar à empresa.")}
      ${passo("Vendedor", "Retire o <b>BAR VESUVIO</b>, toque em <b>Entregou só uma parte?</b>, informe o que voltou, o motivo e com quem ficou.", "a entrega aparece como Parcial, com o que voltou.")}
      ${passo("Vendedor", "Na mesma entrega, toque em <b>Marquei errado</b> e depois em <b>Desfazer retirada</b>.", "a parada volta para a rota do motorista.")}
      ${passo("Celular", "No Motorista, marque um cliente da Malu como <b>Não entregue</b>.", "o Vendedor recebe o aviso em Avisos.")}
    </ol></details></div>`;
  $("#faixa-txt").textContent = est.fase === "real" ? "pedidos REAIS, só para teste; nada vai para a operação" : "dados inventados, nada vai para a operação";
  if (est.fase === "real") document.querySelectorAll("[data-cmd=treino_pedido_novo],[data-cmd=treino_redes]").forEach(b => b.hidden = true); // criaria um cliente inventado no meio dos reais
  pintarReal(cli);
  const msg = (t, ruim) => { const m = $("#t-msg"); m.textContent = t; m.className = ruim ? "erro" : ""; };
  document.querySelectorAll("[data-abre]").forEach(a => a.addEventListener("click", e => { if (innerWidth < 700) return; // no celular abre na mesma aba
    e.preventDefault(); const k = a.dataset.abre; if (!window.open(a.href, "treino-" + k, PAPEIS[k].onde === "Tela extra" ? "popup,width=1280,height=720" : "")) location.href = a.href; }));
  document.querySelectorAll("[data-qr]").forEach(b => b.addEventListener("click", async () => { const box = $(`[data-qr-de="${b.dataset.qr}"]`);
    if (box.innerHTML) { box.innerHTML = ""; b.textContent = "Mostrar QR para o celular"; return; }
    if (!window.qrcode) await new Promise((ok, er) => { const s = document.createElement("script"); s.src = "qrcode.js"; s.onload = ok; s.onerror = er; document.body.append(s); });
    const q = qrcode(0, "M"); q.addData(new URL("./?como=" + b.dataset.qr, location.href).href + "#c=" + encodeURIComponent(codigo())); q.make();
    box.innerHTML = `<div class="qr">${q.createSvgTag({ cellSize: 4, margin: 0, scalable: true })}</div><p class="pequeno" style="text-align:center">Aponte a câmera do celular</p>`; b.textContent = "Esconder QR"; }));
  if (innerWidth >= 700) document.querySelectorAll("[data-qr]").forEach(b => b.click()); // no notebook o QR já aparece, sem precisar achar o botão
  document.querySelectorAll("[data-cmd]").forEach(b => b.addEventListener("click", async () => { b.disabled = true; msg("Um instante…"); const r = await cli.rpc(b.dataset.cmd); msg(r.error ? r.error.message : r.data, !!r.error); b.disabled = false; }));
  document.querySelectorAll("[data-zera]").forEach(b => b.addEventListener("click", async () => {
    if (!confirm("Apagar o que foi feito nesta rodada e começar outra?")) return;
    b.disabled = true; msg("Recriando os dados…"); const r = await cli.rpc("treino_zerar", { p_fase: b.dataset.zera });
    if (r.error) { msg(r.error.message, true); b.disabled = false; return; }
    pintarPainel(cli, { fase: b.dataset.zera, zerado_em: new Date().toISOString() }); $("#t-msg").textContent = r.data + " As outras telas recarregam sozinhas em alguns segundos."; }));
}
// Pedidos reais: o quadro só aparece quando há pedidos guardados no banco do treino
async function pintarReal(cli) {
  const { data: r } = await cli.rpc("treino_real_estado"), box = $("#t-real"); if (!box || !r?.pedidos) return;
  const ate = r.ate ? new Date(r.ate).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  box.innerHTML = `<div class="cartao"><h3 style="margin-top:0">Pedidos reais</h3>
    <p class="pequeno">${r.pedidos} pedidos de clientes de verdade, como se nada tivesse sido pesado, faturado nem entregue. Não passe o código nem o QR para outras pessoas enquanto eles estiverem aqui.${ate ? ` Eles se apagam sozinhos em ${ate}.` : ""}</p>
    ${r.codigo_forte ? `<div class="fila" style="flex-wrap:wrap;gap:8px"><button class="bt" id="t-rcar">Zerar e começar com os pedidos reais</button><button class="bt sec" id="t-rapa">Apagar os pedidos reais</button></div>`
      : `<form id="t-rcod"><label for="t-rnovo">Antes, crie um código novo, só seu (14 caracteres ou mais, com letras e números)</label><input id="t-rnovo" minlength="14" maxlength="60" required autocomplete="off" autocapitalize="none" spellcheck="false"><button class="bt" style="margin-top:8px">Trocar o código</button><p class="pequeno">Os celulares que já entraram saem em até 1 hora e precisam ler o QR de novo.</p></form>`}
    <p id="t-rmsg" role="status"></p></div>`;
  const diz = (t, ruim) => { const m = $("#t-rmsg"); if (m) { m.textContent = t; m.className = ruim ? "erro" : ""; } };
  $("#t-rcod")?.addEventListener("submit", async e => { e.preventDefault(); const c = $("#t-rnovo").value.trim(), b = $("#t-rcod button"); b.disabled = true;
    const x = await cli.rpc("treino_trocar_codigo", { p_codigo: c }); if (x.error) { diz(x.error.message, true); b.disabled = false; return; }
    gravar.call(L, COD, c); for (const k of Object.keys(L)) if (k.includes("treino-auth-")) apagar.call(L, k);
    location.reload(); });
  const manda = async (b, fn, ask) => { if (!confirm(ask)) return; b.disabled = true; diz("Um instante…"); const x = await cli.rpc(fn);
    if (x.error) { diz(x.error.message, true); b.disabled = false; return; }
    const { data: est } = await cli.rpc("treino_estado"); pintarPainel(cli, est); $("#t-msg").textContent = x.data + " As outras telas recarregam sozinhas em alguns segundos."; };
  $("#t-rcar")?.addEventListener("click", e => manda(e.target, "treino_carregar_real", "Apagar o que foi feito nesta rodada e começar com os pedidos reais?"));
  $("#t-rapa")?.addEventListener("click", e => manda(e.target, "treino_apagar_real", "Apagar os pedidos reais do treino? Para usar de novo, será preciso carregar outra vez."));
}
}
