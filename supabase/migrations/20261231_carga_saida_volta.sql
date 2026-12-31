-- Três etapas novas (Marcelo, 31/12/2026): carga conferida, trava na saída e viagem fechada.
-- Tudo é gravado pelas funções abaixo. Aplicar junto com `etapas: true` em CONFIG: depois desta migração,
-- a saída só é registrada por carga_sair (o app antigo, que gravava direto, recebe erro).
begin;

-- Conferência pelo total de cada produto na carga: a separação é feita por produto, tudo junto (Marcelo, 31/12)
create table public.carga_conferencia (
  carga_id bigint not null references public.cargas(id) on delete cascade,
  chave text not null, -- empresa|código|unidade, ou nota|id quando a nota veio sem a lista de itens
  quantidade numeric not null, -- total na hora: se o total mudar, a conferência do produto deixa de valer
  subiu numeric not null check (subiu >= 0),
  por uuid references public.pessoas(id) on delete set null, em timestamptz not null default now(),
  primary key (carga_id, chave));
alter table public.carga_conferencia enable row level security; -- sem política: só pelas funções
-- O que subiu e não está no pedido: produto trocado ou a mais
create table public.carga_extras (
  id bigint generated always as identity primary key, carga_id bigint not null references public.cargas(id) on delete cascade,
  descricao text not null check (length(descricao) between 2 and 120), quantidade numeric not null check (quantidade > 0), unidade text not null,
  por uuid references public.pessoas(id) on delete set null, em timestamptz not null default now());
create index on public.carga_extras (carga_id);
alter table public.carga_extras enable row level security;
revoke all on public.carga_conferencia, public.carga_extras from anon, authenticated;

-- Conferência às cegas: quem confere digita o que contou sem ver a quantidade do pedido. Pronta e desligada;
-- para ligar, recriar esta função devolvendo true. Gestor e logística sempre veem as quantidades.
create function privado.conferencia_cega() returns boolean language sql immutable set search_path to '' as $$ select false $$;

alter table public.cargas add column conferida_em timestamptz, add column conferida_por uuid references public.pessoas(id) on delete set null,
  add column liberacao jsonb, -- {em, nome, motivo, chaves[]}: pendências que a gestão aceitou para esta saída
  add column chegou_em timestamptz, add column fechada_em timestamptz, add column fechada_por uuid references public.pessoas(id) on delete set null;
alter table public.carga_eventos drop constraint carga_eventos_tipo_check, add column detalhe jsonb,
  add constraint carga_eventos_tipo_check check (tipo in ('saida', 'ordem', 'conferida', 'divergencia', 'liberada', 'saida_com_pendencia', 'chegada', 'fechada'));

alter table public.entregas add column volta_itens jsonb, add column volta_em timestamptz, add column volta_por uuid references public.pessoas(id) on delete set null,
  add column volta_destino text check (volta_destino in ('reentregar', 'devolver', 'cancelar')), add column volta_destino_em timestamptz, add column volta_destino_por uuid references public.pessoas(id) on delete set null,
  add column volta_acerto_em timestamptz, add column volta_acerto_por uuid references public.pessoas(id) on delete set null,
  add column reentrega_de bigint references public.entregas(id) on delete set null;
comment on column public.entregas.reentrega_de is 'Nova tentativa da mesma nota; a tentativa anterior fica na carga em que aconteceu';
create unique index entregas_reentrega_key on public.entregas (reentrega_de) where reentrega_de is not null;

-- Ninguém grava estas colunas direto: current_user só é "authenticated" fora das funções security definer
create function privado.proteger_etapas_carga() returns trigger language plpgsql set search_path to '' as $$
begin
  if current_user = 'authenticated' and (new.saiu_em, new.conferida_em, new.conferida_por, new.liberacao, new.chegou_em, new.fechada_em, new.fechada_por)
      is distinct from (old.saiu_em, old.conferida_em, old.conferida_por, old.liberacao, old.chegou_em, old.fechada_em, old.fechada_por) then
    raise exception 'Feche e abra o app de novo para registrar esta etapa'; end if;
  return new;
end $$;
create trigger cargas_etapas before update on public.cargas for each row execute function privado.proteger_etapas_carga();

create function privado.proteger_volta() returns trigger language plpgsql set search_path to '' as $$
begin
  if current_user = 'authenticated' and (new.volta_itens, new.volta_em, new.volta_por, new.volta_destino, new.volta_destino_em, new.volta_destino_por, new.volta_acerto_em, new.volta_acerto_por, new.reentrega_de)
      is distinct from (old.volta_itens, old.volta_em, old.volta_por, old.volta_destino, old.volta_destino_em, old.volta_destino_por, old.volta_acerto_em, old.volta_acerto_por, old.reentrega_de) then
    raise exception 'Use a tela Volta'; end if;
  if (new.status, new.devolucao) is distinct from (old.status, old.devolucao) then
    if old.volta_em is not null and new.volta_em is not null then raise exception 'A volta desta mercadoria já foi conferida na empresa. Fale com a logística'; end if;
    if current_user = 'authenticated' and privado.meu_papel() = 'motorista' and exists (select 1 from public.cargas c where c.id = old.carga_id and c.fechada_em is not null) then
      raise exception 'Esta viagem já foi fechada. Fale com a logística'; end if;
  end if;
  return new;
