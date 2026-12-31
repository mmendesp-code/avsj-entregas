-- TREINO: a vendedora fictícia. Rodar depois de 2-treino.sql e da migração vendedor_retirada. Nunca rodar no avsj-operacao.
do $$
declare u uuid; p uuid; senha text;
begin
  if to_regclass('privado.treino') is null then raise exception 'Só para o banco do treino'; end if;
  if exists (select 1 from public.pessoas where email = 'vendedor@treino.invalid') then return; end if;
  -- mesmo código do treino dos outros acessos
  select encrypted_password into senha from auth.users where email = 'gestor@treino.invalid';
  insert into public.pessoas (nome, papel, email, recebe_avisos, aviso_app) values ('Malu (treino)', 'vendedor', 'vendedor@treino.invalid', true, true) returning id into p;
  insert into public.pessoa_empresas (pessoa_id, empresa_id) select p, id from public.empresas;
  u := gen_random_uuid();
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
    values ('00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'vendedor@treino.invalid', senha, now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (u::text, u, jsonb_build_object('sub', u::text, 'email', 'vendedor@treino.invalid', 'email_verified', true), 'email', now(), now(), now());
  update public.pessoas set auth_user_id = u where id = p;
end $$;

-- Clientes da Malu: 3 na rota de Cruzeiro (a do celular do motorista) e 1 em cada uma das outras
create or replace function privado.treino_dono() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if exists (select 1 from public.clientes c where c.id = new.cliente_id and c.nome in ('BAR VESUVIO', 'LANCHONETE PEDRO BALA', 'PIZZARIA VADINHO', 'POUSADA TIETA', 'CHURRASCARIA CORONEL RAMIRO', 'BAR MAR MORTO')) then
    select id into new.vendedor_id from public.pessoas where email = 'vendedor@treino.invalid'; end if;
  return new;
end $$;
revoke all on function privado.treino_dono() from public, anon, authenticated;
create or replace trigger treino_dono before insert on public.entregas for each row execute function privado.treino_dono();

-- Rodada em andamento: só liga os clientes à Malu, sem mexer em mais nada
update public.entregas e set vendedor_id = p.id from public.pessoas p, public.clientes c
  where p.email = 'vendedor@treino.invalid' and c.id = e.cliente_id and e.vendedor_id is null
    and c.nome in ('BAR VESUVIO', 'LANCHONETE PEDRO BALA', 'PIZZARIA VADINHO', 'POUSADA TIETA', 'CHURRASCARIA CORONEL RAMIRO', 'BAR MAR MORTO');
