// Mapa dos entregadores. Duas partes: o envio do GPS no celular do motorista e a TV com o mapa.
// Só liga onde a configuração tem mapa: true (ambiente de treino). O mapa de fundo é um arquivo nosso
// (mapa/mapa-base.json, feito com dados do OpenStreetMap): nada é pedido a serviço de mapas de fora.
window.criarMapa = ({ sb, $, esc, tela, toast, comPrazo, eu, aba, raiz, treino }) => {
  const SEG_ENVIO = 30, METROS = 30, SEG_PARADO = 120; // manda a cada 30 s se andou 30 m; parado, a cada 2 min
  const SEG_TV = 15, MIN_SEM_SINAL = 5, HORAS = 14, VEL_SIM = 4;
  const hora = d => new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const metros = (a, b) => { const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r; return Math.hypot(x, y) * 6371000; };
  const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const ler = (k, v) => { try { return JSON.parse(localStorage.getItem(k)) ?? v; } catch { return v; } };
  const baixar = async a => { const r = await fetch(raiz + a); if (!r.ok) throw new Error("Não baixou " + a); return r.json(); };
  let simulado = null; const rotasSim = async () => simulado ||= await baixar("mapa/mapa-simulado.json");
  function pontoSim(pts, seg) { // posição no percurso (ida e volta) em função do relógio
    const T = pts[pts.length - 1][2]; let s = ((seg * VEL_SIM) % T + T) % T, i = 1; while (i < pts.length - 1 && pts[i][2] < s) i++;
    const a = pts[i - 1], b = pts[i], f = b[2] > a[2] ? (s - a[2]) / (b[2] - a[2]) : 0;
    return { lat: (a[1] + (b[1] - a[1]) * f) / 1e5, lng: (a[0] + (b[0] - a[0]) * f) / 1e5, vel: a[0] === b[0] && a[1] === b[1] ? 0 : 15 };
  }

  // ---------- Celular do motorista ----------
  const G = { carga: null, saida: null, rota: "", relogio: null, vigia: null, trava: null, ultimo: null, mandado: null, enviando: false, erro: "", sim: false, simIni: 0, em: null, falta: "" };
  const K = () => "gps_v1:" + eu().id, KF = () => "gps_fila_v1:" + eu().id, KA = () => "gps_aceite_v2:" + eu().id; // KA: quando a pessoa leu o aviso neste celular (vale para as próximas saídas)
  const aceitou = () => !!ler(KA(), null);
  const IPHONE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const estado = () => ler(K(), {}); // { carga, sim, fim: { cargaId: hora } }
  const vencida = () => Date.now() > new Date(G.saida).getTime() + HORAS * 3600e3;
  async function travar() { try { if (!G.trava || G.trava.released) G.trava = await navigator.wakeLock?.request("screen"); } catch {} }
  function desligar() {
    if (G.vigia != null) navigator.geolocation?.clearWatch(G.vigia); clearInterval(G.relogio);
    G.trava?.release?.().catch(() => {}); Object.assign(G, { vigia: null, relogio: null, trava: null, ultimo: null, mandado: null, sim: false });
  }
  function ligar(sim) {
    desligar(); G.sim = !!sim; G.erro = G.falta = ""; travar();
    if (sim) { G.simIni = Date.now(); rotasSim().then(r => { G.pts = r[G.rota] || Object.values(r)[0]; bater(); }).catch(() => { G.erro = "Não baixou o percurso simulado."; pintarCartao(); }); }
    else if (!navigator.geolocation) G.erro = "Este celular não informa a localização.";
    else G.vigia = navigator.geolocation.watchPosition(p => { G.erro = G.falta = ""; const primeiro = !G.ultimo;
        G.ultimo = { lat: p.coords.latitude, lng: p.coords.longitude, prec: Math.round(p.coords.accuracy), vel: p.coords.speed, em: Date.now() }; if (primeiro) bater(); },
      e => { G.falta = e.code === 1 ? "bloqueada" : e.code === 2 ? "desligada" : "";
        G.erro = e.code === 1 ? "A localização está bloqueada." : e.code === 2 ? "O celular não está informando a localização." : "Procurando o sinal do GPS…"; pintarCartao(); },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 60000 });
    G.relogio = setInterval(bater, (sim ? 10 : SEG_ENVIO) * 1000);
  }
  function bater() { // decide se vale guardar um ponto e tenta enviar
    if (!eu() || !G.carga) return desligar();
    if (vencida()) { desligar(); return pintarCartao(); }
    if (G.sim && G.pts) { const s = (Date.now() - G.simIni) / 1000; G.ultimo = { ...pontoSim(G.pts, s), prec: 10, em: Date.now(), sim: true }; }
    const u = G.ultimo, m = G.mandado;
    if (u && u.prec <= 1000 && !(m && u.em === m.em) && (!m || metros(m, u) >= Math.max(METROS, u.prec / 2) || (Date.now() - m.guardado) / 1000 >= SEG_PARADO - 5)) {
      let f = ler(KF(), []); f.push({ carga: G.carga, em: new Date(u.em).toISOString(), lat: +u.lat.toFixed(6), lng: +u.lng.toFixed(6), prec: u.prec, vel: u.vel == null ? null : +u.vel.toFixed(1), ...(u.sim ? { sim: true } : {}) });
      if (f.length > 800) f = f.filter((_, i) => i % 2 || i > f.length - 50); // muito tempo sem sinal: afina o rastro antigo
      guardar(KF(), f); G.mandado = { ...u, guardado: Date.now() };
    }
    if (u) vigiarParada(u);
    enviar();
  }
  // Há quanto tempo o veículo está no mesmo lugar (100 m): quem decide se pergunta o motivo é a tela da rota (CONFIG.tempos)
  function vigiarParada(u) {
    const e = estado(); let a = e.lugar; if (u.prec > 300) return;
    if (!a || a.carga !== G.carga || metros(a, u) > Math.max(100, Math.min(u.prec, 200))) { a = e.lugar = { carga: G.carga, lat: u.lat, lng: u.lng, desde: u.em }; guardar(K(), e); }
    dispatchEvent(new CustomEvent("gps-parado", { detail: { carga: G.carga, desde: a.desde } }));
  }
  async function enviar() {
    if (G.enviando || !eu() || !navigator.onLine) return pintarCartao();
    G.enviando = true;
    try {
      for (const id of Object.keys(estado().encerrar || {})) { // "Cheguei na empresa" tocado sem sinal
        await mandarPontos(Number(id));
        const { error } = await comPrazo(sb.rpc("posicao_encerrar", { p_carga: Number(id), p_em: estado().encerrar[id] }), 15000);
        if (error && !error.code) throw error;
        const e = estado(); delete e.encerrar[id]; guardar(K(), e);
      }
      for (const c of new Set(ler(KF(), []).map(p => p.carga))) await mandarPontos(c);
    } catch (e) { console.warn("gps", e); }
    G.enviando = false; pintarCartao();
  }
  async function mandarPontos(c) {
    const lote = ler(KF(), []).filter(p => p.carga === c); if (!lote.length) return;
    const { data, error } = await comPrazo(sb.rpc("posicao_enviar", { p_carga: c, p_pontos: lote.map(({ carga, ...p }) => p) }), 15000);
    if (error) throw error;
    if (data?.aguarde) return; // a saída ainda está na fila do celular
    const foi = new Set(lote.map(p => p.em)); guardar(KF(), ler(KF(), []).filter(p => p.carga !== c || !foi.has(p.em)));
    G.em = Date.now();
    if (data && !data.ligado && c === G.carga) { const e = estado(); (e.fim ||= {})[c] ||= new Date().toISOString(); guardar(K(), e); desligar(); }
  }
  const COMO = { bloqueada: IPHONE ? "No iPhone: toque no ícone ao lado do endereço, depois nos ajustes do site, e ponha Localização em Permitir. Se não aparecer, veja em Ajustes, Privacidade, Serviços de Localização." : "Toque no ícone ao lado do endereço do site, depois em Permissões, e permita a Localização.",
    desligada: "Confira se a Localização (GPS) está ligada nos ajustes rápidos do celular." };
  function pintarCartao() {
    const d = $("#gps-cartao"); if (!d || !eu()) return;
    const e = estado(), ligado = G.relogio != null, fila = ler(KF(), []).length;
    if (e.fim?.[G.carga] || vencida()) { d.innerHTML = `<p class="pequeno">Localização <b>desligada</b>: rota encerrada.${fila ? " Faltam posições para enviar; elas vão quando houver sinal." : ""}</p>`; return; }
    d.className = "cartao"; const fim = CONFIG.etapas ? "" : `<button class="bt sec" id="gps-fim">Cheguei na empresa (desligar)</button>`; // com as etapas, a chegada é um botão da rota
    if (!ligado && !aceitou()) { d.innerHTML = `<h3 style="margin-top:0">Localização durante a rota</h3>
      <p class="pequeno">Se você ligar, a empresa vê no mapa onde o <b>veículo</b> está, para organizar as entregas. Vale só entre a saída da empresa e o toque em <b>Cheguei na empresa</b> (ou no máximo ${HORAS} horas). As posições são apagadas em até 24 horas.${CONFIG.tempos ? " Fica guardado por mais tempo só um resumo de onde e por quanto tempo o veículo ficou parado, para conferir com as paradas que você registra." : ""} Este aviso aparece só na primeira vez: nas próximas saídas, a localização liga sozinha neste celular. As entregas funcionam do mesmo jeito se você não ligar.</p>
      <div class="fila"><button class="bt" id="gps-liga">Entendi, ligar localização</button>${treino ? `<button class="bt sec" id="gps-sim">Treino: fingir que estou rodando</button>` : ""}</div>`;
    } else if (G.falta) { d.innerHTML = `<p style="margin-top:0"><b class="erro">${esc(G.erro)}</b> A empresa não está vendo o veículo no mapa.</p><p class="pequeno">${COMO[G.falta]}</p>
      <div class="fila"><button class="bt" id="gps-denovo">Já liguei, conferir de novo</button>${fim}</div>`;
    } else { d.innerHTML = `<p style="margin-top:0">${G.erro ? `<b>${esc(G.erro)}</b>` : `<b>Localização ligada${G.sim ? " (percurso de treino)" : ""}.</b> ${G.em ? "Última enviada às " + new Date(G.em).toLocaleTimeString("pt-BR") + "." : "Procurando o sinal do GPS…"}`}${!navigator.onLine ? ` <b>Sem internet:</b> ${fila} posição(ões) guardada(s).` : ""}</p>
      <p class="pequeno">Deixe esta tela aberta e o celular no carregador. Com a tela apagada ou outro app na frente, o celular para de informar a posição; ela volta quando você abrir aqui.</p>
      ${fim}
      <p class="pequeno" style="margin-bottom:0"><button class="link" id="gps-recusa">Não ligar mais sozinho neste celular</button>${treino && !G.sim ? ` · <button class="link" id="gps-sim">Treino: fingir que estou rodando</button>` : ""}</p>`; }
    const aceitar = sim => { if (!aceitou()) guardar(KA(), new Date().toISOString()); const x = estado(); x.carga = G.carga; x.sim = sim; guardar(K(), x); ligar(sim); pintarCartao(); };
    $("#gps-denovo")?.addEventListener("click", () => { ligar(false); pintarCartao(); });
    $("#gps-recusa")?.addEventListener("click", () => { try { localStorage.removeItem(KA()); } catch {} desligar(); pintarCartao(); toast("Localização desligada. O aviso volta a aparecer em cada saída."); });
    $("#gps-liga")?.addEventListener("click", () => aceitar(false));
    $("#gps-sim")?.addEventListener("click", () => aceitar(true));
    $("#gps-fim")?.addEventListener("click", () => { if (!confirm("Encerrar a rota e desligar a localização?")) return; encerrar(G.carga); toast("Localização desligada."); });
  }
  function encerrar(carga) { const x = estado(), t = new Date().toISOString(); (x.fim ||= {})[carga] = t; (x.encerrar ||= {})[carga] = t; guardar(K(), x); if (G.carga === carga) desligar(); enviar(); }
  function motorista({ carga, saida, rota }) { // chamado sempre que a tela da rota é desenhada
    const d = document.createElement("div"); d.id = "gps-cartao"; $("#paradas")?.before(d);
    const passou = estado().fim?.[carga] || Date.now() > new Date(saida).getTime() + HORAS * 3600e3;
    if (G.relogio != null && carga !== G.carga && passou) { d.innerHTML = `<p class="pequeno">Localização <b>desligada</b> nesta rota, que já foi encerrada.</p>`; d.id = ""; return; } // só olhou uma rota antiga: a de hoje segue ligada
    if (G.carga !== carga) desligar();
    Object.assign(G, { carga, saida, rota });
    const e = estado(); // já leu o aviso neste celular: liga sozinho a cada saída, e religa se a tela recarregar no meio da rota
    if (G.relogio == null && aceitou() && !e.fim?.[carga] && !vencida()) ligar(e.carga === carga && e.sim);
    pintarCartao(); if (ler(KF(), []).length || Object.keys(e.encerrar || {}).length) enviar();
  }
  addEventListener("online", () => { if (eu()?.papel === "motorista") enviar(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden || G.relogio == null) return; if (G.falta) { ligar(false); pintarCartao(); } else { travar(); bater(); } }); // voltou dos ajustes do celular: confere de novo
  navigator.permissions?.query({ name: "geolocation" }).then(p => p.onchange = () => { if (eu()?.papel === "motorista" && G.relogio != null && !G.sim) { ligar(false); pintarCartao(); } }).catch(() => {});
  // sem carga aberta na tela (ou depois de encerrar), ainda termina de mandar o que ficou guardado
  setInterval(() => { if (eu()?.papel === "motorista" && G.relogio == null && (ler(KF(), []).length || Object.keys(estado().encerrar || {}).length)) enviar(); }, 60000);

  // ---------- TV do mapa ----------
  const FALHA = { nao_entregue: "Não entregue", parcial: "Entregou só uma parte", retornar: "Vai tentar de novo" };
  const M = { mapa: null, base: null, marc: new Map(), dados: null, erro: false, mexeu: 0, chave: "", dif: 0, trava: null };
  // Três letras da placa; se duas placas da frota começam igual, entram os dois últimos números (BTZ 39 e BTZ 24)
  function siglas(placas) {
    const l = [...new Set(placas)], s = {}, conta = (f, p) => l.filter(q => f(q) === f(p)).length, a = p => p.slice(0, 3), b = p => p.slice(0, 3) + " " + p.slice(-2);
    for (const p of l) s[p] = conta(a, p) === 1 ? a(p) : conta(b, p) === 1 ? b(p) : p;
    return s;
  }
  const linha = v => { const o = []; let x = 0, y = 0; for (let i = 0; i < v.length; i += 2) o.push([(y += v[i + 1]) / 1e5, (x += v[i]) / 1e5]); return o; };
  const carregar = (tag, at) => new Promise((ok, no) => { const e = Object.assign(document.createElement(tag), at); e.onload = ok; e.onerror = () => no(new Error("Não carregou o mapa")); document.head.append(e); });
  async function tv() {
    M.mapa?.remove(); M.mapa = null; M.marc.clear(); M.chave = ""; M.falhas = null;
    if (!window.L) await Promise.all([carregar("link", { rel: "stylesheet", href: raiz + "mapa/leaflet.css" }), carregar("script", { src: raiz + "mapa/leaflet.js" })]);
    M.base ||= await baixar("mapa/mapa-base.json");
    if (!M.frota) { const { data } = await sb.from("veiculos").select("placa").eq("ativo", true); M.frota = (data || []).map(v => v.placa); }
    if (aba() !== "mapa") return;
    tela.innerHTML = `<section id="tvmapa"><div id="mapa" aria-label="Mapa da região"></div><aside><h1>Entregas na rua</h1><div id="mapa-l"></div><div id="mapa-f"></div><footer><span id="mapa-h"></span><span><button id="mapa-t">Ver todos</button> <button id="mapa-c">Tela cheia</button></span></footer></aside></section>`;
    const alto = () => $("#tvmapa")?.style.setProperty("--topo", $("#tvmapa").getBoundingClientRect().top + scrollY + "px"); alto();
    const m = M.mapa = L.map("mapa", { preferCanvas: true, zoomControl: false, zoomSnap: .25, minZoom: 7, maxZoom: 15, attributionControl: false }).setView([-23.05, -45.4], 9);
    L.control.attribution({ prefix: false, position: "bottomleft" }).addAttribution(esc(M.base.fonte)).addTo(m); L.control.zoom({ position: "bottomright" }).addTo(m);
    const p = { interactive: false }, vias = {};
    // o fundo é terra; o mar é o retângulo da região menos a terra (senão, fora do recorte do mapa pareceria mar)
    L.polygon([[[-22.12, -46.25], [-22.12, -43.98], [-26, -43.98], [-26, -46.25]], ...M.base.terra.map(linha)], { ...p, stroke: false, fillColor: "#16242e", fillOpacity: 1 }).addTo(m);
    L.polyline(M.base.divisas.map(linha), { ...p, color: "#8d827e", weight: 1.2, dashArray: "6 6" }).addTo(m);
    for (const [k, cor, w] of [["c", "#443c39", 1], ["b", "#5e5450", 1.4], ["a", "#94867f", 2.4]]) vias[k] = L.polyline(M.base.vias[k].map(linha), { ...p, color: cor, weight: w });
    const rot = L.layerGroup().addTo(m), rotulos = () => {
      const z = m.getZoom(); for (const [k, min] of [["c", 10.5], ["b", 0], ["a", 0]]) z >= min ? vias[k].addTo(m) : vias[k].remove();
      for (const k of ["c", "b", "a"]) if (m.hasLayer(vias[k])) vias[k].setStyle({ weight: { a: 2.4, b: 1.4, c: 1 }[k] * Math.max(1, (z - 7) / 2.5) });
      vias.a.bringToFront(); rot.clearLayers(); const caixas = [], cabe = (x, y, w, h) => { const c = [x - w / 2, y - h / 2, x + w / 2, y + h / 2]; if (caixas.some(o => c[0] < o[2] && c[2] > o[0] && c[1] < o[3] && c[3] > o[1])) return false; caixas.push(c); return true; };
      const b = m.getBounds().pad(.1), fs = parseFloat(getComputedStyle($("#mapa")).fontSize);
      for (const [n, x, y, pop] of M.base.cidades) { const ll = [y / 1e5, x / 1e5]; if (!b.contains(ll)) continue; const q = m.latLngToContainerPoint(ll); // maiores primeiro; só escreve onde cabe
        if (cabe(q.x, q.y, n.length * fs * .6 + 12, fs * 1.6)) L.marker(ll, { ...p, icon: L.divIcon({ className: "cid" + (pop > 9e4 ? " g" : ""), html: `<span>${esc(n)}</span>`, iconSize: [0, 0] }), zIndexOffset: -900 }).addTo(rot); }
      for (const [n, x, y] of M.base.rodovias) { const ll = [y / 1e5, x / 1e5]; if (!b.contains(ll)) continue; const q = m.latLngToContainerPoint(ll);
        if (cabe(q.x, q.y, n.length * fs * .55 + 10, fs * 1.4)) L.marker(ll, { ...p, icon: L.divIcon({ className: "rod", html: `<span>${esc(n)}</span>`, iconSize: [0, 0] }), zIndexOffset: -950 }).addTo(rot); }
    };
    rotulos(); m.on("moveend", rotulos); m.on("zoomend", pintar);
    M.rastros = L.layerGroup().addTo(m);
    for (const ev of ["pointerdown", "wheel"]) $("#mapa").addEventListener(ev, () => M.mexeu = Date.now());
    $("#mapa-t").addEventListener("click", () => { M.mexeu = 0; M.chave = ""; pintar(); });
    $("#mapa-c").addEventListener("click", () => (document.fullscreenElement ? document.exitFullscreen() : $("#tvmapa").requestFullscreen?.())?.catch?.(() => {}));
    document.onfullscreenchange = () => setTimeout(() => { M.mapa?.invalidateSize(); M.chave = ""; pintar(); }, 200);
    manter(); await buscar();
  }
  async function manter() { try { if (!M.trava || M.trava.released) M.trava = await navigator.wakeLock?.request("screen"); } catch {} }
  async function buscar() {
    try { const { data, error } = await comPrazo(sb.rpc("posicoes_mapa"), 12000); if (error) throw error;
      M.dados = data; M.dif = new Date(data.agora) - Date.now(); M.erro = false;
      if (treino) await completarTreino(); } catch (e) { console.warn(e); M.erro = true; }
    pintar();
  }
  // Treino: só há um celular de verdade. Os outros veículos do treino andam sozinhos por estradas reais, marcados como simulados.
  async function completarTreino() {
    const r = await rotasSim(), nomes = Object.keys(r); let i = 0;
    for (const placa of [...M.frota].sort()) { const nome = treino.rotas?.[placa] || nomes[i++ % nomes.length], v = M.dados.veiculos.find(x => x.placa === placa);
      if (placa === treino.real || v?.pos) continue;
      const alvo = v || { placa, rota: nome, carga: "sim" + placa }; if (!v) M.dados.veiculos.push(alvo); alvo.simPts = r[nome] || r[nomes[0]]; alvo.simDif = 1700 * nomes.indexOf(nome); }
  }
  const cidadePerto = p => { let d = 1e9, n = ""; for (const [c, x, y] of M.base.cidades) { const k = metros(p, { lat: y / 1e5, lng: x / 1e5 }); if (k < d) { d = k; n = c; } } return d < 25000 ? "perto de " + n : "fora da região do mapa"; };
  function pintar() {
    const m = M.mapa; if (!m || aba() !== "mapa" || !$("#mapa-l")) return;
    const agora = Date.now() + M.dif, vs = (M.dados?.veiculos || []).map(v => {
      if (!v.simPts) return v; const s = agora / 1000 + v.simDif / VEL_SIM, q = pontoSim(v.simPts, s);
      return { ...v, pos: { ...q, em: agora, sim: true }, rastro: Array.from({ length: 25 }, (_, i) => { const o = pontoSim(v.simPts, s - (24 - i) * 12); return [o.lat, o.lng]; }) };
    }), sg = siglas([...(M.frota || []), ...vs.map(v => v.placa)].filter(Boolean)), nome = v => sg[v.placa] || "S/ placa";
    for (const v of vs) { const min = v.pos ? (agora - new Date(v.pos.em)) / 60000 : null; v.min = min;
      v.st = !v.pos ? "sem" : min > MIN_SEM_SINAL ? "velho" : "ok"; }
    M.rastros.clearLayers(); const vivos = new Set(), usados = [];
    for (const v of vs.filter(v => v.pos)) {
      vivos.add(v.carga); const ll = [v.pos.lat, v.pos.lng];
      if (v.rastro?.length > 1) L.polyline(v.rastro, { interactive: false, color: v.st === "ok" ? "#ffc83d" : "#8d827e", weight: 4, opacity: .55 }).addTo(M.rastros);
      const q = m.latLngToContainerPoint(ll), fs = parseFloat(getComputedStyle($("#mapa")).fontSize); let n = 0; while (usados.some(u => Math.abs(u[0] - q.x) < fs * 5 && Math.abs(u[1] - (q.y - n * fs * 2.3)) < fs * 2.2)) n++; usados.push([q.x, q.y - n * fs * 2.3]); // etiquetas empilham quando os veículos estão juntos
      const html = `<i></i><b style="margin-bottom:${n * 2.3}em">${esc(nome(v))}</b>`, cls = `vei ${v.st}`; let k = M.marc.get(v.carga);
      if (!k) { k = L.marker(ll, { interactive: false, icon: L.divIcon({ className: cls, html, iconSize: [0, 0] }) }).addTo(m); k._h = html + cls; M.marc.set(v.carga, k); }
      k.setLatLng(ll); if (k._h !== html + cls) { k.setIcon(L.divIcon({ className: cls, html, iconSize: [0, 0] })); k._h = html + cls; }
    }
    for (const [c, k] of M.marc) if (!vivos.has(c)) { k.remove(); M.marc.delete(c); }
    // entregas que não deram certo: número no mapa (onde foi marcada) igual ao da lista; sem localização, só na lista
    const fal = M.dados?.falhas || [], chaveF = JSON.stringify(fal);
    if (chaveF !== M.chaveF || !M.falhas) { M.chaveF = chaveF; M.falhas?.remove(); M.falhas = L.layerGroup().addTo(m);
      fal.forEach((f, i) => { if (f.lat != null) L.marker([f.lat, f.lng], { interactive: false, zIndexOffset: 500, icon: L.divIcon({ className: "fal " + f.status, html: `<b>${i + 1}</b>`, iconSize: [0, 0] }) }).addTo(M.falhas); }); }
    const ordem = { ok: 0, velho: 1, sem: 2 };
    $("#mapa-l").innerHTML = vs.sort((a, b) => ordem[a.st] - ordem[b.st] || a.placa.localeCompare(b.placa)).map(v => `<div class="vl ${v.st}"><b>${esc(nome(v))}</b><span>${esc(v.rota || "Sem rota")}${v.paradas ? `<em>${v.paradas - v.abertas} de ${v.paradas} paradas</em>` : ""}<small>${!v.pos ? (v.gps ? "esperando a primeira posição" : "localização não ligada no celular") : v.st === "velho" ? `sem sinal desde ${hora(v.pos.em)}, ${cidadePerto(v.pos)}` : cidadePerto(v.pos)}${v.pos?.sim ? " · simulado" : ""}</small></span></div>`).join("") || `<p class="nada">${M.dados ? "Nenhum veículo na rua agora." : "Buscando…"}</p>`;
    $("#mapa-f").innerHTML = fal.length ? `<h2>Não deram certo (${fal.length})</h2>` + fal.map((f, i) => `<div class="vl falha ${f.status}"><b>${i + 1}</b><span>${esc(f.cliente)}<em>${f.cidade ? esc(f.cidade) + " · " : ""}${FALHA[f.status]}${f.motivo ? ": " + esc(f.motivo) : ""}</em><small>${f.em ? hora(f.em) + " · " : ""}${esc(sg[f.placa] || f.placa.slice(0, 3) || "S/ placa")}${f.lat == null ? " · sem localização" : ""}</small></span></div>`).join("") : "";
    $("#mapa-h").innerHTML = `${hora(agora)}${M.erro ? ` · <b class="erro">Sem conexão. Posições antigas.</b>` : ""}`;
    const pts = [...vs.filter(v => v.pos).map(v => [v.pos.lat, v.pos.lng]), ...fal.filter(f => f.lat != null).map(f => [f.lat, f.lng])], chave = [...vivos].join() + fal.length;
    if (pts.length && Date.now() - M.mexeu > 120000 && (chave !== M.chave || !pts.every(p => m.getBounds().pad(-.03).contains(p)))) { M.chave = chave; m.fitBounds(pts, { padding: [70, 70], maxZoom: 12, animate: false }); }
  }
  setInterval(() => { if (eu() && aba() === "mapa" && !document.hidden) buscar(); }, SEG_TV * 1000);
  setInterval(() => { if (eu() && aba() === "mapa" && !document.hidden && treino) pintar(); }, 3000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && eu() && aba() === "mapa") { manter(); buscar(); } });
  const posicaoSim = () => G.sim && G.ultimo ? { lat: G.ultimo.lat, lng: G.ultimo.lng } : null; // treino: a marcação sai de onde o veículo simulado está
  return { motorista, encerrar, tv, siglas, desligar, posicaoSim };
};
