-- Ambiente de TREINO: pessoas, clientes e pedidos inventados. Nunca rodar no avsj-operacao.
-- Produtos e quantidades seguem o tamanho dos pedidos reais; clientes, CNPJs, endereços, placas, preços e nomes são fictícios.
do $$ begin
  if exists (select 1 from public.pessoas) or exists (select 1 from public.pedidos_velis) then raise exception 'Este banco já tem dados: o treino só entra em banco vazio'; end if;
end $$;

create table privado.treino (id int primary key check (id = 1), rodada int not null default 0, fase text, zerado_em timestamptz, codigo_em timestamptz);
insert into privado.treino (id) values (1);

create table privado.treino_clientes (n int primary key, nome text not null, endereco text, bairro text, cidade text not null, uf text not null default 'SP');
insert into privado.treino_clientes (n, nome, endereco, bairro, cidade) values
 (1,'BAR VESUVIO','Rua Fictícia, 10','CENTRO','CRUZEIRO'),
 (2,'PADARIA DONA FLOR','Rua Fictícia, 25','VILA ROMANA','CRUZEIRO'),
 (3,'LANCHONETE PEDRO BALA','Rua Inventada, 180','ITAGACABA','CRUZEIRO'),
 (4,'MERCADO QUINCAS','Avenida de Mentira, 900','CENTRO','CRUZEIRO'),
 (5,'PIZZARIA VADINHO','Rua Inventada, 77','JARDIM AMERICA','CRUZEIRO'),
 (6,'EMPORIO MALVINA','Praça do Treino, 3','CENTRO','LAVRINHAS'),
 (7,'RESTAURANTE GABRIELA','Rua Cravo e Canela, 58','CAPIVARI','CAMPOS DO JORDAO'),
 (8,'POUSADA TIETA','Rua Fictícia, 412','JAGUARIBE','CAMPOS DO JORDAO'),
 (9,'MERCADO DOUTOR TEODORO','Avenida de Mentira, 1500','ABERNESSIA','CAMPOS DO JORDAO'),
 (10,'LANCHES ILHEUS','Praça do Treino, 21','CENTRO','SANTO ANTONIO DO PINHAL'),
 (11,'MERCEARIA JESUINO','Rua Inventada, 8','CENTRO','SAO BENTO DO SAPUCAI'),
 (12,'ACOUGUE NACIB','Rua Fictícia, 303','CENTRO','TAUBATE'),
 (13,'CHURRASCARIA CORONEL RAMIRO','Avenida de Mentira, 2200','INDEPENDENCIA','TAUBATE'),
 (14,'ROTISSERIA DONA ARMINDA','Rua Inventada, 145','CENTRO','PINDAMONHANGABA'),
 (15,'MERCADO MUNDINHO FALCAO','Avenida de Mentira, 640','MOREIRA CESAR','PINDAMONHANGABA'),
 (16,'QUITANDA TEREZA BATISTA','Praça do Treino, 90','CENTRO','TREMEMBE'),
 (17,'HAMBURGUERIA CAPITAES DA AREIA','Rua Fictícia, 1212','JARDIM SATELITE','SAO JOSE DOS CAMPOS'),
 (18,'SUPERMERCADO JUBIABA','Avenida de Mentira, 3000','SANTANA','SAO JOSE DOS CAMPOS'),
 (19,'BAR MAR MORTO','Rua Inventada, 66','CENTRO','JACAREI'),
 (20,'PADARIA TOCAIA GRANDE','Praça do Treino, 14','CENTRO','CACAPAVA');

