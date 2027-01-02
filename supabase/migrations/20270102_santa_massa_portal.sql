-- Santa Massa pela tela do portal (Marcelo, 02/01/2027): a gestão cola no app os pedidos a faturar, os agendados e as notas emitidas, para a previsão de carga.
-- O XML só confirma depois. Sem valores. Rodar nos dois bancos, depois de 20270102_santa_massa_unificada.sql e antes de publicar o app.js.
create table if not exists public.sm_clientes (
  codigo text primary key, nome text, cnpj text, cidade text not null, uf text not null default 'SP', atualizado_em timestamptz not null default now());
comment on table public.sm_clientes is 'Código/loja do cliente no portal da Santa Massa e a cidade dele: a lista de notas emitidas não traz a cidade. Aprende a cada leitura.';
alter table public.sm_clientes enable row level security;
revoke all on public.sm_clientes from anon, authenticated;

-- Cidade de cada cliente da lista de notas: pelo código já visto ou pelo mesmo nome numa cidade só. Sem certeza, volta vazio e a tela pergunta.
create or replace function public.sm_portal_cidades(p jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('gestor', 'logistica');
  return (select coalesce(jsonb_object_agg(x.codigo, jsonb_build_object('cidade', coalesce(c.cidade, n.cidade), 'uf', coalesce(c.uf, n.uf), 'cnpj', coalesce(c.cnpj, n.cnpj))), '{}'::jsonb)
    from (select distinct on (j->>'codigo') j->>'codigo' as codigo, upper(trim(j->>'cliente')) as nome from jsonb_array_elements(p) j) x
    left join public.sm_clientes c on c.codigo = x.codigo
    left join lateral (select min(t.cidade) as cidade, min(t.uf) as uf, case when count(distinct t.cnpj) = 1 then min(t.cnpj) end as cnpj
      from (select cliente, cidade, uf, cnpj from public.pedidos_sm union all select cliente, cidade, uf, cnpj from public.notas_sm) t
      where upper(trim(t.cliente)) = x.nome and t.cidade is not null having count(distinct t.cidade) = 1) n on true
    where coalesce(c.cidade, n.cidade) is not null);
end $$;

-- Lista vazia só chega aqui quando a tela do portal diz "não há pedidos a faturar": todos saem da previsão
create or replace function public.sm_portal_pedidos(p jsonb) returns text language plpgsql security definer set search_path to '' as $$
declare s int; r text;
begin
  perform privado.exigir_papel('gestor', 'logistica');
  if jsonb_typeof(p) is distinct from 'array' then raise exception 'Leitura vazia: nada foi alterado'; end if;
  if jsonb_array_length(p) = 0 then
    update public.pedidos_sm set saiu_em = now() where saiu_em is null; get diagnostics s = row_count;
    r := 'nenhum pedido a faturar; ' || s || ' saíram da lista';
    update public.sincronizacoes set ultima_ok = now(), ultima_tentativa = now(), resultado = r where nome = 'pedidos_sm';
    return r;
  end if;
  if exists (select 1 from jsonb_array_elements(p) x where coalesce(x->>'pedido', '') = '' or coalesce(x->>'cliente', '') = '' or coalesce(x->>'cidade', '') = '' or jsonb_array_length(coalesce(x->'itens', '[]'::jsonb)) = 0
      or (not coalesce((x->>'liberado')::boolean, true) and x->>'previsto' is null)) then raise exception 'Há pedido sem número, cliente, cidade, itens ou data'; end if;
  insert into public.sm_clientes (codigo, nome, cnpj, cidade, uf)
    select distinct on (x->>'codigo') x->>'codigo', x->>'cliente', nullif(x->>'cnpj', ''), x->>'cidade', coalesce(nullif(x->>'uf', ''), 'SP') from jsonb_array_elements(p) x where coalesce(x->>'codigo', '') <> ''
    on conflict (codigo) do update set nome = excluded.nome, cnpj = coalesce(excluded.cnpj, sm_clientes.cnpj), cidade = excluded.cidade, uf = excluded.uf, atualizado_em = now();
  return privado.sm_gravar_leitura(p);
end $$;

-- Lista inteira das notas de um dia: a que não veio sai da previsão; se já virou entrega, ganha um aviso
create or replace function public.sm_portal_notas(p_dia date, p jsonb) returns text language plpgsql security definer set search_path to '' as $$
declare n int; s int; h date := (now() at time zone 'America/Sao_Paulo')::date; em timestamptz := now(); r text;
begin
  perform privado.exigir_papel('gestor', 'logistica');
  if p_dia is null or p_dia > h or p_dia < h - 15 then raise exception 'Data das notas fora do esperado'; end if;
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) = 0 then raise exception 'Leitura vazia: nada foi alterado'; end if;
  if exists (select 1 from jsonb_array_elements(p) x where coalesce(x->>'nota', '') !~ '^[1-9]\d{2,8}$' or coalesce(x->>'cliente', '') = '' or coalesce(x->>'cidade', '') = '' or jsonb_array_length(coalesce(x->'itens', '[]'::jsonb)) = 0) then
    raise exception 'Há nota sem número, cliente, cidade ou itens'; end if;
  insert into public.sm_clientes (codigo, nome, cnpj, cidade, uf)
    select distinct on (x->>'codigo') x->>'codigo', x->>'cliente', nullif(x->>'cnpj', ''), x->>'cidade', coalesce(nullif(x->>'uf', ''), 'SP') from jsonb_array_elements(p) x where coalesce(x->>'codigo', '') <> ''
    on conflict (codigo) do update set nome = excluded.nome, cnpj = coalesce(excluded.cnpj, sm_clientes.cnpj), cidade = excluded.cidade, uf = excluded.uf, atualizado_em = now();
  insert into public.notas_sm (nota, emissao, tipo, cliente, cnpj, cidade, uf, itens, lido_em)
    select distinct on (x->>'nota') x->>'nota', p_dia, x->>'tipo', x->>'cliente', nullif(x->>'cnpj', ''), x->>'cidade', coalesce(nullif(x->>'uf', ''), 'SP'), x->'itens', em from jsonb_array_elements(p) x
    on conflict (nota) do update set emissao = excluded.emissao, tipo = excluded.tipo, cliente = excluded.cliente, cnpj = coalesce(excluded.cnpj, notas_sm.cnpj), cidade = excluded.cidade, uf = excluded.uf, itens = excluded.itens, lido_em = excluded.lido_em, saiu_em = null;
  get diagnostics n = row_count;
  update public.notas_sm set saiu_em = em where emissao = p_dia and saiu_em is null and lido_em < em; get diagnostics s = row_count;
  update public.entregas e set aviso = 'Esta nota não está mais na lista do portal da Santa Massa. Confira se foi cancelada antes de carregar.'
    from public.notas_sm m where m.emissao = p_dia and m.saiu_em = em and e.empresa_id = 2 and ltrim(e.nota_k2, '0') = m.nota and e.status = 'pendente' and e.chave_nfe is null;
  r := n || ' notas de ' || to_char(p_dia, 'DD/MM') || '; ' || s || ' saíram da lista';
  insert into public.sincronizacoes (nome, ultima_ok, ultima_tentativa, resultado) values ('notas_sm', em, em, r) on conflict (nome) do update set ultima_ok = em, ultima_tentativa = em, resultado = r;
  return r;
