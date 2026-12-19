# Entregas Avícola (piloto)

App web para as entregas da Avícola São José e da Santa Massa.

- **Motorista:** vê a rota do dia e marca cada parada como Entregue, Não entregue (motivo e foto) ou Parcial. Funciona sem sinal: a marcação fica guardada no celular e é enviada depois.
- **Vendedor:** recebe o aviso de não entrega dos próprios clientes e registra o que fez.
- **Gestores e logística:** painel por viagem, empresa, UF e cidade; importação dos XMLs das NF-e; cadastro de pessoas.

Os dados ficam no Supabase (projeto `avsj-operacao`, São Paulo), protegidos por regras de acesso por papel e empresa. A chave em `config.js` é a chave pública do Supabase, feita para ficar no navegador.

Nada é gravado no Velis.

`supabase.js` é a biblioteca @supabase/supabase-js 2.49.4 (licença MIT, ver `supabase-LICENSE.txt`).
