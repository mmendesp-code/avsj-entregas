# Entregas Avícola (piloto)

App web para as entregas da Avícola São José e da Santa Massa.

- **Motorista:** vê a rota do dia e marca cada parada como Entregue, Não entregue (motivo e foto) ou Parcial. Funciona sem sinal: a marcação fica guardada no celular e é enviada depois.
- **Vendedor:** recebe o aviso de não entrega dos próprios clientes e registra o que fez.
- **Gestores e logística:** painel por viagem, empresa, UF e cidade; carga montada pelos pedidos do Velis e pelas notas da Santa Massa, com a importação de XML de NF-e como reserva; cadastro de pessoas.
- **Custos (só gestor):** km, consumo e gasto por veículo, lidos das notas de entrada do posto e das autopeças (ZIP ou XML), e o pedágio, lido da fatura do Sem Parar (PDF). Tabelas em `supabase/migrations/`.

Os dados ficam no Supabase (projeto `avsj-operacao`, São Paulo), protegidos por regras de acesso por papel e empresa. A chave em `config.js` é a chave pública do Supabase, feita para ficar no navegador.

Nada é gravado no Velis.

`supabase.js` é a biblioteca @supabase/supabase-js 2.49.4 (licença MIT, ver `supabase-LICENSE.txt`).

`pdfjs/` é a biblioteca pdfjs-dist 6.5.438, versão legacy (licença Apache 2.0, ver `pdfjs/LICENSE.txt`), baixada só quando o gestor envia um PDF.
