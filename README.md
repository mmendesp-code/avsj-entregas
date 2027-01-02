# Pesou, Partiu (entregas da Avícola, piloto)

App web para as entregas da Avícola São José e da Santa Massa.

- **Motorista:** vê a rota do dia e marca cada parada como Entregue, Não entregue (motivo e foto) ou Parcial. Com `fotoRecusa: true` em `CONFIG` (hoje só no treino), toda não entrega e toda recusa exigem foto, ou o porquê de não ter dado para tirar (`supabase/migrations/20261231_vendedor_recusa_foto.sql`). Com `semFotoRevisao: true` (hoje só no treino), o Painel do gerente lista as registradas sem foto, por pessoa, para revisar (`20261231_sem_foto_revisao.sql`). Funciona sem sinal: a marcação fica guardada no celular e é enviada depois.
- **Vendedor:** acompanha, no celular ou no monitor, as entregas dos próprios clientes e a rota inteira do motorista (das paradas dos outros, só cliente, cidade, ordem e situação). Os únicos registros dele são a retirada da mercadoria com o motorista, a entrega ao cliente e a recusa (motivo, foto e com quem ficou a mercadoria), feitos pelas funções `vendedor_*` do banco (`supabase/migrations/20261231_vendedor_retirada.sql` e `20261231_vendedor_recusa.sql`). Também funciona sem sinal e recebe o aviso de não entrega. Liga com `retirada: true` em `CONFIG` (hoje só no treino), depois de aplicada a migração.
- **Gestores e logística:** painel por viagem, empresa, UF e cidade; carga montada pelos pedidos do Velis e pelas notas da Santa Massa, que entram pela tela do portal, colada em Importar notas; cadastro de pessoas.
- **Custos (só gestor):** km, consumo e gasto por veículo, lidos das notas de entrada do posto e das autopeças (ZIP ou XML), e o pedágio, lido da fatura do Sem Parar (PDF). Tabelas em `supabase/migrations/`.

Os dados ficam no Supabase (projeto `avsj-operacao`, São Paulo), protegidos por regras de acesso por papel e empresa. A chave em `config.js` é a chave pública do Supabase, feita para ficar no navegador.

Nada é gravado no Velis.

`supabase.js` é a biblioteca @supabase/supabase-js 2.49.4 (licença MIT, ver `supabase-LICENSE.txt`).

`pdfjs/` é a biblioteca pdfjs-dist 6.5.438, versão legacy (licença Apache 2.0, ver `pdfjs/LICENSE.txt`), baixada só quando o gestor envia um PDF.

## Santa Massa e Avícola no mesmo fluxo

As duas empresas dividem carga, conferência, saída, entrega e volta; cada nota mostra a sigla (AVSJ ou SM). O pedido da Avícola entra pelo Velis. A Santa Massa entra pela tela do portal: em **Importar notas**, a gestão cola (Ctrl+A, Ctrl+C, Ctrl+V) as notas emitidas e os pedidos a faturar, e o app grava liberados, agendados e notas para a previsão de carga (`lerPortalSm`; sem valores). O portal tem verificação contra robôs, então ninguém lê por programa. Se o app não entender alguma linha, não grava nada. Cidade que o portal não mostra é perguntada uma vez e guardada em `sm_clientes`. Regra das 16h (`cargaSm`): o pedido que entra até as 16h sai na carga do dia seguinte; às 16h ele é faturado no portal e só aí vai para a TV e a separação. Lidas as notas do dia depois das 16h, o que sobrou em pedidos a faturar é da carga seguinte. O XML (ou o ZIP de notas) confirma depois e avisa se a quantidade for diferente. As caixas não passam na balança: vão para a TV do pátio e para a conferência da carga, com o peso bruto da caixa (`produtos_peso`, empresa 2). Precisa de `supabase/migrations/20270102_santa_massa_unificada.sql` e `20270102_santa_massa_portal.sql` nos dois bancos antes de publicar o `app.js`.

## Veículo sugerido em Montar carga

Ao marcar os pedidos, o app mostra o menor veículo ativo que comporta o peso pela `capacidade_kg`, fora os que estão na oficina ou em outra carga não fechada do mesmo dia. Com Santa Massa, respeita também cerca de 100 caixas na van, 220 no Bongo e, nos caminhões maiores, a proporção do Bongo pela capacidade em kg (`limiteCaixasSm`, estimativa). Só sugere: quem monta escolhe, ou deixa para o Romaneio. Não existe medida de volume para os outros produtos.

## Pode faturar em dois passos

1. **Liberar no K2:** pedidos sem item pesável entram assim que o app lê o Velis; os pesados, ao terminar a pesagem. Não espera a carga. Quem fatura digita no K2, aperta Liberar e marca "Liberado no K2" aqui (`faturar_liberado_k2`). Se quantidade, peso ou complemento mudar depois, o pedido volta com o aviso para acertar no K2.
2. **Gerar as notas no romaneio do K2:** liberados por carga, com placa e motorista, e a lista do que ainda falta liberar naquela carga.