create table privado.treino_produtos (codigo text primary key, descricao text not null, un text not null, pesavel boolean not null, preco numeric not null);
insert into privado.treino_produtos values
 ('995','QUEIJO MUSSARELLA COYOTE (KG)','KG',true,30),
 ('875','QUEIJO PARMESAO ESTRELA DA MANTIQUEIRA (K)','KG',true,50),
 ('270','LOMBO SUINO DALIA (K)','KG',true,20),
 ('127','PRESUNTO COZIDO SEARA (K)','KG',true,20),
 ('156','MORTADELA DEFUMADA SEARA (K)','KG',true,15),
 ('10116','BACON SADIA  (K)','KG',true,30),
 ('276','BACON MANTA DALIA (K)','KG',true,30),
 ('932','ANCHO/FILE DE COSTELA  BOV CONG MATURATTA (K)','KG',true,60),
 ('415','FRALDINHA BOVINA CONGELADA (K)','KG',true,40),
 ('894','PERNIL SUINO SEM  OSSO CONGELADO DALIA (K)','KG',true,20),
 ('178','PICANHA SUINA TEMPERADA CONGELADA DALIA (K)','KG',true,30),
 ('491','COXA/SOBRECOXA FRANGOESTE/ALIIZ CONGELADA (K)','KG',false,10),
 ('10632','FRANGO CONGELADO SELECIONADO ROSAVES CAIXA 20K/8 UN (K)','KG',false,10),
 ('10551','ASA  CONGELADA SANTA CECILIA (K)','KG',false,15),
 ('220','FILE MEIO PEITO EXPORTACAO DALIA CX C/ 20K (K)','KG',false,20),
 ('029','LINGUIÇA CALABRESA DALIA CX C/ 15K (K)','KG',false,20),
 ('10637','LINGUICA TOSCANA SADIA  (PT C/ 5KG) (K)','KG',false,15),
 ('492','MAIS BATATA BEM BRASIL 1,5 K - CX C/ 13,5 K (COD 4421) (K)','KG',false,10),
 ('428','BATATA FAST FOOD BEM BRASIL 2 K  CX C/ 14 KG (COD 3668)(K)','KG',false,10),
 ('398','ANEIS DE CEBOLA BEM BRASIL 400 G -CX C/20 PCT COD 9119 (UN)','UN',false,10),
 ('585','MOLHO DE TOMATE FUGINI 1,7 K (UN)','UN',false,10);

-- itens: codigo:quantidade:observação do item (complemento), separados por ;
create table privado.treino_pedidos (n int primary key, cliente int not null references privado.treino_clientes(n), minutos int not null, obs text, itens text not null);
insert into privado.treino_pedidos values
 (1,1,190,null,'995:24:1 cx;127:15:4 peças;428:42:3 cxs'),
 (2,2,185,null,'127:7.5:2 peças;156:4:1 peça;585:6:1 cx'),
 (3,3,180,null,'10116:10:meia cx;492:27:2 cxs;491:40:2 cxs'),
 (4,4,172,'Entregar pelos fundos','995:8:2 peças;270:10:1 cx;10632:60:3 cxs;029:15:1 cx'),
 (5,5,165,null,'492:67.5:5 cxs;398:20:1 cx'),
 (6,6,160,null,'10632:40:2 cxs;585:12:2 cxs'),
 (7,7,150,null,'932:15:1 cx;415:5:2 peças;220:20:1 cx'),
 (8,8,146,null,'428:28:2 cxs;398:40:2 cxs'),
 (9,9,140,null,'995:48:2 cxs;875:12:2 peças;276:10:2 peças;491:60:3 cxs;029:30:2 cxs'),
 (10,10,131,null,'10637:15:3 pcts;428:14:1 cx'),
 (11,11,125,null,'894:15:1 cx;10551:40:2 cxs'),
 (12,12,118,'Aguardando pix para liberar','932:30:2 cxs;178:12:4 peças'),
 (13,13,110,null,'415:20:8 peças;178:9:3 peças;10551:60:3 cxs'),
 (14,14,96,null,'220:40:2 cxs;10637:20:4 pcts'),
 (15,15,88,'Acrescentar no outro pedido, se ainda der tempo','10632:120:6 cxs;491:40:2 cxs'),
 (16,16,75,null,'156:8:2 peças;585:6:1 cx'),
 (17,17,62,null,'10116:20:1 cx;995:12:3 peças;492:135:10 cxs'),
 (18,18,50,null,'10632:200:10 cxs;220:60:3 cxs;029:45:3 cxs;398:100:5 cxs'),
 (19,19,33,null,'276:5:1 peça;428:28:2 cxs'),
 (20,20,21,null,'127:11.4:3 peças;995:4:1 peça;10637:10:2 pcts');

-- Santa Massa: caixas de peso fixo (não passam na balança)
create table privado.treino_sm (n int primary key, cliente int not null references privado.treino_clientes(n), itens text not null);
insert into privado.treino_sm values (1,1,'T4:3,PP:2'),(2,4,'T4:8,P4:4,DB:2'),(3,5,'T2:5'),(4,9,'T4:10,B3:4,PU:3'),(5,15,'T4:6,FT:2'),(6,18,'T4:15,P4:6,PP:5');

