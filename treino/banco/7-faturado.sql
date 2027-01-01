-- Só no treino: não há K2 nem Velis aqui, então um botão em Pode faturar faz o papel da nota gerada. Rodar depois de 20270101_faturado_sem_numero.sql.
create function public.treino_faturar(p_pedido bigint) returns void language plpgsql security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('gestor', 'logistica');
  if not exists (select 1 from public.pesagens where pedido_id = p_pedido and liberado_k2_em is not null) then raise exception 'Libere o pedido antes'; end if;
  update public.pedidos_velis set status_aprovacao = 103, atualizado_em = now() where id = p_pedido and status_aprovacao = 102;
end $$;
revoke all on function public.treino_faturar(bigint) from public, anon;
grant execute on function public.treino_faturar(bigint) to authenticated;