Ninguém digita número de nota no app. O pedido conta como faturado quando o Velis mostra 103 (`entregas.faturado_em`, mantido por gatilho a partir de `pedidos_velis`): sai de Pode faturar, libera a trava "sem nota" da saída e permite entregar de novo. O número da nota só aparece se o XML for importado; até lá, vale o número do pedido. A leitura do Velis só acontece com alguma tela do app aberta, então pode demorar alguns minutos; se o caminhão precisar sair antes, a gestão libera. No treino, o botão "Treino: nota gerada" faz esse papel (`treino/banco/7-faturado.sql`). Nessa hora a entrega recebe também o valor e os itens com o peso real (`20270101_faturado_valor.sql`). Precisa de `supabase/migrations/20270101_faturado_sem_numero.sql` nos dois bancos antes de publicar o `app.js`.

Precisa de `supabase/migrations/20270101_liberado_k2.sql` nos dois bancos (operação e treino) antes de publicar o `app.js`. A migração só acrescenta: o app anterior continua funcionando com ela.

## Etapas da carga (só no treino)

Ligam com `etapas: true` em `CONFIG`, junto com `supabase/migrations/20261231_carga_saida_volta.sql`. As duas coisas precisam entrar juntas: com a migração aplicada, a saída só é registrada pela função `carga_sair`, e o app sem a chave recebe erro.

- **Conferir carga** (conferente; na falta dele, o motorista da carga; gestor e logística também podem): pelo total de cada produto na carga, porque a separação é por produto. Se o total mudar, a conferência daquele produto deixa de valer. Toda diferença fica em `carga_eventos` (`divergencia`), mesmo se corrigida. É às cegas: conferente e motorista contam sem ver a quantidade do pedido e só ficam sabendo se bateu (`privado.conferencia_cega()`; papel em `supabase/migrations/20261231_conferente.sql`).
- **Trava na saída:** pedido sem nota, Pix em aberto, falta, sobra, produto fora do pedido ou conferência incompleta. Só gestor e logística liberam, com motivo registrado; pendência nova trava de novo. Saída tocada sem internet é aceita e, se havia pendência, ela aparece no Romaneio.
- **Volta:** o motorista registra a chegada, o pátio confere o que voltou e a gestão decide: entregar de novo (cria nova tentativa em Montar carga, ligada à primeira por `reentrega_de`), devolver ou cancelar (vão para a lista "Notas para acertar"; o app não mexe no K2 nem no portal da Santa Massa). Na Santa Massa, a decisão é do responsável de lá: cancelar a nota ou entregar de novo com a mesma nota e prorrogar o boleto, que também vira lembrete nessa lista (`20270102_santa_massa_volta.sql`). A viagem só fecha quando toda nota tem destino.
- **Entrega parcial:** motivo e itens são obrigatórios. Depois de conferida na volta, a sobra retorna sozinha para Montar carga, menos em recusa, avaria ou temperatura, que esperam a gestão. O vendedor que retirou a mercadoria também registra o parcial (`supabase/migrations/20261231_parcial.sql`).

## Mapa dos entregadores (só no treino)

Liga com `mapa` em `CONFIG` (`mapa: { treino: { real: "<placa do celular de verdade>", rotas: { "<placa>": "<percurso>" } } }`). Sem isso, nem a aba nem o GPS aparecem.

- `mapa.js`: envio do GPS pelo celular do motorista e a TV do mapa. `supabase/sql/mapa_entregadores.sql`: tabelas e funções do banco (`mapa_treino.sql`, só no treino).
- `mapa/mapa-base.json`: mapa da região desenhado por nós, sem serviço externo. Dados © OpenStreetMap contributors, via Overture Maps (ODbL). `mapa/gerar/` refaz o arquivo (ext.py, ext2.py, build.py, rotas.py, nesta ordem).
- `mapa/leaflet.js`: Leaflet 1.9.4 (BSD-2, ver `mapa/leaflet-LICENSE.txt`).

## Tempo parado (só no treino)

Liga com `tempos: { perguntar: 15 }` em `CONFIG` (minutos parado sem registro até o app perguntar o motivo). O motorista toca em “Cheguei no cliente” e a marcação da entrega fecha o tempo; fora do cliente, “Outra parada” e “Voltei à rota”; almoço, “Saí para almoçar” e “Voltei do almoço”, sem obrigação. O GPS só confere. O gerente vê na aba “Tempo parado”.

- `supabase/sql/tempo_parado.sql`: tabelas e funções; rodar junto com `mapa_entregadores.sql`, logo depois. Depois de 24 h as posições são apagadas e fica só o resumo das paradas, por `privado.paradas_gps_dias()` dias (prazo provisório).
