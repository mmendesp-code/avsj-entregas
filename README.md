# Pesou, Partiu (entregas da Avícola, piloto)

App web para as entregas da Avícola São José e da Santa Massa.

- **Motorista:** vê a rota do dia e marca cada parada como Entregue, Não entregue (motivo e foto) ou Parcial. Funciona sem sinal: a marcação fica guardada no celular e é enviada depois.
- **Vendedor:** acompanha, no celular ou no monitor, as entregas dos próprios clientes e a rota inteira do motorista (das paradas dos outros, só cliente, cidade, ordem e situação). Os únicos registros dele são a retirada da mercadoria com o motorista, a entrega ao cliente e a recusa (motivo, foto e com quem ficou a mercadoria), feitos pelas funções `vendedor_*` do banco (`supabase/migrations/20261231_vendedor_retirada.sql` e `20261231_vendedor_recusa.sql`). Também funciona sem sinal e recebe o aviso de não entrega. Liga com `retirada: true` em `CONFIG` (hoje só no treino), depois de aplicada a migração.
- **Gestores e logística:** painel por viagem, empresa, UF e cidade; carga montada pelos pedidos do Velis e pelas notas da Santa Massa, com a importação de XML de NF-e como reserva; cadastro de pessoas.
- **Custos (só gestor):** km, consumo e gasto por veículo, lidos das notas de entrada do posto e das autopeças (ZIP ou XML), e o pedágio, lido da fatura do Sem Parar (PDF). Tabelas em `supabase/migrations/`.

Os dados ficam no Supabase (projeto `avsj-operacao`, São Paulo), protegidos por regras de acesso por papel e empresa. A chave em `config.js` é a chave pública do Supabase, feita para ficar no navegador.

Nada é gravado no Velis.

`supabase.js` é a biblioteca @supabase/supabase-js 2.49.4 (licença MIT, ver `supabase-LICENSE.txt`).

`pdfjs/` é a biblioteca pdfjs-dist 6.5.438, versão legacy (licença Apache 2.0, ver `pdfjs/LICENSE.txt`), baixada só quando o gestor envia um PDF.

## Mapa dos entregadores (só no treino)

Liga com `mapa` em `CONFIG` (`mapa: { treino: { real: "<placa do celular de verdade>", rotas: { "<placa>": "<percurso>" } } }`). Sem isso, nem a aba nem o GPS aparecem.

- `mapa.js`: envio do GPS pelo celular do motorista e a TV do mapa. `supabase/sql/mapa_entregadores.sql`: tabelas e funções do banco (`mapa_treino.sql`, só no treino).
- `mapa/mapa-base.json`: mapa da região desenhado por nós, sem serviço externo. Dados © OpenStreetMap contributors, via Overture Maps (ODbL). `mapa/gerar/` refaz o arquivo (ext.py, ext2.py, build.py, rotas.py, nesta ordem).
- `mapa/leaflet.js`: Leaflet 1.9.4 (BSD-2, ver `mapa/leaflet-LICENSE.txt`).
