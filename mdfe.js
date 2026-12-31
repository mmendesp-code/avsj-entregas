// Notas para o MDF-e: separa os XMLs de uma carga em um ZIP por estado de entrega.
// Só prepara arquivo, no próprio navegador: não emite, não assina, não fala com a Sefaz nem com o emissor, e não grava nada.
// Liga com `mdfe` em CONFIG. Só notas da Avícola: as da Santa Massa são de outro CNPJ e ficam de fora até a contadora orientar.
{
const EMPRESA = 1, soDig = v => String(v ?? "").replace(/\D/g, ""), semZero = v => soDig(v).replace(/^0+/, "");
const TAB = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ n >>> 1 : n >>> 1; return n >>> 0; });
const crc32 = u => { let c = 0xFFFFFFFF; for (const b of u) c = TAB[(c ^ b) & 255] ^ c >>> 8; return (c ^ 0xFFFFFFFF) >>> 0; };

// ZIP sem compressão: os XMLs saem byte a byte iguais aos que entraram, para não quebrar a assinatura da nota
function criarZip(arquivos, quando = new Date()) {
  const enc = new TextEncoder(), partes = [], indice = []; let pos = 0;
  const hora = quando.getHours() << 11 | quando.getMinutes() << 5 | quando.getSeconds() >> 1, dia = quando.getFullYear() - 1980 << 9 | quando.getMonth() + 1 << 5 | quando.getDate();
  for (const a of arquivos) {
    const nome = enc.encode(a.nome), crc = crc32(a.bytes), n = a.bytes.length;
    const campos = v => { v.setUint16(0, 20, true); v.setUint16(2, 0x0800, true); v.setUint16(4, 0, true); v.setUint16(6, hora, true); v.setUint16(8, dia, true); v.setUint32(10, crc, true); v.setUint32(14, n, true); v.setUint32(18, n, true); v.setUint16(22, nome.length, true); };
    const l = new Uint8Array(30), c = new Uint8Array(46), lv = new DataView(l.buffer), cv = new DataView(c.buffer);
    lv.setUint32(0, 0x04034b50, true); campos(new DataView(l.buffer, 4));
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); campos(new DataView(c.buffer, 6)); cv.setUint32(42, pos, true);
    partes.push(l, nome, a.bytes); indice.push(c, nome); pos += 30 + nome.length + n;
  }
  const tam = indice.reduce((t, x) => t + x.length, 0), f = new Uint8Array(22), v = new DataView(f.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, arquivos.length, true); v.setUint16(10, arquivos.length, true); v.setUint32(12, tam, true); v.setUint32(16, pos, true);
  return new Blob([...partes, ...indice, f], { type: "application/zip" });
}

const mesmaNota = (e, n) => e.chave_nfe ? e.chave_nfe === n.chave : semZero(e.nota_k2) === semZero(n.nNF);
// Casa as notas da carga com os XMLs lidos e devolve um grupo por estado. Grupo com pendência não vira ZIP: manifesto faltando nota é pior que manifesto atrasado.
function separar({ entregas, notas, cnpj, placa, exemplo }) {
  const grupos = new Map(), g = uf => grupos.get(uf) || grupos.set(uf, { uf, notas: [], falta: [] }).get(uf);
  const daSerie = notas.filter(n => cnpj ? n.emitCnpj === cnpj : false), usadas = new Set();
  for (const e of entregas.filter(e => e.empresa_id === EMPRESA)) {
    const uf = (e.clientes?.uf || "").toUpperCase(), dizer = m => g(uf || "?").falta.push({ e, motivo: m });
    if (!e.nota_k2) { dizer("ainda sem nota"); continue; }
    const achadas = daSerie.filter(n => mesmaNota(e, n)), chaves = new Set(achadas.map(n => n.chave));
    if (!achadas.length) { dizer("falta o XML"); continue; }
    if (chaves.size > 1) { dizer("há dois XMLs diferentes com este número"); continue; }
    const n = achadas[0], doc = soDig(e.clientes?.cnpj);
    if (n.tpNF === "0") { dizer("o XML é de nota de entrada"); continue; }
    if (!exemplo && !n.protocolo) { dizer("o XML não traz a autorização da Sefaz"); continue; }
    if (doc && n.destDoc && doc !== n.destDoc) { dizer("o XML é de outro cliente"); continue; }
    if (!n.uf) { dizer("o XML não diz o estado de entrega"); continue; }
    if (usadas.has(n.chave)) continue; // a mesma nota em duas linhas da carga entra uma vez só
    usadas.add(n.chave); g(n.uf.toUpperCase()).notas.push({ ...n, outraPlaca: placa && n.placa && n.placa.toUpperCase().replace(/[^A-Z0-9]/g, "") !== placa ? n.placa : "" });
  }
  // Nota que não se sabe para que estado vai segura todos os grupos
  const semUf = grupos.get("?")?.falta || [];
  return { grupos: [...grupos.values()].filter(x => x.uf !== "?").sort((a, b) => a.uf.localeCompare(b.uf)), semUf,
    fora: entregas.filter(e => e.empresa_id !== EMPRESA), sobraram: new Set(notas.filter(n => !usadas.has(n.chave)).map(n => n.chave)).size };
}