end $$;
revoke all on function public.sm_portal_cidades(jsonb), public.sm_portal_pedidos(jsonb), public.sm_portal_notas(date, jsonb) from public, anon;
grant execute on function public.sm_portal_cidades(jsonb), public.sm_portal_pedidos(jsonb), public.sm_portal_notas(date, jsonb) to authenticated;

-- TV e separação: só nota. Pedido a faturar é previsão; só se separa depois do faturamento das 16h no portal (Marcelo, 02/01/2027)
create or replace function privado.sm_para_separar() returns jsonb language sql stable security definer set search_path to '' as $$
  with h as (select (now() at time zone 'America/Sao_Paulo')::date d), u as (select max(emissao) d from public.notas_sm, h where saiu_em is null and emissao >= h.d - 4)
  select coalesce(jsonb_agg(x order by x->>'cidade', x->>'cliente'), '[]'::jsonb) from (
    select jsonb_build_object('nota', n.nota, 'emissao', n.emissao, 'cliente', n.cliente, 'cnpj', n.cnpj, 'cidade', n.cidade, 'uf', n.uf, 'itens', n.itens) x
      from public.notas_sm n, u where n.saiu_em is null and n.emissao = u.d
      and not exists (select 1 from public.entregas e where e.empresa_id = 2 and ltrim(e.nota_k2, '0') = ltrim(n.nota, '0'))
    union all
    select jsonb_build_object('nota', e.nota_k2, 'emissao', e.emissao, 'cliente', k.nome, 'cnpj', k.cnpj, 'cidade', k.cidade, 'uf', k.uf, 'itens',
        (select coalesce(jsonb_agg(jsonb_build_object('codigo', coalesce(p.portal, i.codigo), 'nome', coalesce(p.nome, i.descricao), 'cx', i.quantidade) order by i.n_item), '[]'::jsonb)
          from public.entrega_itens i left join privado.sm_produtos() p on p.nota = i.codigo where i.entrega_id = e.id))
      from public.entregas e join public.clientes k on k.id = e.cliente_id left join public.cargas c on c.id = e.carga_id
      where e.empresa_id = 2 and e.status = 'pendente' and e.retirada_em is null and c.saiu_em is null) t $$;