-- Cadastros fixos
insert into storage.buckets (id, name, public) values ('fotos-entregas','fotos-entregas',false) on conflict (id) do nothing;
update public.empresas set cnpj = lpad(id::text, 14, '0') where true;
delete from public.rotas where true;
insert into public.rotas (nome, cidades, ufs, a_confirmar, obs) values
 ('São José','{CACAPAVA,SAO JOSE DOS CAMPOS,JACAREI,JAMBEIRO,PARAIBUNA}','{}',false,'Treino'),
 ('Cruzeiro','{CRUZEIRO,LAVRINHAS}','{}',false,'Treino'),
 ('MG','{PASSA QUATRO,ITANHANDU,POUSO ALTO,VIRGINIA,ITAMONTE}','{MG}',false,'Treino'),
 ('RJ','{ITATIAIA,RESENDE,BARRA MANSA,VOLTA REDONDA}','{RJ}',false,'Treino'),
 ('Litoral','{SAO SEBASTIAO,ILHABELA,CARAGUATATUBA,UBATUBA}','{}',false,'Treino'),
 ('Campos do Jordão','{SANTO ANTONIO DO PINHAL,CAMPOS DO JORDAO,SAO BENTO DO SAPUCAI}','{}',false,'Treino'),
 ('Taubaté / Pinda / Roseira','{ROSEIRA,PINDAMONHANGABA,TAUBATE,TREMEMBE}','{}',false,'Treino');

insert into public.pessoas (nome, papel, email, placa, recebe_avisos, aviso_app) values
 ('Gerente do treino','gestor','gestor@treino.invalid',null,true,true),
 ('TV do treino','tv','tv@treino.invalid',null,false,false),
 ('Operador do treino','operador','operador@treino.invalid',null,false,false),
 ('Beto (treino)','motorista','motorista@treino.invalid','TRA1A01',false,false),
 ('Nando (treino)','motorista',null,'VEL2B02',false,false),
 ('Tião (treino)','motorista',null,'SOL3C03',false,false),
 ('Zeca (treino)','motorista',null,'MAR4D04',false,false);
insert into public.pessoa_empresas (pessoa_id, empresa_id) select p.id, e.id from public.pessoas p, public.empresas e where p.papel in ('gestor','motorista');

-- Um login por papel. A senha nasce aleatória e só vale depois que o Marcelo cria o código do treino.
do $$
declare p record; u uuid;
begin
  for p in select id, email from public.pessoas where email is not null loop
    u := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
      values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', p.email, extensions.crypt(gen_random_uuid()::text, extensions.gen_salt('bf', 10)), now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
    insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      values (u::text, u, jsonb_build_object('sub', u::text, 'email', p.email, 'email_verified', true), 'email', now(), now(), now());
    update public.pessoas set auth_user_id = u where id = p.id;
  end loop;
end $$;

create function public.treino_estado() returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('rodada', rodada, 'fase', fase, 'zerado_em', zerado_em, 'tem_codigo', codigo_em is not null) from privado.treino where id = 1 $$;

-- Só funciona uma vez: quem abre o treino primeiro cria o código. Para trocar, limpar codigo_em pelo banco.
create function public.treino_criar_codigo(p_codigo text) returns void language plpgsql security definer set search_path to '' as $$
declare c text := trim(coalesce(p_codigo, ''));
begin
  if length(c) < 8 or length(c) > 60 then raise exception 'O código precisa ter pelo menos 8 letras ou números'; end if;
  update privado.treino set codigo_em = now() where id = 1 and codigo_em is null;
  if not found then raise exception 'O código do treino já foi criado. Use o mesmo código'; end if;
  update auth.users set encrypted_password = extensions.crypt(c, extensions.gen_salt('bf', 10)), updated_at = now() where email like '%@treino.invalid';
end $$;

create function privado.treino_itens(p text) returns jsonb language sql stable set search_path to '' as $$
  select jsonb_agg(jsonb_build_object('codigo', t.codigo, 'descricao', t.descricao, 'unidade', t.un, 'qtd', split_part(x.i, ':', 2)::numeric, 'pesavel', t.pesavel, 'preco', t.preco, 'obs', split_part(x.i, ':', 3)) order by x.ord)
  from unnest(string_to_array(p, ';')) with ordinality x(i, ord) join privado.treino_produtos t on t.codigo = split_part(x.i, ':', 1) $$;

create function privado.treino_por_pedido(p_id bigint, p_num text, p_cliente int, p_em timestamptz, p_obs text, p_itens text) returns void language plpgsql security definer set search_path to '' as $$
declare c privado.treino_clientes; j jsonb := privado.treino_itens(p_itens);
begin
  select * into c from privado.treino_clientes where n = p_cliente;
  insert into public.pedidos_velis (id, id_erp, enviado_em, cliente_velis_id, cnpj, cliente_nome, cidade, uf, bairro, valor, status_aprovacao, itens, itens_originais, obs, forma_pgto)
  values (p_id, p_num, p_em at time zone 'America/Sao_Paulo', c.n, lpad(c.n::text, 14, '0'), c.nome, c.cidade, c.uf, c.bairro,
    (select round(sum((x->>'qtd')::numeric * t.preco), 2) from jsonb_array_elements(j) x join privado.treino_produtos t on t.codigo = x->>'codigo'), 102, j, j, coalesce(p_obs, ''),
    case when p_id % 1000 in (10, 12) then 'PIX' else 'V. BOLETO' end); -- 12 passa na balança, 10 não