window.criarMdfe = ({ esc, toast, num, lerNFe, abrirZip, treino }) => {
  const lidos = new Map(); // por carga; some ao recarregar a página
  const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
  const nomeArq = (carga, uf, ex) => `${ex ? "EXEMPLO_" : ""}MDFe_${carga.data}_${carga.placa || "SEM-PLACA"}_carga${carga.id}_${uf}.zip`;
  async function ler(arquivos) {
    const notas = [], erros = []; let ignorados = 0;
    for (const f of arquivos) {
      let l = []; try { l = /\.zip$/i.test(f.name) ? await abrirZip(f) : [{ nome: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }]; } catch (e) { erros.push(e.message); }
      for (const x of l) try {
        const texto = new TextDecoder().decode(x.bytes), n = lerNFe(texto, x.nome);
        const prot = new DOMParser().parseFromString(texto, "application/xml").getElementsByTagNameNS("*", "infProt")[0];
        notas.push({ ...n, bytes: x.bytes, protocolo: prot?.getElementsByTagNameNS("*", "cStat")[0]?.textContent.trim() === "100" });
      } catch { ignorados++; }
    }
    return { notas, erros, ignorados };
  }
  // Só no treino: XML inventado a partir da carga, sem assinatura e com chave inválida. Nenhum emissor aceita.
  function exemplos(entregas, cnpj) {
    return entregas.filter(e => e.empresa_id === EMPRESA && e.nota_k2).map((e, i) => {
      const c = e.clientes || {}, chave = e.chave_nfe || "99" + String(e.id).padStart(42, "0");
      const t = `<?xml version="1.0" encoding="UTF-8"?><!-- EXEMPLO DE TREINO, SEM VALOR FISCAL --><nfeProc><NFe><infNFe Id="NFe${chave}"><ide><nNF>${esc(e.nota_k2)}</nNF><tpNF>1</tpNF><tpAmb>2</tpAmb></ide><emit><CNPJ>${cnpj}</CNPJ><xNome>TREINO SEM VALOR FISCAL</xNome></emit><dest><CNPJ>${soDig(c.cnpj)}</CNPJ><xNome>${esc(c.nome)}</xNome><enderDest><xMun>${esc(c.cidade)}</xMun><UF>${esc(c.uf)}</UF></enderDest></dest><total><ICMSTot><vNF>${Number(e.valor || 0)}</vNF></ICMSTot></total><transp><vol><qVol>1</qVol><pesoB>${Number(e.peso_calc_kg || 0)}</pesoB></vol></transp></infNFe></NFe></nfeProc>`;
      return { ...lerNFe(t, "exemplo" + i), bytes: new TextEncoder().encode(t), protocolo: false };
    });
  }
  function pintar(caixa, carga, entregas, cnpj, motorista) {
    if (!caixa) return;
    const q = x => caixa.querySelector(x); // só dentro do quadro: a tela pode ter mudado enquanto os arquivos eram lidos
    const st = lidos.get(carga.id), minhas = entregas.filter(e => e.empresa_id === EMPRESA);
    const r = st && separar({ entregas, notas: st.notas, cnpj, placa: carga.placa, exemplo: st.exemplo });
    const linhaFalta = x => `<li><b>${x.e.nota_k2 ? "NF " + esc(x.e.nota_k2) : "Pedido " + esc(x.e.pedido_k2 || x.e.velis_pedido_id || x.e.id)}</b>, ${esc(x.e.clientes?.nome || "")}: ${esc(x.motivo)}</li>`;
    const grupo = x => { const preso = x.falta.length + r.semUf.length, s = k => x.notas.reduce((t, n) => t + Number(n[k] || 0), 0), pl = x.notas.filter(n => n.outraPlaca);
      const cid = [...new Set(x.notas.map(n => n.cidade).filter(Boolean))].sort();
      return `<div class="cartao" data-uf="${esc(x.uf)}"><h3 style="margin-top:0">Manifesto de ${esc(x.uf)}: ${plural(x.notas.length, "nota", "notas")}</h3>
        ${x.notas.length ? `<p class="pequeno">Para conferir no emissor: peso bruto ${num(s("peso"), 1)} kg${x.notas.some(n => !n.peso) ? ` (${plural(x.notas.filter(n => !n.peso).length, "nota sem peso", "notas sem peso")} no XML)` : ""}, valor ${s("valor").toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}, entrega em ${esc(cid.join(", "))}.</p>` : ""}
        ${pl.length ? `<p class="alerta">Placa diferente da carga: ${pl.map(n => `NF ${esc(n.nNF)} (${esc(n.outraPlaca)})`).join(", ")}.</p>` : ""}
        ${x.falta.length ? `<p class="alerta"><b>Falta resolver antes de baixar:</b></p><ul class="travas">${x.falta.map(linhaFalta).join("")}</ul>` : ""}
        <button class="bt" data-baixa="${esc(x.uf)}" ${preso || !x.notas.length ? "disabled" : ""}>Baixar notas de ${esc(x.uf)} (ZIP)</button></div>`; };
    caixa.innerHTML = `<h2>Notas para o manifesto (MDF-e)</h2>
      <p class="pequeno"><b>O app não emite o manifesto.</b> Ele separa as notas desta carga em um arquivo por estado de entrega. Depois, uma pessoa importa no emissor, confere e emite, com o caminhão carregado e antes de sair.</p>
      ${!cnpj ? `<p class="alerta">O CNPJ da Avícola não está no cadastro de empresas: sem ele não dá para separar as notas com segurança.</p>` : ""}
      ${carga.saiu_em ? `<p class="alerta">Esta carga já saiu da empresa. O manifesto precisa ser emitido antes da saída.</p>` : ""}
      ${!carga.placa || !motorista ? `<p class="alerta">Escolha ${[!carga.placa && "o veículo", !motorista && "o motorista"].filter(Boolean).join(" e ")}: o manifesto pede os dois.</p>` : ""}
      ${!minhas.length ? `<p class="vazio">Esta carga não tem nota da Avícola.</p>` : `<div class="cartao"><label for="md-arq">XMLs das notas (ZIP do Kapty ou arquivos XML)</label><input id="md-arq" type="file" accept=".xml,.zip" multiple>
        <p class="pequeno">Pode enviar o ZIP do dia inteiro: o app só usa as notas desta carga. Os arquivos não saem deste computador.</p>
        ${treino ? `<button class="bt sec" id="md-ex">Usar notas de exemplo</button>` : ""}<p id="md-msg" role="status">${st ? `${plural(new Set(st.notas.map(n => n.chave)).size, "nota lida", "notas lidas")}${r.sobraram ? `, ${r.sobraram} fora desta carga` : ""}${st.ignorados ? `, ${plural(st.ignorados, "arquivo ignorado", "arquivos ignorados")} por não ser nota` : ""}.${st.exemplo ? " <b>São exemplos, sem valor fiscal: o emissor não aceita.</b>" : ""}` : ""}</p>
        ${st?.erros.map(e => `<p class="erro">${esc(e)}</p>`).join("") || ""}</div>`}
      ${r?.semUf.length ? `<p class="alerta"><b>Cliente sem estado no cadastro segura todos os arquivos:</b></p><ul class="travas">${r.semUf.map(linhaFalta).join("")}</ul>` : ""}
      ${r ? r.grupos.map(grupo).join("") : ""}
      ${(k => k ? `<p class="alerta">${plural(k, "nota da Santa Massa fica", "notas da Santa Massa ficam")} de fora: são de outro CNPJ. Falta a contadora dizer quem emite o manifesto delas.</p>` : "")(entregas.length - minhas.length)}`;
    const refazer = v => { lidos.set(carga.id, v); pintar(caixa, carga, entregas, cnpj, motorista); };
    q("#md-arq")?.addEventListener("change", async e => { const f = [...e.target.files]; if (!f.length) return; q("#md-msg").textContent = "Lendo…"; refazer(await ler(f)); });
    q("#md-ex")?.addEventListener("click", () => refazer({ notas: exemplos(entregas, cnpj), erros: [], ignorados: 0, exemplo: true }));
    caixa.querySelectorAll("[data-baixa]").forEach(b => b.addEventListener("click", () => {
      const x = r.grupos.find(k => k.uf === b.dataset.baixa), a = document.createElement("a");
      a.href = URL.createObjectURL(criarZip(x.notas.map(n => ({ nome: `${st.exemplo ? "EXEMPLO-" : ""}${n.chave}-nfe.xml`, bytes: n.bytes })))); a.download = nomeArq(carga, x.uf, st.exemplo); a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000); toast(`Arquivo de ${x.uf} baixado. Falta emitir o manifesto no emissor.`, 6000); }));
  }
  return { pintar, separar, criarZip };
};
}
