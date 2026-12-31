-- TREINO: "Zerar e pular para a entrega" já nasce com a carga conferida e o Pix pago, para a Parte 2 começar pela saída.
-- Rodar depois de 20261231_carga_saida_volta.sql. treino_zerar (2-treino.sql) chama esta função. Nunca rodar no avsj-operacao.
create or replace function privado.treino_conferir() returns void language plpgsql security definer set search_path to '' as $$
begin
  if to_regclass('privado.treino') is null then raise exception 'Só para o banco do treino'; end if;
  update public.pesagens g set pix_pago_em = now() from public.pedidos_velis v where v.id = g.pedido_id and privado.obs_pix(concat_ws(' ', v.obs, v.forma_pgto));
  insert into public.carga_conferencia (carga_id, chave, quantidade, subiu, por)
    select c.id, i.chave, i.qtd, i.qtd, privado.meu_id() from public.cargas c cross join lateral privado.carga_itens(c.id) i on conflict do nothing;
  update public.cargas set conferida_em = now(), conferida_por = privado.meu_id() where true;
end $$;
revoke all on function privado.treino_conferir() from public, anon, authenticated;