end $$;
create trigger entregas_volta before update on public.entregas for each row execute function privado.proteger_volta();

create function privado.carga_do_patio(p_carga bigint) returns public.cargas language plpgsql security definer set search_path to '' as $$
declare c public.cargas; papel text := privado.meu_papel();
begin
  select * into c from public.cargas where id = p_carga for update;
  if not found then raise exception 'Carga não encontrada'; end if;
  if not coalesce(papel in ('gestor', 'logistica', 'operador') or papel = 'motorista' and c.motorista_id = privado.meu_id(), false) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  return c;
end $$;

-- O que tem de subir no caminhão, somado por produto, com o que já foi conferido e ainda vale
create function privado.carga_itens(p_carga bigint) returns table (chave text, sigla text, codigo text, descricao text, unidade text, qtd numeric, clientes jsonb, subiu numeric)
 language sql stable security definer set search_path to '' as $$
  with l as (
    select e.id, e.empresa_id, coalesce(k.nome, 'Cliente') as cliente, e.ordem, x.codigo, x.descricao, upper(trim(coalesce(x.unidade, ''))) as un, coalesce(x.quantidade, 0) as q,
      (select coalesce(w.complemento, t.obs) from public.pedidos_velis v cross join lateral privado.itens_pedido(v.itens) t left join public.pesagem_itens w on w.pedido_id = v.id and w.chave = t.chave
        where v.id = e.velis_pedido_id and t.ord = x.n_item and t.codigo = x.codigo) as comp, x.entrega_id is null as sem,
      case when x.entrega_id is null then 'nota|' || e.id else e.empresa_id || '|' || coalesce(x.codigo, x.descricao, '') || '|' || upper(trim(coalesce(x.unidade, ''))) end as chave
    from public.entregas e left join public.entrega_itens x on x.entrega_id = e.id left join public.clientes k on k.id = e.cliente_id
    where e.carga_id = p_carga and e.status in ('pendente', 'retornar') and e.retirada_em is null),
  s as (select l.chave, min(l.empresa_id) as emp, max(l.codigo) as codigo, case when bool_or(l.sem) then 'Nota sem a lista de itens: confira pela nota' else max(l.descricao) end as descricao, case when not bool_or(l.sem) then max(l.un) end as un,
      case when bool_or(l.sem) then 1 else sum(l.q) end as qtd, jsonb_agg(jsonb_build_object('nome', l.cliente, 'qtd', l.q, 'comp', nullif(l.comp, '')) order by l.ordem, l.cliente) as clientes from l group by l.chave)
  select s.chave, m.sigla, s.codigo, s.descricao, s.un, s.qtd, s.clientes, k.subiu
  from s left join public.empresas m on m.id = s.emp left join public.carga_conferencia k on k.carga_id = p_carga and k.chave = s.chave and k.quantidade = s.qtd $$;

create function privado.doc_entrega(e public.entregas) returns text language sql immutable set search_path to '' as $$
  select coalesce('NF ' || e.nota_k2, 'pedido ' || coalesce(e.pedido_k2, 'V' || e.velis_pedido_id), 'sem número') $$;

