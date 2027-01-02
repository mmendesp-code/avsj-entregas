-- Treino: rede fictícia, para praticar "separar a rede só quando compensa" em Montar carga. Só para o banco do treino.
do $$ begin if to_regclass('privado.treino') is null then raise exception 'Só para o banco do treino'; end if; end $$;

insert into privado.treino_clientes (n, nome, endereco, bairro, cidade) values
 (21,'REDE CACAU LOJA 1','Avenida de Mentira, 4100','ABERNESSIA','CAMPOS DO JORDAO'),
 (22,'REDE CACAU LOJA 2','Praça do Treino, 55','CENTRO','SAO BENTO DO SAPUCAI'),
 (23,'REDE CACAU LOJA 3','Avenida de Mentira, 710','CENTRO','PINDAMONHANGABA')
on conflict (n) do nothing;
insert into public.rotas (nome, cidades, cnpjs, a_confirmar, obs)
  select 'Redes', '{}', array['00000000000021','00000000000022','00000000000023'], false, 'Treino: lojas da rede fictícia' where not exists (select 1 from public.rotas where nome = 'Redes');

-- Campos + São Bento: junto passa do peso de um Bongo (separar). Pinda: cabe (vai junto, rede no fim).
create or replace function public.treino_redes() returns text language plpgsql security definer set search_path to '' as $$
declare r int; b bigint; x record;
begin
  perform privado.exigir_papel('gestor');
  if (select fase from privado.treino where id = 1) <> 'separacao' then raise exception 'Zere a simulação para a separação antes de chamar as redes'; end if;
  select rodada into r from privado.treino where id = 1; b := r * 1000;
  if exists (select 1 from public.pedidos_velis where id = b + 91) then raise exception 'Os pedidos de rede já chegaram nesta rodada'; end if;
  insert into public.velis_clientes (id, cnpj, nome, cidade, uf, bairro, endereco)
    select t.n, lpad(t.n::text, 14, '0'), t.nome, t.cidade, t.uf, t.bairro, t.endereco from privado.treino_clientes t where t.n in (21, 22, 23) on conflict (id) do nothing;
  for x in select * from (values (91, 21, '10632:600:30 cxs;428:280:20 cxs'), (92, 22, '10632:500:25 cxs;492:270:20 cxs'), (93, 23, '10632:200:10 cxs')) v(n, c, itens) loop
    perform privado.treino_por_pedido(b + x.n, (900000 + (r % 100) * 100 + x.n)::text, x.c, now(), null, x.itens);
  end loop;
  update public.sincronizacoes set ultima_ok = now() where nome = 'pedidos_velis_auto';
  return 'Chegaram 3 pedidos da Rede Cacau. Abra Montar carga como gerente.';
end $$;
revoke all on function public.treino_redes() from public, anon;
grant execute on function public.treino_redes() to authenticated;
