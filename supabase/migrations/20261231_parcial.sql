-- Entrega parcial (Marcelo, 31/12/2026): a sobra conferida na volta retorna sozinha para a fila de Montar carga,
-- e o vendedor que retirou a mercadoria também registra o parcial. Rodar depois de 20261231_conferente.sql e 20261231_vendedor_recusa.sql.
begin;
-- Mesmo corpo da antiga volta_decidir, sem a checagem de papel
create function privado.volta_destinar(p_entrega bigint, p_destino text, eu uuid) returns void language plpgsql security definer set search_path to '' as $$
declare e public.entregas := privado.volta_entrega(p_entrega); novo bigint; tudo boolean;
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

create or replace function public.volta_decidir(p_entrega bigint, p_destino text) returns void language plpgsql security definer set search_path to '' as $$
begin perform privado.volta_destinar(p_entrega, p_destino, privado.exigir_papel('gestor', 'logistica')); end $$;

-- Volta sozinha só o que dá para entregar de novo. Recusa, avaria, temperatura, sem motivo ou sem nota esperam a gestão.
do $x$ declare d text := pg_get_functiondef('public.volta_conferir(bigint, jsonb)'::regprocedure); alvo text := 'volta_por = eu where id = e.id;'; begin
  if (length(d) - length(replace(d, alvo, ''))) <> length(alvo) then raise exception 'volta_conferir diferente do esperado'; end if;
  execute replace(d, alvo, alvo || $y$
  if e.status = 'parcial' and e.nota_k2 is not null and exists (select 1 from jsonb_array_elements(l) x where (x->>'qtd')::numeric > 0)
      and exists (select 1 from public.motivos m where m.id = e.motivo_id and m.codigo not in ('recusou', 'avaria', 'temperatura')) then perform privado.volta_destinar(e.id, 'reentregar', eu); end if;$y$);
end $x$;

-- p_itens: {"id da entrega": [{"n": item, "qtd": quanto voltou}]}. Nota sem nada de volta foi entregue; nota com tudo de volta não foi.
create function public.vendedor_parcial(p_ids bigint[], p_em timestamptz, p_motivo int, p_obs text, p_foto text, p_com text, p_itens jsonb) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); e public.entregas; d jsonb; st text; volta int := 0; fica int := 0;
begin
  if not exists (select 1 from public.motivos where id = p_motivo and ativo) then raise exception 'Escolha o motivo'; end if;
  if p_foto is not null and not coalesce(split_part(p_foto, '/', 1) = any(p_ids::text[]), false) then raise exception 'Foto de outra entrega'; end if;
  if p_com is null or p_com not in ('vendedor', 'motorista', 'empresa') then raise exception 'Diga com quem ficou a mercadoria'; end if;
  for e in select * from privado.vendedor_entregas(p_ids) loop
    if e.retirada_por is distinct from eu then raise exception 'Registre antes a retirada da mercadoria com o motorista'; end if;
    if e.status in ('parcial', 'entregue', 'nao_entregue') and e.marcado_por = eu and e.marcado_em = p_em then volta := volta + 1; fica := fica + 1; continue; end if; -- repetição da fila do celular
    if e.status not in ('pendente', 'retornar') then raise exception 'Esta entrega já foi registrada. Atualize a tela'; end if;
    if exists (select 1 from public.entrega_itens i where i.entrega_id = e.id) then
      if exists (select 1 from jsonb_to_recordset(coalesce(p_itens->(e.id::text), '[]'::jsonb)) as z(n int, qtd numeric) left join public.entrega_itens i on i.entrega_id = e.id and i.n_item = z.n
        where i.n_item is null or z.qtd is null or z.qtd < 0 or z.qtd > coalesce(i.quantidade, 0)) then raise exception 'A quantidade não pode passar da que está na nota'; end if;
      select jsonb_agg(jsonb_build_object('n_item', i.n_item, 'codigo', i.codigo, 'descricao', i.descricao, 'unidade', i.unidade, 'qtd_nota', coalesce(i.quantidade, 0), 'qtd', z.qtd,
          'kg', case when upper(trim(i.unidade)) = 'KG' then z.qtd else round(i.peso_kg * z.qtd / nullif(i.quantidade, 0), 3) end) order by i.n_item) into d
        from public.entrega_itens i join (select distinct on (n) n, qtd from jsonb_to_recordset(coalesce(p_itens->(e.id::text), '[]'::jsonb)) as y(n int, qtd numeric) order by n) z on z.n = i.n_item where i.entrega_id = e.id and z.qtd > 0;
      st := case when d is null then 'entregue' when exists (select 1 from public.entrega_itens i where i.entrega_id = e.id
          and coalesce(i.quantidade, 0) > coalesce((select (x->>'qtd')::numeric from jsonb_array_elements(d) x where (x->>'n_item')::int = i.n_item), 0)) then 'parcial' else 'nao_entregue' end;
    else
      if nullif(trim(p_obs), '') is null then raise exception 'Nota sem a lista de itens: escreva o que voltou'; end if;
      d := null; st := 'parcial';
    end if;
    if st <> 'entregue' then volta := volta + 1; end if;
    if st <> 'nao_entregue' then fica := fica + 1; end if;
    update public.entregas set status = st, marcado_em = least(p_em, now()), marcado_por = eu, motivo_id = case when st <> 'entregue' then p_motivo end,
      observacao = case when st <> 'entregue' then left(nullif(trim(p_obs), ''), 500) end, foto_path = case when st <> 'entregue' then p_foto end, devolucao = d,
      peso_devolvido_kg = (select sum((x->>'kg')::numeric) from jsonb_array_elements(d) x), devolucao_com = case when st <> 'entregue' then p_com end, latitude = null, longitude = null where id = e.id;
  end loop;
  if volta = 0 then raise exception 'Informe o que voltou'; end if;
  if fica = 0 then raise exception 'Voltou tudo: registre como Cliente recusou'; end if;
end $$;

-- Devolver e corrigir valem também para o parcial
do $x$ declare r record; d text; begin
  for r in select * from (values ('public.vendedor_devolveu(bigint[], text)', $a$e.status <> 'nao_entregue'$a$, $a$e.status not in ('nao_entregue', 'parcial')$a$),
      ('public.vendedor_desfazer(bigint[])', $a$e.status in ('entregue', 'nao_entregue')$a$, $a$e.status in ('entregue', 'nao_entregue', 'parcial')$a$)) as t(f, de, para) loop
    d := pg_get_functiondef(r.f::regprocedure);
    if position(r.de in d) = 0 then raise exception '% diferente do esperado', r.f; end if;
    execute replace(d, r.de, r.para);
  end loop; end $x$;

revoke all on function privado.volta_destinar(bigint, text, uuid) from public, anon, authenticated;
revoke all on function public.vendedor_parcial(bigint[], timestamptz, int, text, text, text, jsonb) from public, anon;
grant execute on function public.vendedor_parcial(bigint[], timestamptz, int, text, text, text, jsonb) to authenticated;
commit;