-- O que segura a saída, já sem o que a gestão liberou
create function privado.carga_travas(p_carga bigint) returns jsonb language sql stable security definer set search_path to '' as $$
  with c as (select * from public.cargas where id = p_carga),
  e as (select x.*, privado.doc_entrega(x) as doc, coalesce(k.nome, 'Cliente') as cliente from public.entregas x left join public.clientes k on k.id = x.cliente_id where x.carga_id = p_carga and x.status in ('pendente', 'retornar') and x.retirada_em is null),
  i as (select * from privado.carga_itens(p_carga)),
  t as (
    select 1 as o, 'nota:' || e.id as chave, e.cliente || ', ' || e.doc || ': ainda sem nota' as texto from e where e.nota_k2 is null and e.chave_nfe is null
    union all select 2, 'pix:' || e.id, e.cliente || ', ' || e.doc || ': Pix ainda não foi marcado como pago' from e join public.pedidos_velis v on v.id = e.velis_pedido_id left join public.pesagens g on g.pedido_id = v.id
      where privado.obs_pix(concat_ws(' ', v.obs, v.forma_pgto)) and g.pix_pago_em is null
    union all select 3, case when i.subiu < i.qtd then 'falta:' else 'sobra:' end || i.chave || ':' || trim_scale(i.subiu), case when i.subiu < i.qtd then 'Faltou ' else 'Subiu a mais ' end || replace(trim_scale(abs(i.qtd - i.subiu))::text, '.', ',') || ' ' || coalesce(i.unidade, '') || ' de ' || i.descricao
        || case when jsonb_array_length(i.clientes) <= 3 then ' (' || (select string_agg(distinct x->>'nome', ', ') from jsonb_array_elements(i.clientes) x) || ')' else ' (' || jsonb_array_length(i.clientes) || ' clientes)' end from i where i.subiu <> i.qtd
    union all select 3, 'extra:' || x.id, 'Subiu ' || replace(trim_scale(x.quantidade)::text, '.', ',') || ' ' || x.unidade || ' de ' || x.descricao || ', que não está em nenhum pedido da carga' from public.carga_extras x where x.carga_id = p_carga
    union all select 4, 'conferencia', case when n.falta > 0 then 'Carga sem conferência completa: ' || n.falta || case when n.falta = 1 then ' produto por conferir' else ' produtos por conferir' end else 'Conferência ainda não concluída' end
      from c, (select count(*) as total, count(*) filter (where subiu is null) as falta from i) n where n.total > 0 and (n.falta > 0 or c.conferida_em is null))
  select coalesce(jsonb_agg(jsonb_build_object('chave', t.chave, 'texto', t.texto) order by t.o, t.texto), '[]'::jsonb) from t, c
   where c.saiu_em is null and not coalesce(c.liberacao->'chaves' ? t.chave, false) $$;

-- Às cegas, quem não é da gestão não vê a quantidade nem se faltou ou sobrou
create function privado.travas_para(p_papel text, p_travas jsonb) returns jsonb language sql stable security definer set search_path to '' as $$
  select case when p_papel in ('gestor', 'logistica') or not privado.conferencia_cega() then p_travas
    else coalesce((select jsonb_agg(t) from jsonb_array_elements(p_travas) t where t->>'chave' !~ '^(falta|sobra):'), '[]'::jsonb)
      || case when exists (select 1 from jsonb_array_elements(p_travas) t where t->>'chave' ~ '^(falta|sobra):') then '[{"chave":"contagem","texto":"A contagem não bate com o pedido: confira de novo ou fale com a logística"}]'::jsonb else '[]'::jsonb end end $$;

-- Situação das cargas: motorista só as dele
create function public.carga_situacao(p_ids bigint[]) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare meu text := privado.meu_papel(); eu uuid := privado.exigir_papel('gestor', 'logistica', 'operador', 'motorista');
begin
  return coalesce((select jsonb_object_agg(c.id, jsonb_build_object('travas', privado.travas_para(meu, privado.carga_travas(c.id)), 'conferida_em', c.conferida_em, 'conferida_nome', p.nome, 'liberacao', c.liberacao - 'chaves', 'chegou_em', c.chegou_em, 'fechada_em', c.fechada_em,
      'saiu_com', (select v.detalhe from public.carga_eventos v where v.carga_id = c.id and v.tipo = 'saida_com_pendencia' order by v.id desc limit 1)))
    from public.cargas c left join public.pessoas p on p.id = c.conferida_por where c.id = any(p_ids) and (meu <> 'motorista' or c.motorista_id = eu)), '{}'::jsonb);
end $$;

-- Cargas para carregar, sem valores
create function public.carregar_lista() returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare meu text := privado.meu_papel(); eu uuid := privado.exigir_papel('gestor', 'logistica', 'operador', 'motorista'); h date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'data', c.data, 'placa', c.placa, 'regiao', c.regiao, 'motorista', m.nome, 'conferida_em', c.conferida_em, 'conferida_nome', q.nome, 'total', n.total, 'feitos', n.feitos, 'faltas', n.faltas) order by c.data, c.id)
    from public.cargas c left join public.pessoas m on m.id = c.motorista_id left join public.pessoas q on q.id = c.conferida_por
    cross join lateral (select count(*) as total, count(i.subiu) as feitos, count(*) filter (where i.subiu <> i.qtd) + (select count(*) from public.carga_extras x where x.carga_id = c.id) as faltas from privado.carga_itens(c.id) i) n
    where c.saiu_em is null and c.fechada_em is null and c.data >= h - 1 and n.total > 0 and (meu <> 'motorista' or c.motorista_id = eu)), '[]'::jsonb);
end $$;

