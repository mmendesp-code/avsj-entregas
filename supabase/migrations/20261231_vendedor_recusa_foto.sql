-- Foto obrigatória na recusa (Marcelo, 31/12/2026), com saída se a câmera falhar: a tela grava "Sem foto: <porquê>" na observação.
-- Sem a foto e sem o porquê, os motivos que pedem foto continuam recusados. Rodar depois de 20261231_vendedor_recusa.sql.
-- A tela exige a foto em todos os motivos quando CONFIG tem fotoRecusa: true.
create or replace function public.vendedor_recusa(p_ids bigint[], p_em timestamptz, p_motivo int, p_obs text, p_foto text, p_com text) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); e public.entregas; m public.motivos; d jsonb;
begin
  select * into m from public.motivos where id = p_motivo and ativo;
  if not found then raise exception 'Escolha o motivo'; end if;
  if m.exige_foto and p_foto is null and coalesce(p_obs, '') not like 'Sem foto: %' then raise exception 'Esse motivo pede uma foto do local'; end if;
  if p_foto is not null and not coalesce(split_part(p_foto, '/', 1) = any(p_ids::text[]), false) then raise exception 'Foto de outra entrega'; end if;
  if p_com is null or p_com not in ('vendedor', 'motorista', 'empresa') then raise exception 'Diga com quem ficou a mercadoria'; end if;
  for e in select * from privado.vendedor_entregas(p_ids) loop
    if e.retirada_por is distinct from eu then raise exception 'Registre antes a retirada da mercadoria com o motorista'; end if;
    if e.status = 'nao_entregue' and e.marcado_por = eu then continue; end if; -- repetição da fila do celular
    if e.status not in ('pendente', 'retornar') then raise exception 'Esta entrega já foi registrada. Atualize a tela'; end if;
    -- volta a nota inteira, no mesmo formato da marcação do motorista
    select jsonb_agg(jsonb_build_object('n_item', i.n_item, 'codigo', i.codigo, 'descricao', i.descricao, 'unidade', i.unidade, 'qtd_nota', coalesce(i.quantidade, 0), 'qtd', coalesce(i.quantidade, 0),
      'kg', case when upper(trim(i.unidade)) = 'KG' then i.quantidade else i.peso_kg end) order by i.n_item) into d from public.entrega_itens i where i.entrega_id = e.id;
    update public.entregas set status = 'nao_entregue', marcado_em = least(p_em, now()), marcado_por = eu, motivo_id = m.id, observacao = left(nullif(trim(p_obs), ''), 500), foto_path = p_foto,
      devolucao = d, peso_devolvido_kg = (select sum((x->>'kg')::numeric) from jsonb_array_elements(d) x), devolucao_com = p_com, latitude = null, longitude = null where id = e.id;
  end loop;
end $$;