end $$;

-- p_fase: 'separacao' = começa do pedido; 'entrega' = tudo pesado, com nota, em 4 cargas (a de Cruzeiro é a do celular)
create function public.treino_zerar(p_fase text default 'separacao') returns text language plpgsql security definer set search_path to '' as $$
declare r int; b bigint; p record; c record; cid bigint; h date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  perform privado.exigir_papel('gestor');
  if p_fase not in ('separacao', 'entrega') then raise exception 'Fase desconhecida'; end if;
  perform pg_advisory_xact_lock(hashtext('fila_pedidos'));
  update privado.treino set rodada = rodada + 1, fase = p_fase, zerado_em = now() where id = 1 returning rodada into r;
  delete from public.entregas where true; delete from public.cargas where true; delete from public.pedidos_velis where true;
  delete from public.notas_sm where true; delete from public.pedidos_sm where true; delete from public.previsoes_carga where true;
  delete from public.clientes where true; delete from public.velis_clientes where true; delete from public.veiculos where true;
  delete from public.sincronizacoes where nome = 'fila_pedidos';
  if to_regprocedure('public.treino_zerar_mapa()') is not null then execute 'select public.treino_zerar_mapa()'; end if;

  insert into public.veiculos (placa, descricao, capacidade_kg) values ('TRA1A01','Bongo do Beto (treino)',1790), ('VEL2B02','Bongo do Nando (treino)',1795), ('SOL3C03','Van do Tião (treino)',1520), ('MAR4D04','Caminhão do Zeca (treino)',4000);
  insert into public.velis_clientes (id, cnpj, nome, cidade, uf, bairro, endereco) select t.n, lpad(t.n::text, 14, '0'), t.nome, t.cidade, t.uf, t.bairro, t.endereco from privado.treino_clientes t;
  b := r * 1000;
  for p in select * from privado.treino_pedidos order by n loop
    perform privado.treino_por_pedido(b + p.n, (900000 + (r % 100) * 100 + p.n)::text, p.cliente, now() - make_interval(mins => p.minutos), p.obs, p.itens);
  end loop;
  insert into public.notas_sm (nota, emissao, tipo, cliente, cnpj, cidade, uf, itens)
    select (90000 + (r % 100) * 10 + s.n)::text, h, 'Venda', t.nome, lpad(t.n::text, 14, '0'), t.cidade, t.uf, privado.sm_itens(s.itens) from privado.treino_sm s join privado.treino_clientes t on t.n = s.cliente;
  insert into public.sincronizacoes (nome, ultima_ok, ultima_tentativa, resultado) select x, now(), now(), 'treino' from unnest(array['pedidos_velis','pedidos_velis_auto','pedidos_sm','pesaveis_velis','pesos_velis']) x
    on conflict (nome) do update set ultima_ok = now(), ultima_tentativa = now(), resultado = 'treino';
  if p_fase = 'separacao' then return 'Simulação zerada: 20 pedidos novos.'; end if;

  -- atalho para a entrega
  perform public.fila_atualizar();
  insert into public.pesagens (pedido_id, status, iniciado_em, concluido_em, liberado_em) select v.id, 'pesado', now() - interval '60 minutes', now() - interval '40 minutes', now() from public.pedidos_velis v;
  insert into public.pesagem_itens (pedido_id, chave, codigo, qtd_pedido, peso_kg, complemento, confirmado)
    select v.id, t.chave, t.codigo, t.qtd, round(t.qtd * (0.97 + 0.01 * ((v.id + t.ord) % 8)), 2), t.obs, true from public.pedidos_velis v cross join lateral privado.itens_pedido(v.itens) t where t.pesavel;
  perform public.fila_atualizar();
  for c in select x.*, o.id as rota_id, o.nome as rota, o.cidades from (values ('Cruzeiro','TRA1A01'),('Campos do Jordão','VEL2B02'),('Taubaté / Pinda / Roseira','SOL3C03'),('São José','MAR4D04')) x(r, placa) join public.rotas o on o.nome = x.r loop
    insert into public.cargas (data, placa, motorista_id, regiao, ufs, rota_id, origem, criado_por) values (h, c.placa, (select m.id from public.pessoas m where m.placa = c.placa), c.rota, '{SP}', c.rota_id, 'pedidos', privado.meu_id()) returning id into cid;
    update public.entregas e set carga_id = cid, ordem = z.k * 10
      from (select k.id, row_number() over (order by array_position(c.cidades, k.cidade), k.bairro, k.nome) k from public.clientes k where k.cidade = any(c.cidades)) z where z.id = e.cliente_id;
  end loop;
  update public.pesagens g set nota_k2 = (70000 + g.pedido_id % 10000)::text, faturado_em = now() - interval '20 minutes' where true;
  update public.entregas set placa_nota = (select x.placa from public.cargas x where x.id = carga_id) where empresa_id = 2;
  if to_regprocedure('privado.treino_conferir()') is not null then execute 'select privado.treino_conferir()'; end if;
  return 'Simulação pronta para a entrega: 4 cargas, com notas. A do celular é a de Cruzeiro.';