create function public.carregar_carga(p_carga bigint) returns jsonb language plpgsql security definer set search_path to '' as $$
declare c public.cargas := privado.carga_do_patio(p_carga); cega boolean := privado.conferencia_cega() and not privado.e_gestor();
begin
  return jsonb_build_object('id', c.id, 'cega', cega, 'data', c.data, 'placa', c.placa, 'regiao', c.regiao, 'saiu_em', c.saiu_em, 'conferida_em', c.conferida_em, 'conferida_nome', (select nome from public.pessoas where id = c.conferida_por),
    'motorista', (select nome from public.pessoas where id = c.motorista_id),
    'itens', coalesce((select jsonb_agg(jsonb_build_object('k', i.chave, 'sigla', i.sigla, 'codigo', i.codigo, 'descricao', i.descricao, 'un', i.unidade, 'qtd', case when not cega then i.qtd end,
        'clientes', case when not cega then i.clientes else (select jsonb_agg(jsonb_build_object('nome', z->'nome')) from jsonb_array_elements(i.clientes) z) end, 'subiu', i.subiu, 'bate', i.subiu = i.qtd) order by i.sigla, i.descricao, i.chave) from privado.carga_itens(c.id) i), '[]'::jsonb),
    'extras', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'descricao', y.descricao, 'qtd', y.quantidade, 'un', y.unidade) order by y.id) from public.carga_extras y where y.carga_id = c.id), '[]'::jsonb));
end $$;

-- p_itens: [{k: chave do produto, qtd: total que a tela mostrava (nulo às cegas), subiu: quantidade ou null para desmarcar}]
create function public.carregar_conferir(p_carga bigint, p_itens jsonb) returns void language plpgsql security definer set search_path to '' as $$
declare c public.cargas := privado.carga_do_patio(p_carga); eu uuid := privado.meu_id(); x record; i record;
begin
  if c.saiu_em is not null then raise exception 'Esta carga já saiu da empresa'; end if;
  if coalesce(jsonb_array_length(p_itens), 0) not between 1 and 500 then raise exception 'Escolha os itens'; end if;
  for x in select * from jsonb_to_recordset(p_itens) as r(k text, qtd numeric, subiu numeric) loop
    select * into i from privado.carga_itens(p_carga) t where t.chave = x.k;
    if not found or i.qtd <> x.qtd then raise exception 'A carga mudou. Confira de novo este produto'; end if;
    if x.subiu is null then delete from public.carga_conferencia where carga_id = p_carga and chave = x.k; continue; end if;
    if x.subiu < 0 or x.subiu > 99999 or x.k like 'nota|%' and x.subiu > 1 then raise exception 'Confira a quantidade digitada'; end if;
    -- fica no histórico mesmo que corrijam depois: é o que mostra quanto erro a conferência pegou
    if x.subiu <> i.qtd then insert into public.carga_eventos (carga_id, tipo, pessoa_id, detalhe) values (p_carga, 'divergencia', eu, jsonb_build_object('codigo', i.codigo, 'descricao', i.descricao, 'unidade', i.unidade, 'pedido', i.qtd, 'subiu', x.subiu)); end if;
    insert into public.carga_conferencia (carga_id, chave, quantidade, subiu, por) values (p_carga, x.k, i.qtd, x.subiu, eu)
      on conflict (carga_id, chave) do update set quantidade = excluded.quantidade, subiu = excluded.subiu, por = eu, em = now();
  end loop;
  update public.cargas set conferida_em = null, conferida_por = null where id = p_carga and conferida_em is not null;
end $$;

create function public.carregar_extra(p_carga bigint, p_descricao text, p_qtd numeric, p_unidade text) returns void language plpgsql security definer set search_path to '' as $$
declare c public.cargas := privado.carga_do_patio(p_carga); eu uuid := privado.meu_id(); d text := left(trim(coalesce(p_descricao, '')), 120); u text := left(upper(trim(coalesce(p_unidade, 'UN'))), 6);
begin
  if c.saiu_em is not null then raise exception 'Esta carga já saiu da empresa'; end if;
  if length(d) < 2 or coalesce(p_qtd, 0) <= 0 or p_qtd > 99999 then raise exception 'Escreva o produto e a quantidade'; end if;
  insert into public.carga_extras (carga_id, descricao, quantidade, unidade, por) values (c.id, d, p_qtd, u, eu);
  insert into public.carga_eventos (carga_id, tipo, pessoa_id, detalhe) values (c.id, 'divergencia', eu, jsonb_build_object('descricao', d, 'unidade', u, 'pedido', 0, 'subiu', p_qtd));
  update public.cargas set conferida_em = null, conferida_por = null where id = c.id and conferida_em is not null;
end $$;

create function public.carregar_extra_tirar(p_id bigint) returns void language plpgsql security definer set search_path to '' as $$
declare c public.cargas; g bigint;
begin
  select carga_id into g from public.carga_extras where id = p_id; if not found then return; end if;
  c := privado.carga_do_patio(g);
  if c.saiu_em is not null then raise exception 'Esta carga já saiu da empresa'; end if;
  delete from public.carga_extras where id = p_id;
  update public.cargas set conferida_em = null, conferida_por = null where id = c.id and conferida_em is not null;
