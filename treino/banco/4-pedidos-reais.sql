-- Só no avsj-treino: segundo cenário, com pedidos reais tirados do cruzamento das notas com o Velis (só consulta).
-- Os pedidos NÃO ficam neste repositório, que é público: entram direto em privado.treino_real.
-- Três proteções: só carrega depois de trocar o código do treino por um forte; tem prazo para se apagar; e um botão apaga na hora.
create table privado.treino_real (id bigint primary key, dados jsonb not null);
revoke all on privado.treino_real from public, anon, authenticated;
alter table privado.treino_real enable row level security;
alter table privado.treino add column real_ate timestamptz, add column codigo_forte boolean not null default false;

create function public.treino_real_estado() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('gestor');
  return (select jsonb_build_object('pedidos', (select count(*) from privado.treino_real), 'ate', t.real_ate, 'codigo_forte', t.codigo_forte) from privado.treino t where t.id = 1);
end $$;

-- Troca o código e derruba os aparelhos que entraram com o antigo
create function public.treino_trocar_codigo(p_codigo text) returns void language plpgsql security definer set search_path to '' as $$
declare c text := trim(coalesce(p_codigo, ''));
begin
  perform privado.exigir_papel('gestor');
  if length(c) < 14 or length(c) > 60 or c !~ '[0-9]' or c !~* '[a-z]' then raise exception 'O código precisa ter pelo menos 14 caracteres, com letras e números'; end if;
  if exists (select 1 from auth.users where email = 'gestor@treino.invalid' and encrypted_password = extensions.crypt(c, encrypted_password)) then raise exception 'Use um código diferente do atual'; end if;
  update auth.users set encrypted_password = extensions.crypt(c, extensions.gen_salt('bf', 10)), updated_at = now() where email like '%@treino.invalid';
  delete from auth.sessions where user_id in (select id from auth.users where email like '%@treino.invalid');
  update privado.treino set codigo_em = now(), codigo_forte = true where id = 1;
end $$;

-- Começa do pedido, como se nada tivesse sido pesado, faturado nem entregue
create function public.treino_carregar_real() returns text language plpgsql security definer set search_path to '' as $$
declare n int;
begin
  perform privado.exigir_papel('gestor');
  if not (select codigo_forte from privado.treino where id = 1) then raise exception 'Troque o código do treino antes de abrir os pedidos reais'; end if;
  if not exists (select 1 from privado.treino_real) then raise exception 'Não há pedidos reais guardados no treino'; end if;
  perform public.treino_zerar('separacao'); -- veículos, motoristas e horários do treino
  delete from public.pedidos_velis where true; delete from public.notas_sm where true; delete from public.velis_clientes where true;
  insert into public.velis_clientes (id, cnpj, nome, cidade, uf, bairro, endereco)
    select distinct on ((dados->>'cliente')::bigint) (dados->>'cliente')::bigint, lpad(dados->>'cliente', 14, '0'), dados->>'nome', dados->>'cidade', dados->>'uf', dados->>'bairro', dados->>'endereco'
    from privado.treino_real order by (dados->>'cliente')::bigint, id; -- CNPJ inventado: o real não entra no treino
  insert into public.pedidos_velis (id, id_erp, enviado_em, cliente_velis_id, cnpj, cliente_nome, cidade, uf, bairro, valor, status_aprovacao, itens, itens_originais, obs, forma_pgto)
    select (select rodada from privado.treino where id = 1) * 1000 + x.n, x.d->>'id_erp', (now() - make_interval(mins => (10 + 3 * (x.t - x.n))::int)) at time zone 'America/Sao_Paulo', (x.d->>'cliente')::bigint, lpad(x.d->>'cliente', 14, '0'),
      x.d->>'nome', x.d->>'cidade', x.d->>'uf', x.d->>'bairro', (select round(sum((i->>'qtd')::numeric * (i->>'preco')::numeric), 2) from jsonb_array_elements(x.d->'itens') i), 102, x.d->'itens', x.d->'itens', coalesce(x.d->>'obs', ''), x.d->>'forma_pgto'
    from (select dados d, row_number() over (order by id) n, count(*) over () t from privado.treino_real) x;
  get diagnostics n = row_count;
  update privado.treino set fase = 'real' where id = 1;
  return 'Pedidos reais carregados: ' || n || ', todos ainda por separar.';
end $$;

-- Vendedora do treino (3-vendedor.sql): nos pedidos reais, a Malu fica com cerca de 1 em cada 3 clientes
create or replace function privado.treino_dono() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if exists (select 1 from public.clientes c where c.id = new.cliente_id and c.nome in ('BAR VESUVIO', 'LANCHONETE PEDRO BALA', 'PIZZARIA VADINHO', 'POUSADA TIETA', 'CHURRASCARIA CORONEL RAMIRO', 'BAR MAR MORTO'))
    or (new.cliente_id % 3 = 0 and (select fase from privado.treino where id = 1) = 'real') then
    select id into new.vendedor_id from public.pessoas where email = 'vendedor@treino.invalid'; end if;
  return new;
end $$;

create function privado.treino_limpar_real() returns void language plpgsql security definer set search_path to '' as $$
begin
  delete from privado.treino_real where true;
  if (select fase from privado.treino where id = 1) = 'real' then
    delete from public.entregas where true; delete from public.cargas where true; delete from public.pedidos_velis where true; delete from public.previsoes_carga where true;
    delete from public.clientes where true; delete from public.velis_clientes where true;
    update privado.treino set rodada = rodada + 1, fase = 'vazio', zerado_em = now() where id = 1;
  end if;
  update privado.treino set real_ate = null where id = 1;
end $$;

create function public.treino_apagar_real() returns text language plpgsql security definer set search_path to '' as $$
declare era boolean := (select fase = 'real' from privado.treino where id = 1);
begin
  perform privado.exigir_papel('gestor');
  perform privado.treino_limpar_real();
  if era then perform public.treino_zerar('separacao'); end if;
  return 'Pedidos reais apagados do treino.' || case when era then ' A simulação voltou para os clientes inventados.' else '' end;
end $$;

-- Prazo: confere de hora em hora, mesmo sem ninguém com o treino aberto
create extension if not exists pg_cron;
select cron.schedule('treino-apagar-real', '7 * * * *', $c$select privado.treino_limpar_real() from privado.treino where id = 1 and real_ate < now()$c$);

revoke all on function public.treino_real_estado(), public.treino_trocar_codigo(text), public.treino_carregar_real(), public.treino_apagar_real(), privado.treino_limpar_real() from public, anon, authenticated;
grant execute on function public.treino_real_estado(), public.treino_trocar_codigo(text), public.treino_carregar_real(), public.treino_apagar_real() to authenticated;
