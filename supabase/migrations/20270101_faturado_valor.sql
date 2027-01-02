-- Ao virar faturado no Velis, a entrega recebe na hora o valor e os itens com o peso real.
-- Antes isso só acontecia em fila_atualizar (telas da gestão abertas) e parava quando o caminhão saía: o motorista podia levar o valor do pedido.
-- XML importado (chave_nfe) continua mandando. Com o caminhão na rua, ou a entrega já marcada, só o valor muda: os itens são os que foram conferidos.
create or replace function privado.pedido_faturado() returns trigger language plpgsql security definer set search_path to '' as $$
declare e record;
begin
  update public.entregas set faturado_em = now() where velis_pedido_id = new.id and (faturado_em is not null) <> (new.status_aprovacao is not distinct from 103);
  if new.status_aprovacao is distinct from 103 then return null; end if;
  for e in select x.id, x.status, c.saiu_em from public.entregas x left join public.cargas c on c.id = x.carga_id where x.velis_pedido_id = new.id and x.chave_nfe is null loop
    if e.status = 'pendente' and e.saiu_em is null and jsonb_array_length(coalesce(new.itens, '[]'::jsonb)) > 0 then perform privado.gravar_itens_entrega(e.id, privado.itens_entrega(new.id)); end if;
    update public.entregas set valor = round(new.valor::numeric, 2) where id = e.id and new.valor is not null and valor is distinct from round(new.valor::numeric, 2);
  end loop;
  return null;
end $$;