end $$;

create function public.carregar_concluir(p_carga bigint) returns void language plpgsql security definer set search_path to '' as $$
declare c public.cargas := privado.carga_do_patio(p_carga); eu uuid := privado.meu_id(); n record;
begin
  if c.saiu_em is not null then raise exception 'Esta carga já saiu da empresa'; end if;
  select count(*) as total, count(*) filter (where subiu is null) as falta, count(*) filter (where subiu <> qtd) + (select count(*) from public.carga_extras x where x.carga_id = p_carga) as faltas into n from privado.carga_itens(p_carga);
  if n.total = 0 then raise exception 'Esta carga não tem nada para conferir'; end if;
  if n.falta > 0 then raise exception 'Ainda há % por conferir', case when n.falta = 1 then '1 produto' else n.falta || ' produtos' end; end if;
  update public.cargas set conferida_em = now(), conferida_por = eu where id = p_carga;
  insert into public.carga_eventos (carga_id, tipo, pessoa_id, detalhe) values (p_carga, 'conferida', eu, jsonb_build_object('itens', n.total, 'diferencas', n.faltas));
end $$;

-- A gestão aceita as pendências que viu na tela; as que surgirem depois voltam a travar
create function public.carga_liberar(p_carga bigint, p_motivo text, p_chaves text[]) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); c public.cargas := privado.carga_do_patio(p_carga); m text := left(trim(coalesce(p_motivo, '')), 300); l jsonb;
begin
  if c.saiu_em is not null then raise exception 'Esta carga já saiu da empresa'; end if;
  if length(m) < 3 then raise exception 'Escreva o motivo da liberação'; end if;
  select jsonb_agg(t) into l from jsonb_array_elements(privado.carga_travas(p_carga)) t where t->>'chave' = any(p_chaves);
  if l is null then raise exception 'Não há mais nada para liberar. Atualize a tela'; end if;
  update public.cargas set liberacao = jsonb_build_object('em', now(), 'nome', (select nome from public.pessoas where id = eu), 'motivo', m,
    'chaves', coalesce(c.liberacao->'chaves', '[]'::jsonb) || (select jsonb_agg(t->'chave') from jsonb_array_elements(l) t)) where id = p_carga;
  insert into public.carga_eventos (carga_id, tipo, pessoa_id, detalhe) values (p_carga, 'liberada', eu, jsonb_build_object('motivo', m, 'pendencias', l));
end $$;

-- p_sem_sinal: tocou em "Saí" sem internet, sem pendência na última leitura. O caminhão já saiu: registra e deixa a pendência à vista da gestão
create function public.carga_sair(p_carga bigint, p_em timestamptz, p_sem_sinal boolean default false) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('motorista'); c public.cargas := privado.carga_do_patio(p_carga); t jsonb;
begin
  if c.saiu_em is not null then return; end if;
  t := privado.carga_travas(p_carga);
  if jsonb_array_length(t) > 0 and not coalesce(p_sem_sinal, false) then
    raise exception 'Saída travada. %', (select string_agg(x->>'texto', '; ') from jsonb_array_elements(privado.travas_para('motorista', t)) x); end if;
  update public.cargas set saiu_em = least(p_em, now()), saiu_por = eu where id = p_carga;
  if jsonb_array_length(t) > 0 then insert into public.carga_eventos (carga_id, tipo, em, pessoa_id, detalhe) values (p_carga, 'saida_com_pendencia', least(p_em, now()), eu, t); end if;
end $$;

create function public.carga_chegar(p_carga bigint, p_em timestamptz) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('motorista'); c public.cargas := privado.carga_do_patio(p_carga);
begin
  if c.chegou_em is not null then return; end if;
  if c.saiu_em is null then raise exception 'Esta carga ainda não saiu da empresa'; end if;
  update public.cargas set chegou_em = greatest(least(p_em, now()), c.saiu_em) where id = p_carga;
  insert into public.carga_eventos (carga_id, tipo, em, pessoa_id) values (p_carga, 'chegada', greatest(least(p_em, now()), c.saiu_em), eu);
end $$;

