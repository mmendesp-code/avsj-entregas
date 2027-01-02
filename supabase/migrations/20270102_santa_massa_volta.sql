-- Nota da Santa Massa que volta (Marcelo, 02/01/2027): quem decide é o responsável de lá, com duas saídas. Aceita a recusa e cancela a nota, ou a mercadoria
-- vai de novo com a mesma nota e ele prorroga o boleto. Cancelar e prorrogar são feitos fora do app; aqui ficam como lembrete em Notas para acertar.
-- Rodar nos dois bancos antes de publicar o app.js.
create or replace function public.volta_lista() returns jsonb language plpgsql stable security definer set search_path to '' as $$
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
      from public.entregas e left join public.clientes k on k.id = e.cliente_id left join public.empresas s on s.id = e.empresa_id where (e.volta_destino in ('devolver', 'cancelar') or e.volta_destino = 'reentregar' and e.empresa_id = 2) and e.volta_acerto_em is null), '[]'::jsonb) end);
end $$;

create or replace function public.volta_acertar(p_entrega bigint) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica');
begin
  update public.entregas set volta_acerto_em = now(), volta_acerto_por = eu where id = p_entrega and (volta_destino in ('devolver', 'cancelar') or volta_destino = 'reentregar' and empresa_id = 2) and volta_acerto_em is null;
  if not found then raise exception 'Este acerto já foi marcado. Atualize a tela'; end if;
end $$;

-- Parte que volta da Santa Massa não vai sozinha para Montar carga: espera a decisão
do $x$ declare d text := pg_get_functiondef('public.volta_conferir(bigint, jsonb)'::regprocedure); alvo text := $a$if e.status = 'parcial' and$a$; begin
  if position('e.empresa_id is distinct from 2' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, alvo, ''))) <> length(alvo) then raise exception 'volta_conferir diferente do esperado'; end if;
  execute replace(d, alvo, $a$if e.empresa_id is distinct from 2 and e.status = 'parcial' and$a$);
end $x$;
