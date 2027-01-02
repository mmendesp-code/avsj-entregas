-- Santa Massa no mesmo fluxo da Avícola, venha a nota do ZIP do portal (XML) ou da leitura do portal.
-- 1) um código só por produto (o da nota), para a separação e a conferência da carga não abrirem o mesmo produto em duas linhas;
-- 2) peso bruto da caixa também na nota que entra por XML (antes valia a descrição: 4 kg em vez de 5 no pão de alho de 400 g);
-- 3) a TV do pátio mostra também as notas que entraram por XML.
-- Peso bruto e códigos conferidos nos XMLs de 23 e 28/12/2026. Rodar nos dois bancos (operação e treino), antes de publicar o app.js.
create or replace function privado.sm_produtos() returns table (portal text, nota text, nome text, descricao text, bruto numeric)
 language sql immutable set search_path to '' as $$
  values ('T4', '0001', 'P. Alho Trd 400 g', 'PAO ALHO TRD 10B/400GR', 5::numeric), ('P4', '0002', 'P. Alho Pic 400 g', 'PAO ALHO PIC 10B/400GR', 5),
    ('B3', '0007', 'P. Alho Bol Trd 300 g', 'PAO ALHO BOL TRD 10B/300GR', 3.5), ('T2', '0011', 'P. Alho Trd 240 g', 'PAO ALHO TRD 10B/240GR', 2.866),
    ('PP', '0015', 'P. Pepperoni 240 g', 'PAO PEPPERONI 10B/240GR', 2.866), ('PU', '0025', 'Pururuca Tradicional 20x40 g', 'PURURUCA TRADICIONAL 20P/40GR', 0.85),
    ('PD', '0026', 'Pururuca Defumada 20x40 g', 'PURURUCA ALHO DEFUMADO 20P/40GR', 0.85), ('PL', '0028', 'Pururuca Limão 20x40 g', 'PURURUCA LIMAO 20P/40GR', 0.85),
    ('DB', '0032', 'P. Doce Bolinha 300 g', 'PAO DOCE BOLINHA 10B/300GR', 3.94), ('FP', '0043', 'Farofa Pic 20x200 g', 'FAROFA PIC 20P/200G', 4.34),
    ('FT', null, 'Farofa Trd 20x200 g', null, 4.34) $$;
revoke all on function privado.sm_produtos() from public, anon, authenticated;

-- O gatilho produtos_peso_aplicar acerta também o peso dos itens que já estão no app
insert into public.produtos_peso (empresa_id, codigo, peso_kg_unidade, descricao)
  select 2, nota, bruto, descricao from privado.sm_produtos() where nota is not null
  on conflict (empresa_id, codigo) do nothing;

create or replace function privado.itens_entrega_sm(p_nota text) returns jsonb
 language sql stable security definer set search_path to '' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('n', e.ord, 'codigo', coalesce(b.nota, e.i->>'codigo'), 'descricao', coalesce(b.descricao, e.i->>'nome'), 'unidade', 'CX', 'q', (e.i->>'cx')::numeric,
    'peso', coalesce(round((e.i->>'cx')::numeric * b.bruto, 3), (e.i->>'kg')::numeric), 'origem', case when b.bruto is not null then 'manual' when e.i->>'kg' is not null then 'descricao' end) order by e.ord), '[]'::jsonb)
  from public.notas_sm s cross join lateral jsonb_array_elements(s.itens) with ordinality e(i, ord)
  left join privado.sm_produtos() b on b.portal = e.i->>'codigo'
  where s.nota = p_nota $f$;

-- Para separar: pedidos a faturar e notas do portal que ainda não viraram entrega, mais toda nota da Santa Massa pendente no app que não saiu
create or replace function privado.sm_para_separar() returns jsonb language sql stable security definer set search_path to '' as $$
  with h as (select (now() at time zone 'America/Sao_Paulo')::date d), u as (select max(emissao) d from public.notas_sm, h where saiu_em is null and emissao >= h.d - 4)
  select coalesce(jsonb_agg(x order by x->>'cidade', x->>'cliente'), '[]'::jsonb) from (
    select jsonb_build_object('pedido', pedido, 'cliente', cliente, 'cnpj', cnpj, 'cidade', cidade, 'uf', uf, 'itens', itens) x
      from public.pedidos_sm, h where saiu_em is null and (liberado or previsto <= h.d::text)
    union all
    select jsonb_build_object('nota', n.nota, 'emissao', n.emissao, 'cliente', n.cliente, 'cnpj', n.cnpj, 'cidade', n.cidade, 'uf', n.uf, 'itens', n.itens)
      from public.notas_sm n, u where n.saiu_em is null and n.emissao = u.d
      and not exists (select 1 from public.entregas e where e.empresa_id = 2 and ltrim(e.nota_k2, '0') = ltrim(n.nota, '0'))
    union all
    select jsonb_build_object('nota', e.nota_k2, 'emissao', e.emissao, 'cliente', k.nome, 'cnpj', k.cnpj, 'cidade', k.cidade, 'uf', k.uf, 'itens',
        (select coalesce(jsonb_agg(jsonb_build_object('codigo', coalesce(p.portal, i.codigo), 'nome', coalesce(p.nome, i.descricao), 'cx', i.quantidade) order by i.n_item), '[]'::jsonb)
          from public.entrega_itens i left join privado.sm_produtos() p on p.nota = i.codigo where i.entrega_id = e.id))
      from public.entregas e join public.clientes k on k.id = e.cliente_id left join public.cargas c on c.id = e.carga_id
      where e.empresa_id = 2 and e.status = 'pendente' and e.retirada_em is null and c.saiu_em is null) t $$;

-- A TV passa a dizer quando entrou a última nota, por qualquer um dos caminhos
create or replace function public.pesagem_lista() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('operador', 'tv', 'gestor', 'logistica');
  return jsonb_build_object('pedidos', privado.pedidos_abertos(true, privado.meu_papel() <> 'tv'),
    'lido_em', (select ultima_ok from public.sincronizacoes where nome = 'pedidos_velis_auto'),
    'sm_lido_em', greatest((select ultima_ok from public.sincronizacoes where nome = 'pedidos_sm'), (select max(criado_em) from public.entregas where empresa_id = 2 and reentrega_de is null)), 'sm', privado.sm_para_separar());
end $$;