-- ---------- Volta ----------
-- O que devia voltar: a devolução marcada na rua; sem ela, os itens da nota (quantidade esperada só quando voltou tudo)
create function privado.volta_esperada(e public.entregas) returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce(case when jsonb_array_length(coalesce(e.devolucao, '[]'::jsonb)) > 0 then (select jsonb_agg(jsonb_build_object('n', (d->>'n_item')::int, 'codigo', d->>'codigo', 'descricao', d->>'descricao', 'un', d->>'unidade', 'nota', (d->>'qtd_nota')::numeric, 'esperada', (d->>'qtd')::numeric) order by (d->>'n_item')::int) from jsonb_array_elements(e.devolucao) d)
    else (select jsonb_agg(jsonb_build_object('n', i.n_item, 'codigo', i.codigo, 'descricao', i.descricao, 'un', i.unidade, 'nota', coalesce(i.quantidade, 0), 'esperada', case when e.status = 'nao_entregue' then coalesce(i.quantidade, 0) end) order by i.n_item) from public.entrega_itens i where i.entrega_id = e.id) end, '[]'::jsonb) $$;

create function privado.volta_aberta(e public.entregas) returns boolean language sql immutable set search_path to '' as $$
  select e.status in ('nao_entregue', 'parcial') and e.volta_destino is null and e.devolucao_com is distinct from 'vendedor' or e.status in ('pendente', 'retornar') and e.retirada_em is null $$;

create function public.volta_lista() returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare h date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  perform privado.exigir_papel('gestor', 'logistica', 'operador');
  return jsonb_build_object(
    'viagens', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'data', c.data, 'placa', c.placa, 'regiao', c.regiao, 'motorista', m.nome, 'saiu_em', c.saiu_em, 'chegou_em', c.chegou_em, 'fechada_em', c.fechada_em, 'total', n.total, 'entregues', n.entregues, 'com_vendedor', n.vend, 'abertas', n.abertas,
        'notas', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'cliente', coalesce(k.nome, 'Cliente'), 'cidade', k.cidade, 'doc', privado.doc_entrega(e), 'sigla', s.sigla, 'status', e.status, 'motivo', t.descricao, 'obs', e.observacao, 'marcado_em', e.marcado_em, 'devolucao_com', e.devolucao_com, 'vendedor', e.retirada_nome,
              'itens', privado.volta_esperada(e), 'voltou', e.volta_itens, 'volta_em', e.volta_em, 'volta_nome', q.nome, 'destino', e.volta_destino, 'aberta', privado.volta_aberta(e)) order by coalesce(e.ordem, 9999), e.id)
            from public.entregas e left join public.clientes k on k.id = e.cliente_id left join public.empresas s on s.id = e.empresa_id left join public.motivos t on t.id = e.motivo_id left join public.pessoas q on q.id = e.volta_por
            where e.carga_id = c.id and e.status <> 'entregue' and not (e.status in ('pendente', 'retornar') and e.retirada_em is not null)), '[]'::jsonb)) order by c.chegou_em is null, c.data, c.id)
      from public.cargas c left join public.pessoas m on m.id = c.motorista_id
      cross join lateral (select count(*) as total, count(*) filter (where e.status = 'entregue') as entregues, count(*) filter (where privado.volta_aberta(e)) as abertas,
          count(*) filter (where e.retirada_em is not null and e.status in ('pendente', 'retornar') or e.devolucao_com = 'vendedor') as vend from public.entregas e where e.carga_id = c.id) n
      where n.total > 0 and (c.saiu_em is not null or c.data < h) and (c.fechada_em is null and c.data >= h - 30 or c.fechada_em is not null and n.abertas > 0)), '[]'::jsonb),
    'acertos', case when privado.e_gestor() then coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'cliente', coalesce(k.nome, 'Cliente'), 'cidade', k.cidade, 'doc', privado.doc_entrega(e), 'sigla', s.sigla, 'destino', e.volta_destino, 'em', e.volta_destino_em, 'voltou', e.volta_itens) order by e.volta_destino_em)
      from public.entregas e left join public.clientes k on k.id = e.cliente_id left join public.empresas s on s.id = e.empresa_id where e.volta_destino in ('devolver', 'cancelar') and e.volta_acerto_em is null), '[]'::jsonb) end);
end $$;

create function privado.volta_entrega(p_entrega bigint) returns public.entregas language plpgsql security definer set search_path to '' as $$
declare e public.entregas;
begin
  select * into e from public.entregas where id = p_entrega for update;
  if not found or e.carga_id is null then raise exception 'Entrega não encontrada'; end if;
  return e;
end $$;