end $$;

create function public.treino_pedido_novo() returns text language plpgsql security definer set search_path to '' as $$
declare b bigint; n int; c int; m int; cl text;
begin
  perform privado.exigir_papel('gestor');
  select rodada * 1000 into b from privado.treino where id = 1;
  select count(*) + 1 into n from public.pedidos_velis; if n > 90 then raise exception 'Já há pedidos demais nesta rodada. Zere a simulação'; end if;
  c := 1 + (n * 7) % 20; m := n % 4;
  perform privado.treino_por_pedido(b + n, (900000 + ((b / 1000) % 100) * 100 + n)::text, c, now(), null,
    (array['995:8:2 peças;428:14:1 cx','127:7.5:2 peças;10637:10:2 pcts','932:15:1 cx;415:2.5:1 peça','10116:20:1 cx;491:20:1 cx'])[m + 1]);
  select nome || ' (' || cidade || ')' into cl from privado.treino_clientes t where t.n = c;
  update public.sincronizacoes set ultima_ok = now() where nome = 'pedidos_velis_auto';
  return 'Chegou o pedido ' || (900000 + ((b / 1000) % 100) * 100 + n) || ', ' || cl || '.';
end $$;

-- O cliente muda a quantidade depois de pesado (de preferência): testa o aviso "Pedido mudou"
create function public.treino_mudar_pedido() returns text language plpgsql security definer set search_path to '' as $$
declare v record; q numeric;
begin
  perform privado.exigir_papel('gestor');
  select p.id, p.id_erp, p.cliente_nome, t.ord, t.descricao, t.qtd, g.status into v from public.pedidos_velis p left join public.pesagens g on g.pedido_id = p.id cross join lateral privado.itens_pedido(p.itens) t
    where t.pesavel and g.nota_k2 is null order by (g.status = 'pesado') desc nulls last, p.id, t.ord limit 1;
  if not found then raise exception 'Nenhum pedido com item de balança ainda sem nota'; end if;
  q := trim_scale(round(v.qtd * 1.5, 1));
  update public.pedidos_velis set itens = jsonb_set(itens, array[(v.ord - 1)::text, 'qtd'], to_jsonb(q)), atualizado_em = now() where id = v.id;
  update public.sincronizacoes set ultima_ok = now() where nome = 'pedidos_velis_auto';
  return 'O pedido ' || v.id_erp || ', ' || v.cliente_nome || ', mudou: ' || trim(v.descricao) || ' de ' || replace(trim_scale(v.qtd)::text, '.', ',') || ' para ' || replace(q::text, '.', ',') || ' kg.' || case when v.status = 'pesado' then ' Ele já estava pesado.' else '' end;
end $$;

-- No lugar da leitura do Velis: só renova o horário da lista
create function public.treino_ler() returns void language plpgsql security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('gestor', 'operador', 'tv');
  update public.sincronizacoes set ultima_ok = now() where nome in ('pedidos_velis_auto', 'pedidos_velis', 'pedidos_sm');
end $$;

revoke all on function public.treino_estado(), public.treino_criar_codigo(text), public.treino_zerar(text), public.treino_pedido_novo(), public.treino_mudar_pedido(), public.treino_ler(), privado.treino_itens(text),
  privado.treino_por_pedido(bigint, text, int, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.treino_estado(), public.treino_criar_codigo(text) to anon, authenticated;
grant execute on function public.treino_zerar(text), public.treino_pedido_novo(), public.treino_mudar_pedido(), public.treino_ler() to authenticated;
revoke all on privado.treino, privado.treino_clientes, privado.treino_produtos, privado.treino_pedidos, privado.treino_sm from anon, authenticated;
