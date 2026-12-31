-- TREINO: login do conferente, com o mesmo código dos outros. Rodar depois de 20261231_conferente.sql. Nunca rodar no avsj-operacao.
do $$ declare u uuid := gen_random_uuid(); begin
  if to_regclass('privado.treino') is null then raise exception 'Só para o banco do treino'; end if;
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
    select '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated', 'conferente@treino.invalid', o.encrypted_password, now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '' from auth.users o where o.email = 'operador@treino.invalid';
  if not found then raise exception 'Falta o operador do treino'; end if;
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at) values (u::text, u, jsonb_build_object('sub', u::text, 'email', 'conferente@treino.invalid', 'email_verified', true), 'email', now(), now(), now());
  insert into public.pessoas (nome, papel, email, recebe_avisos, aviso_app, auth_user_id) values ('Conferente do treino', 'conferente', 'conferente@treino.invalid', false, false, u);
end $$;