-- Parada que o motorista não marcou: foi entregue ou voltou inteira
create function public.volta_marcar(p_entrega bigint, p_entregue boolean) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); e public.entregas := privado.volta_entrega(p_entrega); d jsonb;
begin
  if e.status not in ('pendente', 'retornar') or e.retirada_em is not null then raise exception 'Esta entrega já foi registrada. Atualize a tela'; end if;
  if not exists (select 1 from public.cargas c where c.id = e.carga_id and (c.saiu_em is not null or c.data < (now() at time zone 'America/Sao_Paulo')::date)) then raise exception 'Esta carga ainda não saiu'; end if;
  if not p_entregue then
    select jsonb_agg(jsonb_build_object('n_item', i.n_item, 'codigo', i.codigo, 'descricao', i.descricao, 'unidade', i.unidade, 'qtd_nota', coalesce(i.quantidade, 0), 'qtd', coalesce(i.quantidade, 0), 'kg', case when upper(trim(i.unidade)) = 'KG' then i.quantidade else i.peso_kg end) order by i.n_item)
      into d from public.entrega_itens i where i.entrega_id = e.id; end if;
  update public.entregas set status = case when p_entregue then 'entregue' else 'nao_entregue' end, marcado_em = now(), marcado_por = eu, observacao = 'Marcado pela logística no fechamento da viagem', motivo_id = null, foto_path = null,
    devolucao = d, peso_devolvido_kg = (select sum((x->>'kg')::numeric) from jsonb_array_elements(d) x), latitude = null, longitude = null where id = e.id;
end $$;

-- p_itens: [{n: item, qtd: quanto voltou de verdade}]
create function public.volta_conferir(p_entrega bigint, p_itens jsonb) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica', 'operador'); e public.entregas := privado.volta_entrega(p_entrega); l jsonb;
begin
  if e.status not in ('nao_entregue', 'parcial') then raise exception 'Esta entrega não tem mercadoria de volta'; end if;
  if e.volta_destino is not null then raise exception 'O destino desta mercadoria já foi decidido'; end if;
  if e.devolucao_com = 'vendedor' then raise exception 'A mercadoria ainda está com o vendedor'; end if;
  select jsonb_agg(x || jsonb_build_object('qtd', r.qtd) order by (x->>'n')::int) into l from jsonb_array_elements(privado.volta_esperada(e)) x
    left join (select distinct on (n) n, qtd from jsonb_to_recordset(coalesce(p_itens, '[]'::jsonb)) as z(n int, qtd numeric)) r on r.n = (x->>'n')::int;
  if exists (select 1 from jsonb_array_elements(l) x where x->>'qtd' is null) then raise exception 'Informe quanto voltou de cada item'; end if;
  if exists (select 1 from jsonb_array_elements(l) x where (x->>'qtd')::numeric < 0 or (x->>'qtd')::numeric > (x->>'nota')::numeric) then raise exception 'A quantidade não pode passar da que está na nota'; end if;
  update public.entregas set volta_itens = coalesce(l, '[]'::jsonb), volta_em = now(), volta_por = eu where id = e.id;
end $$;

create function public.volta_decidir(p_entrega bigint, p_destino text) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); e public.entregas := privado.volta_entrega(p_entrega); novo bigint; tudo boolean;
begin
  if p_destino is null or p_destino not in ('reentregar', 'devolver', 'cancelar') then raise exception 'Escolha o destino'; end if;
  if e.volta_destino is not null then raise exception 'O destino desta mercadoria já foi decidido'; end if;
  if e.volta_em is null then raise exception 'Confira antes o que voltou'; end if;
  if p_destino = 'cancelar' and e.status <> 'nao_entregue' then raise exception 'Nota entregue em parte não pode ser cancelada. Escolha devolver'; end if;
  if p_destino = 'reentregar' then
    if e.nota_k2 is null then raise exception 'Este pedido ainda não tem nota. Informe em Pode faturar antes de entregar de novo'; end if;
    if jsonb_array_length(e.volta_itens) > 0 and not exists (select 1 from jsonb_array_elements(e.volta_itens) x where (x->>'qtd')::numeric > 0) then raise exception 'Nada voltou desta nota: não há o que entregar de novo'; end if;
    tudo := e.status = 'nao_entregue' and not exists (select 1 from jsonb_array_elements(e.volta_itens) x where (x->>'qtd')::numeric < (x->>'nota')::numeric);
    -- chave da nota e pedido do Velis ficam na tentativa original: XML e leitura do Velis continuam ligados a ela
    insert into public.entregas (cliente_id, empresa_id, nota_k2, pedido_k2, emissao, pedido_em, cnpj_emitente, vendedor_id, vendedor_nota, placa_nota, volumes, valor, reentrega_de)
      select e.cliente_id, e.empresa_id, e.nota_k2, e.pedido_k2, e.emissao, e.pedido_em, e.cnpj_emitente, e.vendedor_id, e.vendedor_nota, e.placa_nota, case when tudo then e.volumes end,
        case when tudo then e.valor else (select round(sum(i.valor * (x->>'qtd')::numeric / nullif(i.quantidade, 0)), 2) from jsonb_array_elements(e.volta_itens) x join public.entrega_itens i on i.entrega_id = e.id and i.n_item = (x->>'n')::int) end, e.id returning id into novo;
    insert into public.entrega_itens (entrega_id, n_item, codigo, descricao, unidade, quantidade, valor, peso_kg, peso_origem)
      select novo, i.n_item, i.codigo, i.descricao, i.unidade, (x->>'qtd')::numeric, round(i.valor * (x->>'qtd')::numeric / nullif(i.quantidade, 0), 2), round(i.peso_kg * (x->>'qtd')::numeric / nullif(i.quantidade, 0), 3), i.peso_origem
      from jsonb_array_elements(e.volta_itens) x join public.entrega_itens i on i.entrega_id = e.id and i.n_item = (x->>'n')::int where (x->>'qtd')::numeric > 0;
  end if;
  update public.entregas set volta_destino = p_destino, volta_destino_em = now(), volta_destino_por = eu where id = e.id;
