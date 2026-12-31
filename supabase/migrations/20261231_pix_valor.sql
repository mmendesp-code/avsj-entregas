-- Pix pela forma de pagamento do Velis (não só pela observação) e valor a cobrar: preço do pedido x peso da balança.
-- O preço só sai em faturar_lista (gestão e faturamento), nunca na lista do operador nem na TV.
begin;

alter table public.pedidos_velis add column forma_pgto text;
comment on column public.pedidos_velis.forma_pgto is 'Forma de pagamento no Velis (PIX, Dinheiro, V. BOLETO...). Null = ainda não lida.';

drop function privado.itens_pedido(jsonb);
create function privado.itens_pedido(itens jsonb) returns table (ord bigint, chave text, codigo text, descricao text, unidade text, qtd numeric, pesavel boolean, obs text, obs_produto text, preco numeric)
language sql stable security definer set search_path to '' as $$
  select x.ord, x.codigo || '#' || row_number() over (partition by x.codigo order by x.ord), x.codigo, x.i->>'descricao', x.i->>'unidade', (x.i->>'qtd')::numeric,
    coalesce((x.i->>'pesavel')::boolean, false) or exists (select 1 from public.produtos_variavel v where v.empresa_id = 1 and v.codigo = x.codigo),
    nullif(trim(x.i->>'obs'), ''), nullif(trim(x.i->>'obs_produto'), ''), (x.i->>'preco')::numeric
  from (select e.i, e.ord, e.i->>'codigo' as codigo from jsonb_array_elements(coalesce(itens, '[]'::jsonb)) with ordinality e(i, ord)) x
  order by x.ord $$;

create or replace function privado.exigir_pix(p_pedido bigint) returns void language plpgsql stable security definer set search_path to '' as $$
begin
  if exists (select 1 from public.pedidos_velis v left join public.pesagens s on s.pedido_id = v.id where v.id = p_pedido and privado.obs_pix(concat_ws(' ', v.obs, v.forma_pgto)) and s.pix_pago_em is null) then
    raise exception 'Falta o Pix deste pedido. Marque como pago antes de faturar'; end if;
end $$;

create or replace function privado.pedidos_abertos(so_pesaveis boolean, com_obs boolean) returns jsonb language sql stable security definer set search_path to '' as $$
  with p as (
    select v.*, s.status, s.liberado_em, s.reservado_em, s.reservado_por, s.concluido_em, s.pix_pago_em, privado.obs_alerta(v.obs) as alerta, privado.obs_pix(concat_ws(' ', v.obs, v.forma_pgto)) as tem_pix
    from public.pedidos_velis v left join public.pesagens s on s.pedido_id = v.id
    where v.status_aprovacao = 102 and v.sumiu_em is null and s.nota_k2 is null and v.cliente_velis_id is not null
      and v.enviado_em >= (now() at time zone 'America/Sao_Paulo') - interval '7 days'),
  i as (
    select p.id, t.ord, t.pesavel, t.chave, t.qtd, round(t.preco * coalesce(case when w.qtd_pedido = t.qtd then w.peso_kg end, t.qtd), 2) as valor, w.confirmado and w.qtd_pedido = t.qtd as ok,
      jsonb_build_object('chave', t.chave, 'codigo', t.codigo, 'descricao', t.descricao, 'unidade', t.unidade, 'qtd', t.qtd, 'pesavel', t.pesavel,
        'obs', t.obs, 'obs_produto', case when com_obs then t.obs_produto end,
        'peso', case when w.qtd_pedido = t.qtd then w.peso_kg end, 'complemento', case when w.qtd_pedido = t.qtd then w.complemento end,
        'ok', coalesce(w.confirmado and w.qtd_pedido = t.qtd, false), 'mudou', coalesce(w.qtd_pedido <> t.qtd, false)) as j
    from p cross join lateral privado.itens_pedido(p.itens) t
    left join public.pesagem_itens w on w.pedido_id = p.id and w.chave = t.chave),
  a as (select id, case when bool_and(valor is not null) then sum(valor) end as total, count(*) filter (where pesavel) as np, count(*) filter (where not pesavel) as nn, bool_and(coalesce(ok, false)) filter (where pesavel) as tudo_ok,
      jsonb_agg(j order by ord) filter (where pesavel or not so_pesaveis) as itens from i group by id)
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'numero', p.id_erp, 'enviado_em', p.enviado_em, 'cliente', p.cliente_nome, 'cnpj', p.cnpj, 'cidade', p.cidade, 'uf', p.uf,
      'obs', case when com_obs then nullif(p.obs, '') end, 'alerta', p.alerta, 'liberado', p.liberado_em is not null, 'pesaveis', a.np, 'outros', a.nn, 'itens', a.itens,
      'concluido_em', p.concluido_em,
      'pix', case when com_obs and p.tem_pix then case when p.pix_pago_em is null then 'falta' else 'pago' end end,
      'valor_pix', case when com_obs and not so_pesaveis and p.tem_pix then a.total end,
      'reservado_por', case when p.reservado_em > now() - interval '30 minutes' then (select nome from public.pessoas where id = p.reservado_por) end,
      'reserva_minha', coalesce(p.reservado_por = privado.meu_id() and p.reservado_em > now() - interval '30 minutes', false),
      'situacao', case
        when a.np = 0 then case when p.alerta > 0 and p.liberado_em is null then 'conferir' else 'livre' end
        when p.status = 'pesado' and a.tudo_ok then 'pesado'
        when p.status = 'pesado' then 'mudou'
        when p.alerta = 1 and p.liberado_em is null then 'conferir'
        when p.status = 'pesando' then 'pesando' else 'aguardando' end) order by p.enviado_em), '[]'::jsonb)
  from p join a on a.id = p.id where not so_pesaveis or a.np > 0 $$;

create or replace function public.faturar_pix(p_pedido bigint, p_pago boolean) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); v public.pedidos_velis; sit text;
begin
  v := privado.pedido_aberto(p_pedido);
  if not privado.obs_pix(concat_ws(' ', v.obs, v.forma_pgto)) then raise exception 'Este pedido não é com Pix'; end if;
  if p_pago is null then raise exception 'Diga se o Pix foi pago'; end if;
  if p_pago then
    select x->>'situacao' into sit from jsonb_array_elements(privado.pedidos_abertos(false, false)) x where (x->>'id')::bigint = p_pedido;
    if sit is null or sit not in ('livre', 'pesado') then raise exception 'Pese o pedido antes: o valor do Pix depende do peso'; end if;
  end if;
  insert into public.pesagens (pedido_id) values (p_pedido) on conflict do nothing;
  if exists (select 1 from public.pesagens where pedido_id = p_pedido and reservado_em > now() - interval '30 minutes' and reservado_por is distinct from eu) then raise exception 'Outra pessoa já está faturando este pedido'; end if;
  update public.pesagens set pix_pago_em = case when p_pago then now() end, pix_pago_por = case when p_pago then eu end,
    reservado_em = case when p_pago then reservado_em end, reservado_por = case when p_pago then reservado_por end, atualizado_em = now() where pedido_id = p_pedido;
  insert into public.pesagem_eventos (pedido_id, tipo, por) values (p_pedido, case when p_pago then 'pix_pago' else 'pix_desfeito' end, eu);
end $$;

commit;
