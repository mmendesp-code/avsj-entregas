# Treino do app de entregas

Endereço: `/treino/`. Usa o mesmo `app.js` da operação, apontado para outro banco (projeto Supabase `avsj-treino`), com clientes, pedidos, placas e pessoas inventados. Não fala com Velis, K2 nem Santa Massa.

- Telas: `?como=gestor`, `tv`, `operador`, `conferente`, `motorista` ou `vendedor`. Cada uma guarda os próprios dados no navegador, separada das outras e do app da operação.
- Código de acesso: criado no primeiro uso, na própria página. Para trocar: `update privado.treino set codigo_em = null` no banco do treino.
- `treino_zerar('separacao' | 'entrega')` recria os dados e chama `treino_zerar_mapa()`, se existir.
- `banco/1-estrutura.sql` é a cópia da estrutura da operação em 31/12/2026; `banco/2-treino.sql` são os dados inventados e as funções do treino; `banco/3-vendedor.sql` é a vendedora fictícia; `banco/4-pedidos-reais.sql` são as funções do cenário com pedidos reais (os pedidos nunca entram neste repositório, que é público); `banco/5-etapas.sql` deixa as cargas já conferidas no atalho para a entrega (rodar depois de `supabase/migrations/20261231_carga_saida_volta.sql`); `banco/6-conferente.sql` cria o login do conferente (depois de `20261231_conferente.sql`). `banco/8-redes.sql` cria a rede fictícia e o botão "Chegarem pedidos de rede". Mudança de banco na operação precisa ser repetida no treino.
- `qrcode.js`: qrcode-generator 2.0.4, Kazuhiko Arase, licença MIT.