end $$;

create function public.volta_desfazer(p_entrega bigint) returns void language plpgsql security definer set search_path to '' as $$
declare e public.entregas; n public.entregas;
begin
  perform privado.exigir_papel('gestor', 'logistica'); e := privado.volta_entrega(p_entrega);
  if e.volta_acerto_em is not null then raise exception 'O acerto no K2 já foi marcado como feito'; end if;
  if e.volta_destino is not null then
    select * into n from public.entregas where reentrega_de = e.id for update;
    if found then
      if n.carga_id is not null or n.status <> 'pendente' then raise exception 'A nova entrega já está em uma carga. Tire de lá antes'; end if;
      delete from public.entregas where id = n.id;
    end if;
    update public.entregas set volta_destino = null, volta_destino_em = null, volta_destino_por = null where id = e.id;
  else update public.entregas set volta_itens = null, volta_em = null, volta_por = null where id = e.id; end if;
end $$;

create function public.volta_acertar(p_entrega bigint) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica');
begin
  update public.entregas set volta_acerto_em = now(), volta_acerto_por = eu where id = p_entrega and volta_destino in ('devolver', 'cancelar') and volta_acerto_em is null;
  if not found then raise exception 'Este acerto já foi marcado. Atualize a tela'; end if;
end $$;

create function public.carga_fechar(p_carga bigint) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); c public.cargas := privado.carga_do_patio(p_carga); n int;
begin
  if c.fechada_em is not null then return; end if;
  if c.saiu_em is null and c.data >= (now() at time zone 'America/Sao_Paulo')::date then raise exception 'Esta carga ainda não saiu'; end if;
  select count(*) into n from public.entregas e where e.carga_id = p_carga and privado.volta_aberta(e);
  if n > 0 then raise exception 'Ainda há % sem destino nesta viagem', case when n = 1 then '1 nota' else n || ' notas' end; end if;
  update public.cargas set fechada_em = now(), fechada_por = eu, chegou_em = coalesce(chegou_em, now()) where id = p_carga;
  insert into public.carga_eventos (carga_id, tipo, pessoa_id) values (p_carga, 'fechada', eu);
end $$;

revoke all on function privado.proteger_etapas_carga(), privado.proteger_volta(), privado.carga_do_patio(bigint), privado.carga_itens(bigint), privado.doc_entrega(public.entregas), privado.carga_travas(bigint), privado.conferencia_cega(), privado.travas_para(text, jsonb), privado.volta_esperada(public.entregas), privado.volta_aberta(public.entregas), privado.volta_entrega(bigint) from public, anon, authenticated;
revoke all on function public.carga_situacao(bigint[]), public.carregar_lista(), public.carregar_carga(bigint), public.carregar_conferir(bigint, jsonb), public.carregar_extra(bigint, text, numeric, text), public.carregar_extra_tirar(bigint), public.carregar_concluir(bigint), public.carga_liberar(bigint, text, text[]), public.carga_sair(bigint, timestamptz, boolean), public.carga_chegar(bigint, timestamptz),
  public.volta_lista(), public.volta_marcar(bigint, boolean), public.volta_conferir(bigint, jsonb), public.volta_decidir(bigint, text), public.volta_desfazer(bigint), public.volta_acertar(bigint), public.carga_fechar(bigint) from public, anon;
grant execute on function public.carga_situacao(bigint[]), public.carregar_lista(), public.carregar_carga(bigint), public.carregar_conferir(bigint, jsonb), public.carregar_extra(bigint, text, numeric, text), public.carregar_extra_tirar(bigint), public.carregar_concluir(bigint), public.carga_liberar(bigint, text, text[]), public.carga_sair(bigint, timestamptz, boolean), public.carga_chegar(bigint, timestamptz),
  public.volta_lista(), public.volta_marcar(bigint, boolean), public.volta_conferir(bigint, jsonb), public.volta_decidir(bigint, text), public.volta_desfazer(bigint), public.volta_acertar(bigint), public.carga_fechar(bigint) to authenticated;
commit;
