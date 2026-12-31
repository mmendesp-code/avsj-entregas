-- Estrutura do banco do app (cópia das migrações do avsj-operacao até 31/12/2026), sem nenhum dado da operação.
-- Só para o ambiente de TREINO. Rodar uma vez, num projeto vazio.
--#### 20261219101058 entregas_estrutura_inicial
-- App de entregas da Avícola São José: estrutura inicial

create or replace function public.tocar_atualizado_em() returns trigger
language plpgsql set search_path = '' as $$
begin new.atualizado_em := now(); return new; end; $$;

create table public.pessoas (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  nome text not null,
  papel text not null check (papel in ('motorista','vendedor','gestor')),
  telefone text,
  email text,
  velis_user_id integer,
  nome_k2 text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
comment on table public.pessoas is 'Motoristas, vendedores e gestores que usam o app';

create table public.clientes (
  id bigint generated always as identity primary key,
  velis_customer_id integer unique,
  codigo_k2 text,
  cnpj text,
  nome text not null,
  razao_social text,
  endereco text,
  bairro text,
  cidade text,
  uf char(2) check (uf ~ '^[A-Z]{2}$'),
  cep text,
  latitude double precision,
  longitude double precision,
  vendedor_id uuid references public.pessoas(id) on delete set null,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
comment on table public.clientes is 'Clientes copiados do Velis; vendedor dono conforme a carteira';
create index clientes_uf_cidade_idx on public.clientes (uf, cidade);
create index clientes_vendedor_idx on public.clientes (vendedor_id);
create index clientes_cnpj_idx on public.clientes (cnpj);

create table public.cargas (
  id bigint generated always as identity primary key,
  data date not null,
  motorista_id uuid references public.pessoas(id) on delete set null,
  caminhao text,
  placa text,
  regiao text,
  ufs text[] not null default '{}',
  situacao text not null default 'aberta' check (situacao in ('aberta','em_rota','fechada')),
  origem text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
comment on table public.cargas is 'Uma viagem do caminhão no dia, montada a partir do K2';
create index cargas_data_idx on public.cargas (data);
create index cargas_motorista_idx on public.cargas (motorista_id);

create table public.motivos (
  id smallint generated always as identity primary key,
  codigo text not null unique,
  descricao text not null,
  exige_foto boolean not null default false,
  ordem smallint not null default 0,
  ativo boolean not null default true
);
comment on table public.motivos is 'Motivos de não entrega';

create table public.entregas (
  id bigint generated always as identity primary key,
  carga_id bigint not null references public.cargas(id) on delete cascade,
  cliente_id bigint references public.clientes(id) on delete set null,
  nota_k2 text,
  pedido_k2 text,
  velis_pedido_id integer,
  ordem integer,
  valor numeric(12,2),
  status text not null default 'pendente' check (status in ('pendente','entregue','nao_entregue','parcial')),
  marcado_em timestamptz,
  marcado_por uuid references public.pessoas(id) on delete set null,
  motivo_id smallint references public.motivos(id),
  observacao text,
  foto_path text,
  latitude double precision,
  longitude double precision,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
comment on table public.entregas is 'Uma linha por nota da carga; o que aconteceu na porta do cliente';
comment on column public.entregas.foto_path is 'Caminho da foto no bucket fotos-entregas (a foto não fica no banco)';
create index entregas_carga_idx on public.entregas (carga_id, ordem);
create index entregas_cliente_idx on public.entregas (cliente_id);
create index entregas_status_idx on public.entregas (status);
create index entregas_motivo_idx on public.entregas (motivo_id);
create index entregas_marcado_por_idx on public.entregas (marcado_por);
create index entregas_pedido_k2_idx on public.entregas (pedido_k2);

create table public.acoes_vendedor (
  id bigint generated always as identity primary key,
  entrega_id bigint not null references public.entregas(id) on delete cascade,
  vendedor_id uuid references public.pessoas(id) on delete set null,
  tipo text not null check (tipo in ('ligou','visitou','remarcou','cancelou','outro')),
  descricao text,
  nova_data date,
  criado_em timestamptz not null default now()
);
comment on table public.acoes_vendedor is 'O que o vendedor fez depois de uma não entrega';
create index acoes_entrega_idx on public.acoes_vendedor (entrega_id);
create index acoes_vendedor_idx on public.acoes_vendedor (vendedor_id);

create table public.envio_velis (
  id bigint generated always as identity primary key,
  entrega_id bigint not null references public.entregas(id) on delete cascade,
  status_velis smallint not null check (status_velis in (201,202,203)),
  situacao text not null default 'pendente' check (situacao in ('pendente','enviado','erro','suspenso')),
  tentativas smallint not null default 0,
  enviado_em timestamptz,
  erro text,
  criado_em timestamptz not null default now()
);
comment on table public.envio_velis is 'FUTURO: fila de envio do status de entrega ao Velis. Nada é enviado.';
create index envio_velis_entrega_idx on public.envio_velis (entrega_id);
create index envio_velis_situacao_idx on public.envio_velis (situacao);

create trigger pessoas_atualizado before update on public.pessoas for each row execute function public.tocar_atualizado_em();
create trigger clientes_atualizado before update on public.clientes for each row execute function public.tocar_atualizado_em();
create trigger cargas_atualizado before update on public.cargas for each row execute function public.tocar_atualizado_em();
create trigger entregas_atualizado before update on public.entregas for each row execute function public.tocar_atualizado_em();

-- Segurança: tudo fechado até o app ter login e regras por papel
alter table public.pessoas enable row level security;
alter table public.clientes enable row level security;
alter table public.cargas enable row level security;
alter table public.motivos enable row level security;
alter table public.entregas enable row level security;
alter table public.acoes_vendedor enable row level security;
alter table public.envio_velis enable row level security;

-- Motivos propostos (editáveis)
insert into public.motivos (codigo, descricao, exige_foto, ordem) values
 ('fechado','Estabelecimento fechado',true,1),
 ('recusou','Cliente recusou a mercadoria',false,2),
 ('sem_pagamento','Sem pagamento / sem dinheiro',false,3),
 ('endereco','Endereço não encontrado',true,4),
 ('horario','Fora do horário de recebimento',true,5),
 ('avaria','Mercadoria com avaria',true,6),
 ('outro','Outro (descrever)',false,7);

-- Bucket privado para as fotos
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos-entregas','fotos-entregas',false,1048576,array['image/jpeg','image/png','image/webp']);
--#### 20261219101530 entregas_empresas
-- Separação Avícola x Santa Massa.
-- A carga é uma só (mesmo caminhão); cada entrega pertence a uma empresa.

create table public.empresas (
  id smallint generated always as identity primary key,
  codigo text not null unique,
  nome text not null,
  cnpj text unique
);
comment on table public.empresas is 'Empresas cujas notas vão no caminhão; o CNPJ do emitente da NF-e identifica a empresa';
insert into public.empresas (codigo, nome) values ('avicola','Avícola São José'), ('santa_massa','Santa Massa');

-- Pessoa pode atuar nas duas empresas
create table public.pessoa_empresas (
  pessoa_id uuid not null references public.pessoas(id) on delete cascade,
  empresa_id smallint not null references public.empresas(id),
  primary key (pessoa_id, empresa_id)
);
create index pessoa_empresas_empresa_idx on public.pessoa_empresas (empresa_id);
comment on table public.pessoa_empresas is 'Em quais empresas cada vendedor/gestor atua; define o que ele enxerga';

-- Carteira por empresa: o mesmo cliente pode ter um vendedor na Avícola e outro na Santa Massa
alter table public.clientes drop column vendedor_id;
create table public.carteira (
  cliente_id bigint not null references public.clientes(id) on delete cascade,
  empresa_id smallint not null references public.empresas(id),
  vendedor_id uuid references public.pessoas(id) on delete set null,
  primary key (cliente_id, empresa_id)
);
create index carteira_empresa_idx on public.carteira (empresa_id);
create index carteira_vendedor_idx on public.carteira (vendedor_id);
comment on table public.carteira is 'Vendedor dono do cliente em cada empresa (Avícola vem do Velis)';

-- Cada entrega é de uma empresa
alter table public.entregas add column empresa_id smallint not null references public.empresas(id);
alter table public.entregas add column cnpj_emitente text;
alter table public.entregas add column chave_nfe text unique;
create index entregas_empresa_idx on public.entregas (empresa_id);
comment on column public.entregas.chave_nfe is 'Chave de 44 dígitos da NF-e; evita importar a mesma nota duas vezes';

alter table public.empresas enable row level security;
alter table public.pessoa_empresas enable row level security;
alter table public.carteira enable row level security;
--#### 20261219102203 entregas_avisos
-- Avisos de não entrega: cada usuário escolhe app e/ou WhatsApp.
alter table public.pessoas drop constraint pessoas_papel_check;
alter table public.pessoas add constraint pessoas_papel_check check (papel in ('motorista','vendedor','gestor','logistica'));
comment on column public.pessoas.papel is 'motorista | vendedor (só clientes próprios) | gestor (supervisor e diretores) | logistica (encarregado)';

alter table public.pessoas add column recebe_avisos boolean not null default false;
alter table public.pessoas add column aviso_app boolean not null default true;
alter table public.pessoas add column aviso_whatsapp boolean not null default false;
alter table public.pessoas add column whatsapp text;
comment on column public.pessoas.recebe_avisos is 'Recebe aviso de não entrega (vendedor: só dos próprios clientes)';

create table public.avisos (
  id bigint generated always as identity primary key,
  entrega_id bigint not null references public.entregas(id) on delete cascade,
  pessoa_id uuid not null references public.pessoas(id) on delete cascade,
  canal text not null check (canal in ('app','whatsapp')),
  situacao text not null default 'pendente' check (situacao in ('pendente','enviado','lido','erro')),
  criado_em timestamptz not null default now(),
  enviado_em timestamptz,
  lido_em timestamptz,
  erro text
);
comment on table public.avisos is 'Cada aviso de não entrega enviado a uma pessoa, por canal';
create index avisos_entrega_idx on public.avisos (entrega_id);
create index avisos_pessoa_idx on public.avisos (pessoa_id, situacao);
alter table public.avisos enable row level security;
--#### 20261219103020 entregas_permissoes
-- Permissões por papel e empresa + aviso automático de não entrega (19/12/2026)

alter table public.entregas add column vendedor_id uuid references public.pessoas(id) on delete set null;
alter table public.entregas add column vendedor_nota text;
create index entregas_vendedor_idx on public.entregas (vendedor_id);
comment on column public.entregas.vendedor_nota is 'Nome do representante como vem na NF-e (infCpl REPRESENTANTE:)';
create unique index clientes_cnpj_uniq on public.clientes (cnpj) where cnpj is not null;
alter table public.cargas add column criado_por uuid references public.pessoas(id) on delete set null;
create index cargas_criado_por_idx on public.cargas (criado_por);
create index acoes_criado_idx on public.acoes_vendedor (criado_em);

-- Quem sou eu
create or replace function public.meu_id() returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.pessoas where auth_user_id = auth.uid() and ativo limit 1 $$;
create or replace function public.meu_papel() returns text language sql stable security definer set search_path = '' as $$
  select papel from public.pessoas where auth_user_id = auth.uid() and ativo limit 1 $$;
create or replace function public.minhas_empresas() returns setof smallint language sql stable security definer set search_path = '' as $$
  select pe.empresa_id from public.pessoa_empresas pe join public.pessoas p on p.id = pe.pessoa_id
  where p.auth_user_id = auth.uid() and p.ativo $$;
create or replace function public.e_gestor() returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select papel in ('gestor','logistica') from public.pessoas where auth_user_id = auth.uid() and ativo limit 1), false) $$;

-- Liga o login à pessoa cadastrada pelo e-mail (primeiro acesso)
create or replace function public.vincular_pessoa() returns public.pessoas language plpgsql security definer set search_path = '' as $$
declare r public.pessoas;
begin
  update public.pessoas set auth_user_id = auth.uid()
   where auth_user_id is null and lower(email) = lower(auth.jwt() ->> 'email') and ativo;
  select * into r from public.pessoas where auth_user_id = auth.uid() limit 1;
  return r;
end $$;
revoke execute on function public.vincular_pessoa() from anon, public;
grant execute on function public.vincular_pessoa() to authenticated;

-- Quem enxerga uma entrega
create or replace function public.pode_ver_entrega(e public.entregas) returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when public.e_gestor() then e.empresa_id in (select public.minhas_empresas())
    when public.meu_papel() = 'motorista' then exists (select 1 from public.cargas c where c.id = e.carga_id and c.motorista_id = public.meu_id())
    when public.meu_papel() = 'vendedor' then e.empresa_id in (select public.minhas_empresas()) and (
      e.vendedor_id = public.meu_id() or exists (select 1 from public.carteira k where k.cliente_id = e.cliente_id and k.empresa_id = e.empresa_id and k.vendedor_id = public.meu_id()))
    else false end $$;

-- Políticas
create policy pessoas_sel on public.pessoas for select to authenticated using (auth_user_id = auth.uid() or public.e_gestor());
create policy pessoas_upd_propria on public.pessoas for update to authenticated using (auth_user_id = auth.uid()) with check (auth_user_id = auth.uid());
create policy pessoas_gestor on public.pessoas for all to authenticated using (public.e_gestor()) with check (public.e_gestor());

create policy empresas_sel on public.empresas for select to authenticated using (true);
create policy motivos_sel on public.motivos for select to authenticated using (true);
create policy pe_sel on public.pessoa_empresas for select to authenticated using (pessoa_id = public.meu_id() or public.e_gestor());
create policy pe_gestor on public.pessoa_empresas for all to authenticated using (public.e_gestor()) with check (public.e_gestor());

create policy clientes_sel on public.clientes for select to authenticated using (
  public.e_gestor() or exists (select 1 from public.entregas e where e.cliente_id = clientes.id));
create policy clientes_gestor on public.clientes for all to authenticated using (public.e_gestor()) with check (public.e_gestor());
create policy carteira_sel on public.carteira for select to authenticated using (public.e_gestor() or vendedor_id = public.meu_id());
create policy carteira_gestor on public.carteira for all to authenticated using (public.e_gestor()) with check (public.e_gestor());

create policy cargas_sel on public.cargas for select to authenticated using (
  public.e_gestor() or motorista_id = public.meu_id() or exists (select 1 from public.entregas e where e.carga_id = cargas.id));
create policy cargas_gestor on public.cargas for all to authenticated using (public.e_gestor()) with check (public.e_gestor());
create policy cargas_motorista_upd on public.cargas for update to authenticated using (motorista_id = public.meu_id()) with check (motorista_id = public.meu_id());

create policy entregas_sel on public.entregas for select to authenticated using (public.pode_ver_entrega(entregas));
create policy entregas_gestor on public.entregas for all to authenticated
  using (public.e_gestor() and empresa_id in (select public.minhas_empresas()))
  with check (public.e_gestor() and empresa_id in (select public.minhas_empresas()));
create policy entregas_motorista_upd on public.entregas for update to authenticated
  using (exists (select 1 from public.cargas c where c.id = carga_id and c.motorista_id = public.meu_id()))
  with check (exists (select 1 from public.cargas c where c.id = carga_id and c.motorista_id = public.meu_id()));

create policy acoes_sel on public.acoes_vendedor for select to authenticated using (
  exists (select 1 from public.entregas e where e.id = entrega_id));
create policy acoes_ins on public.acoes_vendedor for insert to authenticated with check (
  vendedor_id = public.meu_id() and exists (select 1 from public.entregas e where e.id = entrega_id));

create policy avisos_sel on public.avisos for select to authenticated using (pessoa_id = public.meu_id());
create policy avisos_upd on public.avisos for update to authenticated using (pessoa_id = public.meu_id()) with check (pessoa_id = public.meu_id());

-- envio_velis: sem política (ninguém acessa pelo app; fila futura)

-- Motorista só mexe nos campos da entrega, não em cliente/valor/empresa
create or replace function public.proteger_entrega_motorista() returns trigger language plpgsql set search_path = '' as $$
begin
  if public.meu_papel() = 'motorista' then
    if new.carga_id is distinct from old.carga_id or new.cliente_id is distinct from old.cliente_id
       or new.empresa_id is distinct from old.empresa_id or new.valor is distinct from old.valor
       or new.nota_k2 is distinct from old.nota_k2 or new.chave_nfe is distinct from old.chave_nfe
       or new.vendedor_id is distinct from old.vendedor_id then
      raise exception 'Motorista só pode registrar a entrega';
    end if;
    new.marcado_por := public.meu_id();
  end if;
  return new;
end $$;
create trigger entregas_protege before update on public.entregas for each row execute function public.proteger_entrega_motorista();

-- Aviso automático quando vira não entregue ou parcial
create or replace function public.gerar_avisos() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('nao_entregue','parcial') and old.status is distinct from new.status then
    insert into public.avisos (entrega_id, pessoa_id, canal)
    select new.id, p.id, 'app' from public.pessoas p
     where p.ativo and p.recebe_avisos and p.aviso_app and (
       (p.papel in ('gestor','logistica') and exists (select 1 from public.pessoa_empresas pe where pe.pessoa_id = p.id and pe.empresa_id = new.empresa_id))
       or (p.papel = 'vendedor' and (p.id = new.vendedor_id or exists (
             select 1 from public.carteira k where k.cliente_id = new.cliente_id and k.empresa_id = new.empresa_id and k.vendedor_id = p.id))));
  end if;
  return new;
end $$;
create trigger entregas_avisos after update of status on public.entregas for each row execute function public.gerar_avisos();

revoke execute on function public.gerar_avisos() from anon, authenticated, public;
revoke execute on function public.proteger_entrega_motorista() from anon, authenticated, public;
revoke execute on function public.pode_ver_entrega(public.entregas) from anon, public;
revoke execute on function public.meu_id() from anon, public;
revoke execute on function public.meu_papel() from anon, public;
revoke execute on function public.minhas_empresas() from anon, public;
revoke execute on function public.e_gestor() from anon, public;
grant execute on function public.pode_ver_entrega(public.entregas), public.meu_id(), public.meu_papel(), public.minhas_empresas(), public.e_gestor() to authenticated;

-- Fotos: pasta = id da entrega; vê quem vê a entrega; envia quem pode atualizar
create policy fotos_sel on storage.objects for select to authenticated using (
  bucket_id = 'fotos-entregas' and exists (select 1 from public.entregas e where e.id::text = (storage.foldername(name))[1]));
create policy fotos_ins on storage.objects for insert to authenticated with check (
  bucket_id = 'fotos-entregas' and exists (select 1 from public.entregas e join public.cargas c on c.id = e.carga_id
    where e.id::text = (storage.foldername(name))[1] and (c.motorista_id = public.meu_id() or public.e_gestor())));

-- Realtime para avisos chegarem na hora
alter publication supabase_realtime add table public.avisos;
alter publication supabase_realtime add table public.entregas;
--#### 20261219103057 entregas_funcoes_privadas
create schema if not exists privado;
grant usage on schema privado to authenticated;
alter function public.meu_id() set schema privado;
alter function public.meu_papel() set schema privado;
alter function public.minhas_empresas() set schema privado;
alter function public.e_gestor() set schema privado;
alter function public.pode_ver_entrega(public.entregas) set schema privado;
alter function public.gerar_avisos() set schema privado;
alter function public.proteger_entrega_motorista() set schema privado;

-- corpos que chamavam public.* precisam apontar para privado.*
create or replace function privado.pode_ver_entrega(e public.entregas) returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when privado.e_gestor() then e.empresa_id in (select privado.minhas_empresas())
    when privado.meu_papel() = 'motorista' then exists (select 1 from public.cargas c where c.id = e.carga_id and c.motorista_id = privado.meu_id())
    when privado.meu_papel() = 'vendedor' then e.empresa_id in (select privado.minhas_empresas()) and (
      e.vendedor_id = privado.meu_id() or exists (select 1 from public.carteira k where k.cliente_id = e.cliente_id and k.empresa_id = e.empresa_id and k.vendedor_id = privado.meu_id()))
    else false end $$;

create or replace function privado.proteger_entrega_motorista() returns trigger language plpgsql set search_path = '' as $$
begin
  if privado.meu_papel() = 'motorista' then
    if new.carga_id is distinct from old.carga_id or new.cliente_id is distinct from old.cliente_id
       or new.empresa_id is distinct from old.empresa_id or new.valor is distinct from old.valor
       or new.nota_k2 is distinct from old.nota_k2 or new.chave_nfe is distinct from old.chave_nfe
       or new.vendedor_id is distinct from old.vendedor_id then
      raise exception 'Motorista só pode registrar a entrega';
    end if;
    new.marcado_por := privado.meu_id();
  end if;
  return new;
end $$;
grant execute on function privado.meu_id(), privado.meu_papel(), privado.minhas_empresas(), privado.e_gestor(), privado.pode_ver_entrega(public.entregas) to authenticated;

-- políticas que citam public.* foram criadas por nome; recriar apontando para privado
drop policy pessoas_sel on public.pessoas; create policy pessoas_sel on public.pessoas for select to authenticated using (auth_user_id = auth.uid() or privado.e_gestor());
drop policy pessoas_gestor on public.pessoas; create policy pessoas_gestor on public.pessoas for all to authenticated using (privado.e_gestor()) with check (privado.e_gestor());
drop policy pe_sel on public.pessoa_empresas; create policy pe_sel on public.pessoa_empresas for select to authenticated using (pessoa_id = privado.meu_id() or privado.e_gestor());
drop policy pe_gestor on public.pessoa_empresas; create policy pe_gestor on public.pessoa_empresas for all to authenticated using (privado.e_gestor()) with check (privado.e_gestor());
drop policy clientes_sel on public.clientes; create policy clientes_sel on public.clientes for select to authenticated using (privado.e_gestor() or exists (select 1 from public.entregas e where e.cliente_id = clientes.id));
drop policy clientes_gestor on public.clientes; create policy clientes_gestor on public.clientes for all to authenticated using (privado.e_gestor()) with check (privado.e_gestor());
drop policy carteira_sel on public.carteira; create policy carteira_sel on public.carteira for select to authenticated using (privado.e_gestor() or vendedor_id = privado.meu_id());
drop policy carteira_gestor on public.carteira; create policy carteira_gestor on public.carteira for all to authenticated using (privado.e_gestor()) with check (privado.e_gestor());
drop policy cargas_sel on public.cargas; create policy cargas_sel on public.cargas for select to authenticated using (privado.e_gestor() or motorista_id = privado.meu_id() or exists (select 1 from public.entregas e where e.carga_id = cargas.id));
drop policy cargas_gestor on public.cargas; create policy cargas_gestor on public.cargas for all to authenticated using (privado.e_gestor()) with check (privado.e_gestor());
drop policy cargas_motorista_upd on public.cargas; create policy cargas_motorista_upd on public.cargas for update to authenticated using (motorista_id = privado.meu_id()) with check (motorista_id = privado.meu_id());
drop policy entregas_sel on public.entregas; create policy entregas_sel on public.entregas for select to authenticated using (privado.pode_ver_entrega(entregas));
drop policy entregas_gestor on public.entregas; create policy entregas_gestor on public.entregas for all to authenticated using (privado.e_gestor() and empresa_id in (select privado.minhas_empresas())) with check (privado.e_gestor() and empresa_id in (select privado.minhas_empresas()));
drop policy entregas_motorista_upd on public.entregas; create policy entregas_motorista_upd on public.entregas for update to authenticated using (exists (select 1 from public.cargas c where c.id = carga_id and c.motorista_id = privado.meu_id())) with check (exists (select 1 from public.cargas c where c.id = carga_id and c.motorista_id = privado.meu_id()));
drop policy acoes_ins on public.acoes_vendedor; create policy acoes_ins on public.acoes_vendedor for insert to authenticated with check (vendedor_id = privado.meu_id() and exists (select 1 from public.entregas e where e.id = entrega_id));
drop policy avisos_sel on public.avisos; create policy avisos_sel on public.avisos for select to authenticated using (pessoa_id = privado.meu_id());
drop policy avisos_upd on public.avisos; create policy avisos_upd on public.avisos for update to authenticated using (pessoa_id = privado.meu_id()) with check (pessoa_id = privado.meu_id());
drop policy fotos_ins on storage.objects; create policy fotos_ins on storage.objects for insert to authenticated with check (
  bucket_id = 'fotos-entregas' and exists (select 1 from public.entregas e join public.cargas c on c.id = e.carga_id
    where e.id::text = (storage.foldername(name))[1] and (c.motorista_id = privado.meu_id() or privado.e_gestor())));

-- Quem sou eu (para a tela), sem expor as funções internas
create or replace function public.quem_sou_eu() returns json language sql stable security invoker set search_path = '' as $$
  select json_build_object('pessoa', (select row_to_json(p) from public.pessoas p where p.auth_user_id = auth.uid()),
    'empresas', (select coalesce(json_agg(pe.empresa_id),'[]'::json) from public.pessoa_empresas pe join public.pessoas p on p.id = pe.pessoa_id where p.auth_user_id = auth.uid())) $$;
revoke execute on function public.quem_sou_eu() from anon, public;
grant execute on function public.quem_sou_eu() to authenticated;
--#### 20261219103141 clientes_cnpj_unico
drop index public.clientes_cnpj_uniq;
drop index public.clientes_cnpj_idx;
alter table public.clientes add constraint clientes_cnpj_key unique (cnpj);
alter table public.cargas add constraint cargas_data_placa_key unique (data, placa);
--#### 20261219110912 pessoas_placa
alter table public.pessoas add column placa text;
comment on column public.pessoas.placa is 'Placa do caminhão do motorista; a importação de XML escolhe o motorista por ela';
--#### 20261219111254 vincular_pessoa_robusto
create or replace function public.vincular_pessoa() returns public.pessoas language plpgsql security definer set search_path = '' as $$
declare r public.pessoas;
begin
  select * into r from public.pessoas where auth_user_id = auth.uid() limit 1;
  if found then return r; end if;
  update public.pessoas set auth_user_id = auth.uid()
   where id = (select id from public.pessoas
                where auth_user_id is null and ativo and lower(email) = lower(auth.jwt() ->> 'email')
                order by case papel when 'gestor' then 1 when 'logistica' then 2 when 'vendedor' then 3 else 4 end, criado_em
                limit 1);
  select * into r from public.pessoas where auth_user_id = auth.uid() limit 1;
  return r;
end $$;
--#### 20261219130708 romaneio_itens
alter table public.entregas add column volumes numeric(12,3);
alter table public.entregas add column peso_kg numeric(12,3);
alter table public.pessoas add column usuario text unique;
comment on column public.pessoas.usuario is 'Login sem e-mail (motorista): usuário + senha criados pelo gestor';

create table public.entrega_itens (
  entrega_id bigint not null references public.entregas(id) on delete cascade,
  n_item smallint not null,
  codigo text,
  descricao text,
  unidade text,
  quantidade numeric(14,4),
  valor numeric(12,2),
  primary key (entrega_id, n_item)
);
comment on table public.entrega_itens is 'Itens de cada NF-e, para o romaneio de carga';
alter table public.entrega_itens enable row level security;
create policy itens_sel on public.entrega_itens for select to authenticated using (exists (select 1 from public.entregas e where e.id = entrega_id));
create policy itens_gestor on public.entrega_itens for all to authenticated using (privado.e_gestor()) with check (privado.e_gestor());
--#### 20261219133303 pessoas_dias_viagem
alter table public.pessoas add column if not exists dias_viagem smallint[] not null default '{}';
comment on column public.pessoas.dias_viagem is 'Motorista: dias da semana em que a viagem sai (0=domingo ... 6=sábado)';
--#### 20261219134043 montar_carga_por_notas
-- notas entram antes da carga; carga é montada depois
alter table public.entregas alter column carga_id drop not null;
alter table public.entregas drop constraint entregas_carga_id_fkey;
alter table public.entregas add constraint entregas_carga_id_fkey foreign key (carga_id) references public.cargas(id) on delete set null;
alter table public.entregas add column if not exists emissao date;
create index if not exists entregas_sem_carga on public.entregas (emissao) where carga_id is null;
-- várias cargas no mesmo dia, veículo escolhido depois
alter table public.cargas drop constraint if exists cargas_data_placa_key;
-- sigla da empresa
alter table public.empresas add column if not exists sigla text;
update public.empresas set sigla = 'AVSJ' where codigo = 'avicola';
update public.empresas set sigla = 'SM' where codigo = 'santa_massa';
-- veículos
create table if not exists public.veiculos (
  placa text primary key check (placa ~ '^[A-Z0-9]{5,8}$'),
  descricao text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
alter table public.veiculos enable row level security;
create policy veiculos_sel on public.veiculos for select to authenticated using (privado.meu_id() is not null);
create policy veiculos_gestor on public.veiculos for all to authenticated using (privado.e_gestor()) with check (privado.e_gestor());
--#### 20261219135033 corrigir_recursao_cargas_entregas
create or replace function privado.carga_tem_entrega_visivel(c_id bigint) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.entregas e where e.carga_id = c_id and privado.pode_ver_entrega(e));
$$;
create or replace function privado.sou_motorista_da_carga(c_id bigint) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.cargas c where c.id = c_id and c.motorista_id = privado.meu_id());
$$;
revoke all on function privado.carga_tem_entrega_visivel(bigint), privado.sou_motorista_da_carga(bigint) from public;
grant execute on function privado.carga_tem_entrega_visivel(bigint), privado.sou_motorista_da_carga(bigint) to authenticated;

drop policy cargas_sel on public.cargas;
create policy cargas_sel on public.cargas for select to authenticated
  using (privado.e_gestor() or motorista_id = privado.meu_id() or privado.carga_tem_entrega_visivel(id));

drop policy entregas_motorista_upd on public.entregas;
create policy entregas_motorista_upd on public.entregas for update to authenticated
  using (privado.sou_motorista_da_carga(carga_id)) with check (privado.sou_motorista_da_carga(carga_id));
--#### 20261219140315 entregas_retornar_historico
alter table public.entregas drop constraint entregas_status_check;
alter table public.entregas add constraint entregas_status_check check (status in ('pendente','entregue','nao_entregue','parcial','retornar'));

create table public.entrega_eventos (
  id bigint generated always as identity primary key,
  entrega_id bigint not null references public.entregas(id) on delete cascade,
  status text not null,
  motivo_id bigint,
  observacao text,
  marcado_em timestamptz,
  latitude double precision,
  longitude double precision,
  por uuid references public.pessoas(id) on delete set null,
  registrado_em timestamptz not null default now()
);
create index on public.entrega_eventos (entrega_id);
alter table public.entrega_eventos enable row level security;
create policy eventos_sel on public.entrega_eventos for select to authenticated
  using (exists (select 1 from public.entregas e where e.id = entrega_eventos.entrega_id));

create or replace function privado.registrar_evento_entrega() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if new.status is distinct from old.status or new.marcado_em is distinct from old.marcado_em then
    insert into public.entrega_eventos (entrega_id, status, motivo_id, observacao, marcado_em, latitude, longitude, por)
    values (new.id, new.status, new.motivo_id, new.observacao, new.marcado_em, new.latitude, new.longitude, coalesce(new.marcado_por, privado.meu_id()));
  end if;
  return new;
end $$;
create trigger entregas_evento after update on public.entregas for each row execute function privado.registrar_evento_entrega();
--#### 20261224174248 peso_capacidade
alter table public.veiculos add column if not exists capacidade_kg numeric;
alter table public.entrega_itens add column if not exists peso_kg numeric, add column if not exists peso_origem text;
alter table public.entregas add column if not exists peso_calc_kg numeric, add column if not exists itens_sem_peso int not null default 0;

create table if not exists public.produtos_peso (
  empresa_id smallint not null references public.empresas(id),
  codigo text not null,
  peso_kg_unidade numeric not null check (peso_kg_unidade > 0),
  descricao text,
  atualizado_em timestamptz not null default now(),
  primary key (empresa_id, codigo)
);
alter table public.produtos_peso enable row level security;
create policy produtos_peso_sel on public.produtos_peso for select to authenticated using (privado.meu_id() is not null);
create policy produtos_peso_gestor on public.produtos_peso for all to authenticated using (privado.e_gestor()) with check (privado.e_gestor());

-- totais da nota acompanham os itens
create or replace function privado.somar_peso_entrega() returns trigger
language plpgsql security definer set search_path to '' as $$
declare eid bigint := coalesce(new.entrega_id, old.entrega_id);
begin
  update public.entregas e set
    peso_calc_kg = (select sum(i.peso_kg) from public.entrega_itens i where i.entrega_id = eid),
    itens_sem_peso = (select count(*) from public.entrega_itens i where i.entrega_id = eid and i.peso_kg is null)
  where e.id = eid;
  return null;
end $$;
create trigger entrega_itens_peso after insert or update of peso_kg or delete on public.entrega_itens
  for each row execute function privado.somar_peso_entrega();

-- peso cadastrado à mão vale para todos os itens daquele produto (exceto vendidos em KG)
create or replace function privado.aplicar_peso_produto() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  update public.entrega_itens i set peso_kg = round(i.quantidade * new.peso_kg_unidade, 3), peso_origem = 'manual'
    from public.entregas e
   where e.id = i.entrega_id and e.empresa_id = new.empresa_id and i.codigo = new.codigo and upper(coalesce(i.unidade,'')) <> 'KG';
  return new;
end $$;
create trigger produtos_peso_aplicar after insert or update on public.produtos_peso
  for each row execute function privado.aplicar_peso_produto();
--#### 20261224183316 status_cliente_retira
alter table public.entregas drop constraint entregas_status_check;
alter table public.entregas add constraint entregas_status_check check (status in ('pendente','entregue','nao_entregue','parcial','retornar','retirado'));
--#### 20261224183928 entregas_placa_nota
alter table public.entregas add column if not exists placa_nota text;
comment on column public.entregas.placa_nota is 'Placa que veio no XML da nota (só informativo; o veículo real é o da carga)';
--#### 20261224201644 produtos_peso_variavel
create table public.produtos_variavel (
  empresa_id smallint not null references public.empresas(id),
  codigo text not null,
  descricao text,
  atualizado_em timestamptz not null default now(),
  primary key (empresa_id, codigo)
);
comment on table public.produtos_variavel is 'Produtos de peso variável (pesados na separação). Semente: 46 ativos marcados como pesáveis no Velis em 24/12/2026.';
alter table public.produtos_variavel enable row level security;
create policy produtos_variavel_sel on public.produtos_variavel for select to authenticated using (privado.meu_id() is not null);
create policy produtos_variavel_gestor on public.produtos_variavel for all to authenticated using (privado.e_gestor()) with check (privado.e_gestor());
insert into public.produtos_variavel (empresa_id, codigo, descricao) values
(1,'007','MOELA CONGELADO FRANGOESTE/ALLIZ  (K)'), (1,'008','FIGADO CONGELADO FRANGOESTE/ALLIZ (K)'), (1,'019','FILE MIGNON BOVINO 4/5 SEM CORDAO CONGELADO (K)'), (1,'063','CONTRA FILE BOVINO SEM NOIX CONGELADO (K)'), (1,'064','COXÃO MOLE BOVINO CONGELADO (K)'), (1,'065','CONTRA FILET BOVINO  DO CHEF CONGELADO (K)'), (1,'066','PATINHO BOVINO CONGELADO (K) '), (1,'067','LAGARTO BOVINO CONGELADO  (K)'), (1,'072','PALETA SEM MUSCULO BOVINA CONGELADA (K)'), (1,'076','COSTELA BOVINA TIRAS CONGELADA (K)'), (1,'079','FIGADO BOVINO CONGELADO (K)'), (1,'080','MORTADELA MARBA TRADICIONAL  (K)'), (1,'084','MORTADELA DEFUMADA ROYAL MARBA (K)'), (1,'092','QUEIJO MONTANHES SCALA "PARMESÃO" (K)'), (1,'097','COXÃO DURO CONGELADO  (K)'), (1,'098','PEITO BOVINO CONGELADO (K)'), (1,'10116','BACON SADIA  (K) '), (1,'106','CARRE SUINO CONGELADO  DALIA (K)'), (1,'10635','MAMINHA BOVINA CONGELADA (K)'), (1,'10663','PICANHA MONTANA PERDIGÃO VENC 13/01/26 (K)'), (1,'10664','LOMBO SUINO PORCIONADO FRICASA (K)'), (1,'107','BUCHO BOVINO (K)'), (1,'110','COSTELA SUINA CONGELADA DALIA (K) '), (1,'127','PRESUNTO COZIDO SEARA (K)'), (1,'156','MORTADELA DEFUMADA SEARA (K)'), (1,'178','PICANHA SUINA TEMPERADA CONGELADA DALIA (K)'), (1,'248','SOBRE PALETA  SUINA CONGELADA DALIA (K) '), (1,'270','LOMBO SUINO DALIA (K)'), (1,'276','BACON MANTA DALIA (K)'), (1,'277','BISTECA SUINA CONGELADA DALIA (K)'), (1,'278','TOUCINHO BARRIGA  DALIA (K)'), (1,'406','FILET MIGNON SUINO CONGELADO DALIA (K)'), (1,'415','FRALDINHA BOVINA CONGELADA (K)'), (1,'528','TOUCINHO BARRIGA/PANCETA SEARA (K)'), (1,'596','QUEIJO PROVOLONE QUATA 5K  (K)'), (1,'604','QUEIJO GORGONZOLA QUATA 3 K (K)'), (1,'609','QUEIJO PARMESAO QUATA 6K  (K)'), (1,'688','QUEIJO MUSSARELA DALIA (KG)'), (1,'842','CUPIM BOVINO B CONGELADO  (K)'), (1,'854','PERNIL SUINO COM OSSO CONGELADO DALIA (K)'), (1,'875','QUEIJO PARMESAO ESTRELA DA MANTIQUEIRA (K)'), (1,'894','PERNIL SUINO SEM  OSSO CONGELADO DALIA (K)'), (1,'932','ANCHO/FILE DE COSTELA  BOV CONG MATURATTA (K)'), (1,'943','COSTELA MINGA BOVINA CONGELADA (STEAKHOUSE OU DO CHEF) (K)'), (1,'979','COSTELA SUINA TEMPERADA SEM OSSO DALIA  (K)'), (1,'995','QUEIJO MUSSARELLA COYOTE (KG)');
--#### 20261224201723 produtos_variavel_origem
alter table public.produtos_variavel add column origem text not null default 'velis' check (origem in ('velis','manual'));
create table public.sincronizacoes (nome text primary key, ultima_ok timestamptz, ultima_tentativa timestamptz, resultado text);
alter table public.sincronizacoes enable row level security;
create policy sincronizacoes_sel on public.sincronizacoes for select to authenticated using (privado.meu_id() is not null);
insert into public.sincronizacoes (nome, ultima_ok, ultima_tentativa, resultado) values ('pesaveis_velis', now(), now(), '46 produtos pesáveis ativos (carga inicial pelo Claude, 24/12)');
--#### 20261224223553 produtos_peso_velis
create table public.produtos_peso_velis (
  empresa_id smallint not null references public.empresas(id),
  codigo text not null,
  descricao text,
  unidade text not null,
  peso_kg_unidade numeric not null check (peso_kg_unidade > 0),
  atualizado_em timestamptz not null default now(),
  primary key (empresa_id, codigo));
alter table public.produtos_peso_velis enable row level security;
create policy ppv_ler on public.produtos_peso_velis for select to authenticated using (privado.meu_id() is not null);

-- Peso do cadastro do Velis só preenche item que ficou sem peso (ou que já veio do Velis), na mesma unidade da nota.
-- Nunca troca KG da nota, peso à mão nem peso tirado da descrição.
create or replace function privado.aplicar_peso_velis() returns trigger language plpgsql security definer set search_path to '' as $$
declare r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_op = 'DELETE' then
    update public.entrega_itens i set peso_kg = null, peso_origem = null
      from public.entregas e where e.id = i.entrega_id and e.empresa_id = r.empresa_id and i.codigo = r.codigo and i.peso_origem = 'velis';
    return old;
  end if;
  update public.entrega_itens i set peso_kg = round(i.quantidade * r.peso_kg_unidade, 3), peso_origem = 'velis'
    from public.entregas e
   where e.id = i.entrega_id and e.empresa_id = r.empresa_id and i.codigo = r.codigo
     and upper(coalesce(i.unidade,'')) <> 'KG' and upper(trim(coalesce(i.unidade,''))) = upper(trim(r.unidade))
     and (i.peso_kg is null or i.peso_origem = 'velis');
  -- se a unidade mudou no Velis, solta os itens que não batem mais
  update public.entrega_itens i set peso_kg = null, peso_origem = null
    from public.entregas e
   where e.id = i.entrega_id and e.empresa_id = r.empresa_id and i.codigo = r.codigo and i.peso_origem = 'velis'
     and upper(trim(coalesce(i.unidade,''))) <> upper(trim(r.unidade));
  return new;
end $$;
create trigger produtos_peso_velis_aplicar after insert or update or delete on public.produtos_peso_velis
  for each row execute function privado.aplicar_peso_velis();

-- Peso à mão apagado: devolve o item para o Velis/sem peso (hoje não há botão, mas fica coerente)
insert into public.sincronizacoes(nome, resultado) values ('pesos_velis', 'ainda não atualizado') on conflict do nothing;
--#### 20261224223559 produtos_peso_velis_conferir
alter table public.produtos_peso_velis add column a_confirmar text;
--#### 20261224223638 produtos_peso_velis_confirmado
alter table public.produtos_peso_velis add column confirmado_em timestamptz;
create policy ppv_gestor on public.produtos_peso_velis for update to authenticated using (privado.e_gestor()) with check (privado.e_gestor());
--#### 20261224224116 peso_velis_antes_da_descricao
-- Ordem para item que não é KG: 1) à mão; 2) Velis (peso real, mesma unidade); 3) descrição.
create or replace function privado.aplicar_peso_velis() returns trigger language plpgsql security definer set search_path to '' as $$
declare r record;
begin
  if tg_op = 'DELETE' then
    update public.entrega_itens i set peso_kg = null, peso_origem = null
      from public.entregas e where e.id = i.entrega_id and e.empresa_id = old.empresa_id and i.codigo = old.codigo and i.peso_origem = 'velis';
    return old;
  end if;
  r := new;
  update public.entrega_itens i set peso_kg = round(i.quantidade * r.peso_kg_unidade, 3), peso_origem = 'velis'
    from public.entregas e
   where e.id = i.entrega_id and e.empresa_id = r.empresa_id and i.codigo = r.codigo
     and upper(coalesce(i.unidade,'')) <> 'KG' and upper(trim(coalesce(i.unidade,''))) = upper(trim(r.unidade))
     and (i.peso_kg is null or i.peso_origem in ('velis', 'descricao'))
     and not exists (select 1 from public.produtos_peso m where m.empresa_id = r.empresa_id and m.codigo = r.codigo);
  update public.entrega_itens i set peso_kg = null, peso_origem = null
    from public.entregas e
   where e.id = i.entrega_id and e.empresa_id = r.empresa_id and i.codigo = r.codigo and i.peso_origem = 'velis'
     and upper(trim(coalesce(i.unidade,''))) <> upper(trim(r.unidade));
  return new;
end $$;
--#### 20261224231536 teste_cargas_pedidos_velis
-- TESTE (fase 1): sugestão de cargas pelos pedidos do Velis. Só leitura do Velis; não cria carga nem mexe na fila.
create table public.pedidos_velis (
  id bigint primary key,                 -- id do pedido no Velis
  id_erp text,
  enviado_em timestamp not null,         -- sendTime (hora local do pedido)
  cliente_velis_id bigint,
  cnpj text, cliente_nome text, cidade text, uf text, bairro text,
  vendedor_velis_id bigint,
  valor numeric,
  status_aprovacao smallint, status_entrega smallint,
  itens jsonb not null default '[]',      -- última leitura: [{codigo, descricao, unidade, qtd, qtd_faturada, pesavel}]
  itens_originais jsonb,                  -- primeira leitura, antes de faturar (prova de peso)
  primeira_leitura timestamptz not null default now(),
  atualizado_em timestamptz not null default now());
create index on public.pedidos_velis (enviado_em);
create index on public.pedidos_velis (cnpj);
alter table public.pedidos_velis enable row level security;
create policy pv_ler on public.pedidos_velis for select to authenticated using (privado.e_gestor());

create table public.regioes_cidades (
  cidade text primary key,               -- maiúsculas, sem acento
  regiao text not null,
  max_caminhoes smallint,                -- null = quantos precisar
  atualizado_em timestamptz not null default now());
alter table public.regioes_cidades enable row level security;
create policy rc_ler on public.regioes_cidades for select to authenticated using (privado.meu_id() is not null);
create policy rc_gestor on public.regioes_cidades for all to authenticated using (privado.e_gestor()) with check (privado.e_gestor());

create table public.velis_clientes (
  id bigint primary key, cnpj text, nome text, cidade text, uf text, bairro text, atualizado_em timestamptz not null default now());
alter table public.velis_clientes enable row level security;
create policy vc_ler on public.velis_clientes for select to authenticated using (privado.e_gestor());

insert into public.regioes_cidades(cidade, regiao, max_caminhoes) values
 ('UBATUBA','Ubatuba',1),
 ('SAO JOSE DOS CAMPOS','São José',1),('CACAPAVA','São José',1),('JACAREI','São José',1),('JAMBEIRO','São José',1),
 ('CARAGUATATUBA','Litoral Norte',null),('SAO SEBASTIAO','Litoral Norte',null),('ILHABELA','Litoral Norte',null),('PARAIBUNA','Litoral Norte',null),
 ('TAUBATE','Taubaté',null),('TREMEMBE','Taubaté',null),
 ('GUARATINGUETA','Guará / Aparecida / Pinda',2),('APARECIDA','Guará / Aparecida / Pinda',2),('PINDAMONHANGABA','Guará / Aparecida / Pinda',2),
 ('ROSEIRA','Guará / Aparecida / Pinda',2),('POTIM','Guará / Aparecida / Pinda',2),('LORENA','Guará / Aparecida / Pinda',2),
 ('CACHOEIRA PAULISTA','Guará / Aparecida / Pinda',2),('CANAS','Guará / Aparecida / Pinda',2),
 ('CRUZEIRO','Cruzeiro',null),('LAVRINHAS','Cruzeiro',null),('QUELUZ','Cruzeiro',null),('SILVEIRAS','Cruzeiro',null),('AREIAS','Cruzeiro',null),
 ('VIRGINIA','Sul de Minas / Resende',null),('ITANHANDU','Sul de Minas / Resende',null),('PASSA QUATRO','Sul de Minas / Resende',null),
 ('ITAMONTE','Sul de Minas / Resende',null),('POUSO ALTO','Sul de Minas / Resende',null),('RESENDE','Sul de Minas / Resende',null),
 ('CAMPOS DO JORDAO','Campos do Jordão',null),('SANTO ANTONIO DO PINHAL','Campos do Jordão',null),('SAO BENTO DO SAPUCAI','Campos do Jordão',null);
--#### 20261224232814 entregas_pendencia
alter table public.entregas add column pendencia text;
--#### 20261224233644 entregas_saida_prevista
alter table public.entregas add column saida_prevista date;
--#### 20261224234252 entregas_veiculo_previsto
alter table public.entregas add column veiculo_previsto text;
--#### 20261225201913 entregas_devolucao_itens
alter table public.entregas add column if not exists devolucao jsonb, add column if not exists peso_devolvido_kg numeric;
comment on column public.entregas.devolucao is 'Itens que voltaram (parcial/não entregue), marcados pelo motorista: [{n_item,codigo,descricao,unidade,qtd_nota,qtd,kg,estimado}]';
comment on column public.entregas.peso_devolvido_kg is 'Soma do kg dos itens devolvidos (estimado quando há peso variável)';
alter table public.entrega_eventos add column if not exists devolucao jsonb, add column if not exists peso_devolvido_kg numeric;

create or replace function privado.registrar_evento_entrega()
 returns trigger language plpgsql security definer set search_path to ''
as $function$
begin
  if new.status is distinct from old.status or new.marcado_em is distinct from old.marcado_em or new.devolucao is distinct from old.devolucao then
    insert into public.entrega_eventos (entrega_id, status, motivo_id, observacao, marcado_em, latitude, longitude, por, devolucao, peso_devolvido_kg)
    values (new.id, new.status, new.motivo_id, new.observacao, new.marcado_em, new.latitude, new.longitude, coalesce(new.marcado_por, privado.meu_id()), new.devolucao, new.peso_devolvido_kg);
  end if;
  return new;
end $function$;

create or replace function privado.proteger_entrega_motorista()
 returns trigger language plpgsql set search_path to ''
as $function$
begin
  if privado.meu_papel() = 'motorista' then
    if new.carga_id is distinct from old.carga_id or new.cliente_id is distinct from old.cliente_id
       or new.empresa_id is distinct from old.empresa_id or new.valor is distinct from old.valor
       or new.nota_k2 is distinct from old.nota_k2 or new.chave_nfe is distinct from old.chave_nfe
       or new.vendedor_id is distinct from old.vendedor_id
       or new.peso_calc_kg is distinct from old.peso_calc_kg or new.peso_kg is distinct from old.peso_kg or new.volumes is distinct from old.volumes then
      raise exception 'Motorista só pode registrar a entrega';
    end if;
    new.marcado_por := privado.meu_id();
  end if;
  return new;
end $function$;
--#### 20261225205603 cargas_ajudante_motivo_temperatura
alter table public.cargas add column if not exists ajudante text;
comment on column public.cargas.ajudante is 'Ajudante da viagem (texto livre, opcional)';
insert into public.motivos (codigo, descricao, exige_foto, ordem, ativo) values ('temperatura', 'Temperatura (cliente recusou: mercadoria fora da temperatura)', false, 7, true) on conflict do nothing;
update public.motivos set ordem = 8 where codigo = 'outro';
--#### 20261227174541 previsoes_carga
create table public.previsoes_carga (
  id bigint generated always as identity primary key,
  data_viagem date not null,
  regiao text not null,
  veiculo text,
  rota_obs text,
  paradas jsonb not null default '[]'::jsonb,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
comment on table public.previsoes_carga is 'Previsão de carga com ordem de entrega, feita pelos pedidos do Velis antes do faturamento. Não é carga real.';
alter table public.previsoes_carga enable row level security;
create policy pc_ler on public.previsoes_carga for select to authenticated using (privado.e_gestor());
create policy pc_gestor on public.previsoes_carga for all to authenticated using (privado.e_gestor()) with check (privado.e_gestor());
grant select, insert, update, delete on public.previsoes_carga to authenticated;
--#### 20261227175430 veiculos_manutencao
alter table public.veiculos add column em_manutencao boolean not null default false, add column manutencao_obs text, add column manutencao_desde date;
comment on column public.veiculos.em_manutencao is 'Na oficina: fica fora da sugestão/previsão de cargas e aparece com aviso no Romaneio.';
--#### 20261228180206 entregas_rotas

create table public.rotas (
  id bigint generated always as identity primary key,
  nome text not null,
  cidades text[] not null default '{}',          -- na ordem de entrega
  dias_sugeridos int[] not null default '{}',    -- 0=dom..6=sáb; só sugestão, nunca trava
  obs text,
  a_confirmar boolean not null default true,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
alter table public.rotas enable row level security;
create policy rt_ler on public.rotas for select using (privado.meu_id() is not null);
create policy rt_gestor on public.rotas for all using (privado.e_gestor()) with check (privado.e_gestor());

-- coordenada aproximada do centro da cidade: só para medir distância entre rotas (sem serviço externo)
create table public.cidades_coord (
  cidade text primary key, uf text, lat numeric not null, lon numeric not null, fonte text default 'aproximada'
);
alter table public.cidades_coord enable row level security;
create policy cc_ler on public.cidades_coord for select using (privado.meu_id() is not null);
create policy cc_gestor on public.cidades_coord for all using (privado.e_gestor()) with check (privado.e_gestor());

alter table public.cargas add column rota_id bigint references public.rotas(id) on delete set null;

-- PREPARADO (sem regra ativa): cliente que deve ser atendido primeiro
alter table public.clientes add column entregar_primeiro boolean not null default false,
  add column entregar_primeiro_motivo text check (entregar_primeiro_motivo in ('horario','temperatura','outro')),
  add column entregar_primeiro_obs text;

insert into public.cidades_coord (cidade, uf, lat, lon) values
('SAO JOSE DOS CAMPOS','SP',-23.18,-45.88),('JACAREI','SP',-23.30,-45.97),('CACAPAVA','SP',-23.10,-45.71),('JAMBEIRO','SP',-23.25,-45.69),
('TAUBATE','SP',-23.03,-45.56),('TREMEMBE','SP',-22.96,-45.55),('PINDAMONHANGABA','SP',-22.92,-45.46),('ROSEIRA','SP',-22.90,-45.31),
('APARECIDA','SP',-22.85,-45.23),('POTIM','SP',-22.84,-45.25),('GUARATINGUETA','SP',-22.82,-45.19),('LORENA','SP',-22.73,-45.12),
('CANAS','SP',-22.70,-45.05),('CACHOEIRA PAULISTA','SP',-22.67,-45.01),('CRUZEIRO','SP',-22.58,-44.96),('LAVRINHAS','SP',-22.57,-44.90),
('QUELUZ','SP',-22.54,-44.77),('AREIAS','SP',-22.58,-44.70),('SILVEIRAS','SP',-22.66,-44.85),('CAMPOS DO JORDAO','SP',-22.74,-45.59),
('SANTO ANTONIO DO PINHAL','SP',-22.82,-45.66),('SAO BENTO DO SAPUCAI','SP',-22.69,-45.73),('UBATUBA','SP',-23.43,-45.07),
('PARAIBUNA','SP',-23.39,-45.66),('CARAGUATATUBA','SP',-23.62,-45.41),('SAO SEBASTIAO','SP',-23.80,-45.40),('ILHABELA','SP',-23.78,-45.36),
('BANANAL','SP',-22.68,-44.32),('ARAPEI','SP',-22.67,-44.44),('SAO JOSE DO BARREIRO','SP',-22.64,-44.58),('RESENDE','RJ',-22.47,-44.45),
('ITATIAIA','RJ',-22.49,-44.56),('BARRA MANSA','RJ',-22.54,-44.17),('VOLTA REDONDA','RJ',-22.52,-44.10),('ITAMONTE','MG',-22.28,-44.87),
('ITANHANDU','MG',-22.30,-44.94),('PASSA QUATRO','MG',-22.39,-44.97),('POUSO ALTO','MG',-22.20,-44.97),('VIRGINIA','MG',-22.33,-45.10);

-- rascunho tirado das regiões do app; ordem das cidades a confirmar
insert into public.rotas (nome, cidades, dias_sugeridos, obs) values
('São José', '{SAO JOSE DOS CAMPOS,JACAREI,JAMBEIRO,CACAPAVA}', '{}', 'Rascunho tirado das regiões do app'),
('Taubaté', '{TAUBATE,TREMEMBE}', '{}', 'Rascunho tirado das regiões do app'),
('Guará / Aparecida / Pinda', '{PINDAMONHANGABA,ROSEIRA,APARECIDA,POTIM,GUARATINGUETA,LORENA,CANAS,CACHOEIRA PAULISTA}', '{}', 'Rascunho; até 2 caminhões'),
('Cruzeiro', '{CACHOEIRA PAULISTA,CRUZEIRO,LAVRINHAS,QUELUZ,AREIAS,SILVEIRAS}', '{}', 'Rascunho tirado das regiões do app'),
('Campos do Jordão', '{SANTO ANTONIO DO PINHAL,CAMPOS DO JORDAO,SAO BENTO DO SAPUCAI}', '{}', 'Rascunho tirado das regiões do app'),
('Ubatuba', '{PARAIBUNA,UBATUBA}', '{2,5}', 'Rascunho; desce pela Tamoios'),
('Litoral Norte', '{CARAGUATATUBA,SAO SEBASTIAO,ILHABELA}', '{}', 'Rascunho tirado das regiões do app'),
('Sul de Minas / Resende', '{ITATIAIA,RESENDE,BARRA MANSA,VOLTA REDONDA,PASSA QUATRO,ITANHANDU,POUSO ALTO,VIRGINIA,ITAMONTE}', '{}', 'Rascunho tirado das regiões do app'),
('Bananal / Arapeí / Barreiro', '{SAO JOSE DO BARREIRO,ARAPEI,BANANAL}', '{}', 'Sem dia fixo, 1-2x por semana');
--#### (colunas criadas fora das migrações)
alter table public.rotas add column bairros jsonb not null default '{}', add column ufs text[] not null default '{}', add column cnpjs text[] not null default '{}', add column cidades_vencem_redes text[] not null default '{}';
--#### 20261228180644 cargas_saida_ordem

alter table public.cargas add column saiu_em timestamptz, add column saiu_por uuid references public.pessoas(id);

create table public.carga_eventos (
  id bigint generated always as identity primary key,
  carga_id bigint not null references public.cargas(id) on delete cascade,
  tipo text not null check (tipo in ('saida','ordem')),
  em timestamptz not null default now(),
  pessoa_id uuid references public.pessoas(id)
);
alter table public.carga_eventos enable row level security;
create policy ce_ler on public.carga_eventos for select using (privado.e_gestor() or exists (select 1 from public.cargas c where c.id = carga_id and c.motorista_id = privado.meu_id()));

create or replace function privado.registrar_saida_carga() returns trigger language plpgsql security definer set search_path = public, privado as $$
begin
  if new.saiu_em is distinct from old.saiu_em and new.saiu_em is not null then
    insert into public.carga_eventos (carga_id, tipo, em, pessoa_id) values (new.id, 'saida', new.saiu_em, privado.meu_id());
  end if;
  return new;
end $$;
create trigger cargas_saida after update of saiu_em on public.cargas for each row execute function privado.registrar_saida_carga();

create or replace function privado.registrar_ordem_apos_saida() returns trigger language plpgsql security definer set search_path = public, privado as $$
begin
  if new.ordem is distinct from old.ordem and new.carga_id is not null and new.carga_id = old.carga_id
     and exists (select 1 from public.cargas c where c.id = new.carga_id and c.saiu_em is not null and c.saiu_em < now())
     and not exists (select 1 from public.carga_eventos e where e.carga_id = new.carga_id and e.tipo = 'ordem' and e.em > now() - interval '1 minute') then
    insert into public.carga_eventos (carga_id, tipo, pessoa_id) values (new.carga_id, 'ordem', privado.meu_id());
  end if;
  return new;
end $$;
create trigger entregas_ordem_saida after update of ordem on public.entregas for each row execute function privado.registrar_ordem_apos_saida();
--#### 20261229214102 pesagem_e_tv

alter table public.pessoas drop constraint if exists pessoas_papel_check;
alter table public.pessoas add constraint pessoas_papel_check check (papel in ('motorista','vendedor','gestor','logistica','operador','tv'));

-- quem não é gestor só muda as próprias preferências de aviso (antes podia trocar o próprio papel)
create or replace function privado.proteger_pessoa() returns trigger language plpgsql set search_path to '' as $$
begin
  if auth.uid() is not null and not privado.e_gestor() and (
     new.papel is distinct from old.papel or new.ativo is distinct from old.ativo or new.nome is distinct from old.nome
     or new.email is distinct from old.email or new.usuario is distinct from old.usuario or new.nome_k2 is distinct from old.nome_k2
     or new.placa is distinct from old.placa or new.velis_user_id is distinct from old.velis_user_id or new.id is distinct from old.id
     or (old.auth_user_id is not null and new.auth_user_id is distinct from old.auth_user_id)) then
    raise exception 'Só a gestão altera este cadastro';
  end if;
  return new;
end $$;
create trigger pessoas_proteger before update on public.pessoas for each row execute function privado.proteger_pessoa();

alter table public.pedidos_velis add column if not exists obs text, add column if not exists sumiu_em timestamptz;
comment on column public.pedidos_velis.obs is 'Observação do pedido no Velis (notes + notesErp). Null = ainda não lida; vazio = sem observação.';
comment on column public.pedidos_velis.sumiu_em is 'Quando o pedido deixou de aparecer no Velis (cancelado/apagado).';

create table public.pesagens (
  pedido_id bigint primary key references public.pedidos_velis(id) on delete cascade,
  status text check (status in ('pesando','pesado')),
  iniciado_em timestamptz, iniciado_por uuid references public.pessoas(id) on delete set null,
  concluido_em timestamptz, concluido_por uuid references public.pessoas(id) on delete set null,
  liberado_em timestamptz, liberado_por uuid references public.pessoas(id) on delete set null,
  reservado_em timestamptz, reservado_por uuid references public.pessoas(id) on delete set null,
  nota_k2 text, faturado_em timestamptz, faturado_por uuid references public.pessoas(id) on delete set null,
  atualizado_em timestamptz not null default now());
create table public.pesagem_itens (
  pedido_id bigint not null references public.pesagens(pedido_id) on delete cascade,
  chave text not null, codigo text not null, qtd_pedido numeric not null,
  peso_kg numeric not null check (peso_kg > 0 and peso_kg <= 5000), complemento text, confirmado boolean not null default false,
  por uuid references public.pessoas(id) on delete set null, em timestamptz not null default now(),
  primary key (pedido_id, chave));
create table public.pesagem_eventos (
  id bigint generated always as identity primary key, pedido_id bigint not null references public.pedidos_velis(id) on delete cascade,
  tipo text not null, detalhe jsonb, por uuid references public.pessoas(id) on delete set null, em timestamptz not null default now());
create index on public.pesagem_eventos (pedido_id);
alter table public.pesagens enable row level security;
alter table public.pesagem_itens enable row level security;
alter table public.pesagem_eventos enable row level security;
create policy pesagens_ler on public.pesagens for select to authenticated using (privado.e_gestor());
create policy pesagem_itens_ler on public.pesagem_itens for select to authenticated using (privado.e_gestor());
create policy pesagem_eventos_ler on public.pesagem_eventos for select to authenticated using (privado.e_gestor());
revoke all on public.pesagens, public.pesagem_itens, public.pesagem_eventos from anon, authenticated;
grant select on public.pesagens, public.pesagem_itens, public.pesagem_eventos to authenticated;

insert into public.sincronizacoes (nome, resultado) values ('pedidos_velis_auto', 'ainda não rodou') on conflict do nothing;

-- 1 = segurar (não pesar nem faturar sem conferir); 2 = juntar com outro pedido (conferir antes da nota); 0 = livre
create or replace function privado.obs_alerta(t text) returns int language sql immutable set search_path to '' as $$
  select case when t ~* 'aguardando|reservar|mandar quando|cancelar|vou levar|vai retirar|(para|pra) (segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo|amanh|[0-9]{1,2}/[0-9])|(segunda|ter[cç]a|quarta|quinta|sexta)-feira' then 1
              when t ~* 'acrescentar|incluir|complement' then 2 else 0 end $$;

create or replace function privado.itens_pedido(itens jsonb) returns table (ord bigint, chave text, codigo text, descricao text, unidade text, qtd numeric, pesavel boolean, obs text, obs_produto text)
language sql stable security definer set search_path to '' as $$
  select x.ord, x.codigo || '#' || row_number() over (partition by x.codigo order by x.ord), x.codigo, x.i->>'descricao', x.i->>'unidade', (x.i->>'qtd')::numeric,
    coalesce((x.i->>'pesavel')::boolean, false) or exists (select 1 from public.produtos_variavel v where v.empresa_id = 1 and v.codigo = x.codigo),
    nullif(trim(x.i->>'obs'), ''), nullif(trim(x.i->>'obs_produto'), '')
  from (select e.i, e.ord, e.i->>'codigo' as codigo from jsonb_array_elements(coalesce(itens, '[]'::jsonb)) with ordinality e(i, ord)) x
  order by x.ord $$;

create or replace function privado.exigir_papel(variadic papeis text[]) returns uuid language plpgsql stable security definer set search_path to '' as $$
begin
  if not coalesce(privado.meu_papel() = any(papeis), false) then raise exception 'Sem permissão' using errcode = '42501'; end if;
  return privado.meu_id();
end $$;

-- pedidos abertos dos últimos 7 dias, sem valor; só_pesaveis = true para operador e TV
create or replace function privado.pedidos_abertos(so_pesaveis boolean, com_obs boolean) returns jsonb language sql stable security definer set search_path to '' as $$
  with p as (
    select v.*, s.status, s.liberado_em, s.reservado_em, s.reservado_por, s.concluido_em, privado.obs_alerta(v.obs) as alerta
    from public.pedidos_velis v left join public.pesagens s on s.pedido_id = v.id
    where v.status_aprovacao = 102 and v.sumiu_em is null and s.nota_k2 is null and v.cliente_velis_id is not null
      and v.enviado_em >= (now() at time zone 'America/Sao_Paulo') - interval '7 days'),
  i as (
    select p.id, t.ord, t.pesavel, t.chave, t.qtd, w.confirmado and w.qtd_pedido = t.qtd as ok,
      jsonb_build_object('chave', t.chave, 'codigo', t.codigo, 'descricao', t.descricao, 'unidade', t.unidade, 'qtd', t.qtd, 'pesavel', t.pesavel,
        'obs', t.obs, 'obs_produto', case when com_obs then t.obs_produto end,
        'peso', case when w.qtd_pedido = t.qtd then w.peso_kg end, 'complemento', case when w.qtd_pedido = t.qtd then w.complemento end,
        'ok', coalesce(w.confirmado and w.qtd_pedido = t.qtd, false), 'mudou', coalesce(w.qtd_pedido <> t.qtd, false)) as j
    from p cross join lateral privado.itens_pedido(p.itens) t
    left join public.pesagem_itens w on w.pedido_id = p.id and w.chave = t.chave),
  a as (select id, count(*) filter (where pesavel) as np, count(*) filter (where not pesavel) as nn, bool_and(coalesce(ok, false)) filter (where pesavel) as tudo_ok,
      jsonb_agg(j order by ord) filter (where pesavel or not so_pesaveis) as itens from i group by id)
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'numero', p.id_erp, 'enviado_em', p.enviado_em, 'cliente', p.cliente_nome, 'cnpj', p.cnpj, 'cidade', p.cidade, 'uf', p.uf,
      'obs', case when com_obs then nullif(p.obs, '') end, 'alerta', p.alerta, 'liberado', p.liberado_em is not null, 'pesaveis', a.np, 'outros', a.nn, 'itens', a.itens,
      'concluido_em', p.concluido_em,
      'reservado_por', case when p.reservado_em > now() - interval '30 minutes' then (select nome from public.pessoas where id = p.reservado_por) end,
      'reserva_minha', coalesce(p.reservado_por = privado.meu_id() and p.reservado_em > now() - interval '30 minutes', false),
      'situacao', case
        when a.np = 0 then case when p.alerta > 0 and p.liberado_em is null then 'conferir' else 'livre' end
        when p.status = 'pesado' and a.tudo_ok then 'pesado'
        when p.status = 'pesado' then 'mudou'
        when p.alerta = 1 and p.liberado_em is null then 'conferir'
        when p.status = 'pesando' then 'pesando' else 'aguardando' end) order by p.enviado_em), '[]'::jsonb)
  from p join a on a.id = p.id where not so_pesaveis or a.np > 0 $$;

create or replace function public.pesagem_lista() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('operador', 'tv', 'gestor', 'logistica');
  return jsonb_build_object('pedidos', privado.pedidos_abertos(true, privado.meu_papel() <> 'tv'),
    'lido_em', (select ultima_ok from public.sincronizacoes where nome = 'pedidos_velis_auto'));
end $$;
create or replace function public.faturar_lista() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('gestor', 'logistica');
  return jsonb_build_object('pedidos', privado.pedidos_abertos(false, true),
    'lido_em', (select ultima_ok from public.sincronizacoes where nome = 'pedidos_velis_auto'));
end $$;

create or replace function privado.pedido_aberto(p_id bigint) returns public.pedidos_velis language plpgsql security definer set search_path to '' as $$
declare v public.pedidos_velis;
begin
  select * into v from public.pedidos_velis where id = p_id for update;
  if not found or v.sumiu_em is not null then raise exception 'Pedido não encontrado'; end if;
  if v.status_aprovacao is distinct from 102 or exists (select 1 from public.pesagens where pedido_id = p_id and nota_k2 is not null) then raise exception 'Este pedido já foi faturado'; end if;
  return v;
end $$;

create or replace function public.pesagem_salvar_item(p_pedido bigint, p_chave text, p_qtd numeric, p_peso numeric, p_complemento text, p_confirmado boolean) returns void
language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('operador', 'gestor', 'logistica'); v public.pedidos_velis; t record; s public.pesagens;
begin
  v := privado.pedido_aberto(p_pedido);
  select * into t from privado.itens_pedido(v.itens) x where x.chave = p_chave and x.pesavel;
  if not found then raise exception 'Item não encontrado no pedido. Atualize a tela'; end if;
  if t.qtd is distinct from p_qtd then raise exception 'O pedido mudou no Velis. Atualize a tela'; end if;
  if p_peso is null or p_peso <= 0 or p_peso > 5000 then raise exception 'Peso inválido'; end if;
  insert into public.pesagens (pedido_id) values (p_pedido) on conflict do nothing;
  select * into s from public.pesagens where pedido_id = p_pedido;
  if privado.obs_alerta(v.obs) = 1 and s.liberado_em is null then raise exception 'Confira a observação antes de pesar'; end if;
  if s.status = 'pesado' then raise exception 'Pesagem já concluída. Reabra para corrigir'; end if;
  update public.pesagens set status = 'pesando', iniciado_em = coalesce(iniciado_em, now()), iniciado_por = coalesce(iniciado_por, eu), atualizado_em = now() where pedido_id = p_pedido;
  insert into public.pesagem_itens (pedido_id, chave, codigo, qtd_pedido, peso_kg, complemento, confirmado, por, em)
  values (p_pedido, p_chave, t.codigo, t.qtd, round(p_peso, 3), nullif(left(trim(p_complemento), 80), ''), p_confirmado, eu, now())
  on conflict (pedido_id, chave) do update set qtd_pedido = excluded.qtd_pedido, peso_kg = excluded.peso_kg, complemento = excluded.complemento, confirmado = excluded.confirmado, por = eu, em = now();
  insert into public.pesagem_eventos (pedido_id, tipo, detalhe, por) values (p_pedido, 'item', jsonb_build_object('chave', p_chave, 'pedido', t.qtd, 'peso', round(p_peso, 3), 'complemento', p_complemento, 'confirmado', p_confirmado), eu);
end $$;

create or replace function public.pesagem_concluir(p_pedido bigint) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('operador', 'gestor', 'logistica'); v public.pedidos_velis;
begin
  v := privado.pedido_aberto(p_pedido);
  if not exists (select 1 from public.pesagens where pedido_id = p_pedido and status = 'pesando') then raise exception 'Este pedido não está em pesagem'; end if;
  if exists (select 1 from privado.itens_pedido(v.itens) t left join public.pesagem_itens w on w.pedido_id = p_pedido and w.chave = t.chave
             where t.pesavel and not coalesce(w.confirmado and w.qtd_pedido = t.qtd, false)) then raise exception 'Falta confirmar o peso de algum item'; end if;
  delete from public.pesagem_itens w where w.pedido_id = p_pedido and not exists (select 1 from privado.itens_pedido(v.itens) t where t.chave = w.chave and t.pesavel);
  update public.pesagens set status = 'pesado', concluido_em = now(), concluido_por = eu, atualizado_em = now() where pedido_id = p_pedido;
  insert into public.pesagem_eventos (pedido_id, tipo, por) values (p_pedido, 'concluida', eu);
end $$;

create or replace function public.pesagem_reabrir(p_pedido bigint) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('operador', 'gestor', 'logistica');
begin
  perform privado.pedido_aberto(p_pedido);
  if exists (select 1 from public.pesagens where pedido_id = p_pedido and reservado_em > now() - interval '30 minutes' and reservado_por is distinct from eu) then
    raise exception 'O faturamento já está com este pedido. Fale com quem está faturando'; end if;
  update public.pesagens set status = 'pesando', concluido_em = null, concluido_por = null, atualizado_em = now() where pedido_id = p_pedido and status = 'pesado';
  if not found then raise exception 'Este pedido não está pesado'; end if;
  insert into public.pesagem_eventos (pedido_id, tipo, por) values (p_pedido, 'reaberta', eu);
end $$;

create or replace function public.pesagem_liberar(p_pedido bigint) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('operador', 'gestor', 'logistica');
begin
  perform privado.pedido_aberto(p_pedido);
  insert into public.pesagens (pedido_id, liberado_em, liberado_por) values (p_pedido, now(), eu)
  on conflict (pedido_id) do update set liberado_em = now(), liberado_por = eu, atualizado_em = now();
  insert into public.pesagem_eventos (pedido_id, tipo, por) values (p_pedido, 'observacao_conferida', eu);
end $$;

create or replace function public.faturar_reservar(p_pedido bigint, p_reservar boolean) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); s public.pesagens;
begin
  perform privado.pedido_aberto(p_pedido);
  insert into public.pesagens (pedido_id) values (p_pedido) on conflict do nothing;
  select * into s from public.pesagens where pedido_id = p_pedido;
  if s.reservado_em > now() - interval '30 minutes' and s.reservado_por is distinct from eu then raise exception 'Outra pessoa já está faturando este pedido'; end if;
  update public.pesagens set reservado_em = case when p_reservar then now() end, reservado_por = case when p_reservar then eu end, atualizado_em = now() where pedido_id = p_pedido;
end $$;

create or replace function public.faturar_informar_nota(p_pedido bigint, p_nota text) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); n text := regexp_replace(coalesce(p_nota, ''), '\D', '', 'g'); sit text;
begin
  perform privado.pedido_aberto(p_pedido);
  if length(n) not between 4 and 9 then raise exception 'Escreva o número da nota do K2'; end if;
  select x->>'situacao' into sit from jsonb_array_elements(privado.pedidos_abertos(false, false)) x where (x->>'id')::bigint = p_pedido;
  if sit is null or sit not in ('livre', 'pesado') then raise exception 'Este pedido ainda não está pronto para faturar'; end if;
  insert into public.pesagens (pedido_id) values (p_pedido) on conflict do nothing;
  if exists (select 1 from public.pesagens where pedido_id = p_pedido and reservado_em > now() - interval '30 minutes' and reservado_por is distinct from eu) then raise exception 'Outra pessoa já está faturando este pedido'; end if;
  update public.pesagens set nota_k2 = n, faturado_em = now(), faturado_por = eu, reservado_em = null, reservado_por = null, atualizado_em = now() where pedido_id = p_pedido;
  insert into public.pesagem_eventos (pedido_id, tipo, detalhe, por) values (p_pedido, 'nota_informada', jsonb_build_object('nota', n), eu);
end $$;

create or replace function public.faturar_desfazer_nota(p_pedido bigint) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); n text;
begin
  select nota_k2 into n from public.pesagens where pedido_id = p_pedido and nota_k2 is not null for update;
  if not found then raise exception 'Este pedido não tem nota informada'; end if;
  update public.pesagens set nota_k2 = null, faturado_em = null, faturado_por = null, atualizado_em = now() where pedido_id = p_pedido;
  insert into public.pesagem_eventos (pedido_id, tipo, detalhe, por) values (p_pedido, 'nota_desfeita', jsonb_build_object('nota', n), eu);
end $$;

revoke execute on function public.pesagem_lista(), public.faturar_lista(), public.pesagem_salvar_item(bigint, text, numeric, numeric, text, boolean), public.pesagem_concluir(bigint), public.pesagem_reabrir(bigint),
  public.pesagem_liberar(bigint), public.faturar_reservar(bigint, boolean), public.faturar_informar_nota(bigint, text), public.faturar_desfazer_nota(bigint) from public, anon;
grant execute on function public.pesagem_lista(), public.faturar_lista(), public.pesagem_salvar_item(bigint, text, numeric, numeric, text, boolean), public.pesagem_concluir(bigint), public.pesagem_reabrir(bigint),
  public.pesagem_liberar(bigint), public.faturar_reservar(bigint, boolean), public.faturar_informar_nota(bigint, text), public.faturar_desfazer_nota(bigint) to authenticated;
--#### 20261229214515 pesagem_reconferir_observacao

-- observação alterada no Velis depois de conferida volta a pedir conferência
create or replace function privado.observacao_mudou() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  update public.pesagens set liberado_em = null, liberado_por = null, atualizado_em = now() where pedido_id = new.id and liberado_em is not null;
  return null;
end $$;
create trigger pedidos_velis_obs after update of obs on public.pedidos_velis for each row when (old.obs is not null and old.obs is distinct from new.obs) execute function privado.observacao_mudou();
--#### 20261229222337 pedidos_santa_massa

create table public.pedidos_sm (
  pedido text primary key, cliente text not null, cidade text, uf text, liberado boolean not null default true, previsto text,
  itens jsonb not null default '[]'::jsonb, primeira_leitura timestamptz not null default now(), lido_em timestamptz not null default now(), saiu_em timestamptz);
comment on table public.pedidos_sm is 'Pedidos a faturar da Santa Massa, lidos do portal (só consulta). Só logística: sem valor. itens = [{codigo,nome,cx,kg}]. saiu_em = deixou de aparecer na lista a faturar.';
alter table public.pedidos_sm enable row level security;
create policy pedidos_sm_ler on public.pedidos_sm for select to authenticated using (privado.e_gestor());
revoke all on public.pedidos_sm from anon, authenticated;
grant select on public.pedidos_sm to authenticated;
insert into public.sincronizacoes (nome, resultado) values ('pedidos_sm', 'ainda não lido') on conflict do nothing;

-- grava uma leitura inteira da lista "a faturar"; quem não veio saiu da lista. Só roda pelo banco (sem acesso pela API).
create or replace function privado.sm_gravar_leitura(p jsonb, p_em timestamptz default now()) returns text language plpgsql set search_path to '' as $$
declare n int; s int; r text;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) = 0 then raise exception 'Leitura vazia: nada foi alterado'; end if;
  insert into public.pedidos_sm as t (pedido, cliente, cidade, uf, liberado, previsto, itens, primeira_leitura, lido_em)
  select x->>'pedido', x->>'cliente', x->>'cidade',
    coalesce(x->>'uf', (select c.uf from public.velis_clientes c where c.cidade = x->>'cidade' and c.uf is not null group by c.uf order by count(*) desc limit 1)),
    coalesce((x->>'liberado')::boolean, true), x->>'previsto', x->'itens', p_em, p_em
  from jsonb_array_elements(p) x
  on conflict (pedido) do update set cliente = excluded.cliente, cidade = excluded.cidade, uf = excluded.uf, liberado = excluded.liberado, previsto = excluded.previsto, itens = excluded.itens, lido_em = excluded.lido_em, saiu_em = null;
  get diagnostics n = row_count;
  update public.pedidos_sm set saiu_em = p_em where saiu_em is null and lido_em < p_em; get diagnostics s = row_count;
  r := n || ' pedidos a faturar; ' || s || ' saíram da lista';
  update public.sincronizacoes set ultima_ok = p_em, ultima_tentativa = p_em, resultado = r where nome = 'pedidos_sm';
  return r;
end $$;
revoke all on function privado.sm_gravar_leitura(jsonb, timestamptz) from public, anon, authenticated;

create or replace function public.pesagem_lista() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('operador', 'tv', 'gestor', 'logistica');
  return jsonb_build_object('pedidos', privado.pedidos_abertos(true, privado.meu_papel() <> 'tv'),
    'lido_em', (select ultima_ok from public.sincronizacoes where nome = 'pedidos_velis_auto'),
    'sm_lido_em', (select ultima_ok from public.sincronizacoes where nome = 'pedidos_sm'),
    'sm', (select coalesce(jsonb_agg(jsonb_build_object('pedido', pedido, 'cliente', cliente, 'cidade', cidade, 'uf', uf, 'itens', itens) order by cidade, cliente), '[]'::jsonb)
           from public.pedidos_sm where saiu_em is null and liberado));
end $$;
--#### 20261229222548 pedidos_sm_cnpj_e_data

alter table public.pedidos_sm add column cnpj text;
comment on column public.pedidos_sm.previsto is 'Data (AAAA-MM-DD) para faturar, quando o pedido está prorrogado: entra na TV e na carga a partir desse dia.';
create or replace function privado.sm_gravar_leitura(p jsonb, p_em timestamptz default now()) returns text language plpgsql set search_path to '' as $$
declare n int; s int; r text;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) = 0 then raise exception 'Leitura vazia: nada foi alterado'; end if;
  if exists (select 1 from jsonb_array_elements(p) x where x->>'previsto' is not null and x->>'previsto' !~ '^\d{4}-\d{2}-\d{2}$') then raise exception 'previsto precisa ser AAAA-MM-DD'; end if;
  insert into public.pedidos_sm as t (pedido, cliente, cnpj, cidade, uf, liberado, previsto, itens, primeira_leitura, lido_em)
  select x->>'pedido', x->>'cliente', nullif(regexp_replace(coalesce(x->>'cnpj', ''), '\D', '', 'g'), ''), x->>'cidade',
    coalesce(x->>'uf', (select c.uf from public.velis_clientes c where c.cidade = x->>'cidade' and c.uf is not null group by c.uf order by count(*) desc limit 1)),
    coalesce((x->>'liberado')::boolean, true), x->>'previsto', x->'itens', p_em, p_em
  from jsonb_array_elements(p) x
  on conflict (pedido) do update set cliente = excluded.cliente, cnpj = excluded.cnpj, cidade = excluded.cidade, uf = excluded.uf, liberado = excluded.liberado, previsto = excluded.previsto, itens = excluded.itens, lido_em = excluded.lido_em, saiu_em = null;
  get diagnostics n = row_count;
  update public.pedidos_sm set saiu_em = p_em where saiu_em is null and lido_em < p_em; get diagnostics s = row_count;
  r := n || ' pedidos a faturar; ' || s || ' saíram da lista';
  update public.sincronizacoes set ultima_ok = p_em, ultima_tentativa = p_em, resultado = r where nome = 'pedidos_sm';
  return r;
end $$;
create or replace function public.pesagem_lista() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('operador', 'tv', 'gestor', 'logistica');
  return jsonb_build_object('pedidos', privado.pedidos_abertos(true, privado.meu_papel() <> 'tv'),
    'lido_em', (select ultima_ok from public.sincronizacoes where nome = 'pedidos_velis_auto'),
    'sm_lido_em', (select ultima_ok from public.sincronizacoes where nome = 'pedidos_sm'),
    'sm', (select coalesce(jsonb_agg(jsonb_build_object('pedido', pedido, 'cliente', cliente, 'cnpj', cnpj, 'cidade', cidade, 'uf', uf, 'itens', itens) order by cidade, cliente), '[]'::jsonb)
           from public.pedidos_sm where saiu_em is null and (liberado or previsto <= to_char(now() at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'))));
end $$;
--#### 20261229223719 notas_santa_massa

create table public.notas_sm (
  nota text primary key, emissao date not null, tipo text, cliente text not null, cnpj text, cidade text, uf text,
  itens jsonb not null default '[]'::jsonb, lido_em timestamptz not null default now(), saiu_em timestamptz);
comment on table public.notas_sm is 'Notas emitidas pela Santa Massa, lidas do portal (só consulta), sem valor. O XML importado continua sendo a fonte para a carga; aqui serve para separar e sugerir a carga antes dele.';
create index on public.notas_sm (emissao);
alter table public.notas_sm enable row level security;
create policy notas_sm_ler on public.notas_sm for select to authenticated using (privado.e_gestor());
revoke all on public.notas_sm from anon, authenticated;
grant select on public.notas_sm to authenticated;

create or replace function privado.sm_itens(t text) returns jsonb language plpgsql immutable set search_path to '' as $$
declare r jsonb; ruim text;
begin
  with p(cod, nome, kg) as (values ('T4','P. Alho Trd 400 g',4),('P4','P. Alho Pic 400 g',4),('T2','P. Alho Trd 240 g',2.4),('PP','P. Pepperoni 240 g',2.4),('B3','P. Alho Bol Trd 300 g',3),
      ('DB','P. Doce Bolinha 300 g',3),('PU','Pururuca Tradicional 20x40 g',0.8),('PD','Pururuca Defumada 20x40 g',0.8),('PL','Pururuca Limão 20x40 g',0.8)),
    i as (select split_part(x, ':', 1) cod, split_part(x, ':', 2)::numeric cx from unnest(string_to_array(t, ',')) x)
  select jsonb_agg(jsonb_build_object('codigo', i.cod, 'nome', p.nome, 'cx', i.cx, 'kg', i.cx * p.kg)), string_agg(i.cod, ',') filter (where p.cod is null) into r, ruim from i left join p using (cod);
  if ruim is not null then raise exception 'Produto sem cadastro: %', ruim; end if;
  return coalesce(r, '[]'::jsonb);
end $$;
-- uma linha por nota: nota|tipo|cliente|cnpj|CIDADE|UF|T4:2,P4:1 (leitura inteira do dia; nota que não veio foi cancelada)
create or replace function privado.sm_gravar_notas(p_dia date, p text, p_em timestamptz default now()) returns text language plpgsql set search_path to '' as $$
declare n int; s int;
begin
  if coalesce(trim(p), '') = '' then raise exception 'Leitura vazia: nada foi alterado'; end if;
  if exists (select 1 from regexp_split_to_table(trim(p), E'\n') l where array_length(string_to_array(l, '|'), 1) <> 7) then raise exception 'Linha fora do formato'; end if;
  insert into public.notas_sm (nota, emissao, tipo, cliente, cnpj, cidade, uf, itens, lido_em)
  select trim(a[1]), p_dia, a[2], trim(a[3]), nullif(regexp_replace(a[4], '\D', '', 'g'), ''), a[5], a[6], privado.sm_itens(trim(a[7])), p_em
  from (select string_to_array(l, '|') a from regexp_split_to_table(trim(p), E'\n') l) x
  on conflict (nota) do update set emissao = excluded.emissao, tipo = excluded.tipo, cliente = excluded.cliente, cnpj = excluded.cnpj, cidade = excluded.cidade, uf = excluded.uf, itens = excluded.itens, lido_em = excluded.lido_em, saiu_em = null;
  get diagnostics n = row_count;
  update public.notas_sm set saiu_em = p_em where emissao = p_dia and saiu_em is null and lido_em < p_em; get diagnostics s = row_count;
  return n || ' notas de ' || to_char(p_dia, 'DD/MM') || '; ' || s || ' saíram';
end $$;
revoke all on function privado.sm_gravar_notas(date, text, timestamptz) from public, anon, authenticated;

-- a faturar + notas do último dia lido (até 4 dias atrás) que ainda não estão em carga que já saiu
create or replace function privado.sm_para_separar() returns jsonb language sql stable security definer set search_path to '' as $$
  with h as (select (now() at time zone 'America/Sao_Paulo')::date d), u as (select max(emissao) d from public.notas_sm, h where saiu_em is null and emissao >= h.d - 4)
  select coalesce(jsonb_agg(x order by x->>'cidade', x->>'cliente'), '[]'::jsonb) from (
    select jsonb_build_object('pedido', pedido, 'cliente', cliente, 'cnpj', cnpj, 'cidade', cidade, 'uf', uf, 'itens', itens) x
      from public.pedidos_sm, h where saiu_em is null and (liberado or previsto <= h.d::text)
    union all
    select jsonb_build_object('nota', n.nota, 'emissao', n.emissao, 'cliente', n.cliente, 'cnpj', n.cnpj, 'cidade', n.cidade, 'uf', n.uf, 'itens', n.itens)
      from public.notas_sm n, u where n.saiu_em is null and n.emissao = u.d
      and not exists (select 1 from public.entregas e join public.cargas c on c.id = e.carga_id where e.empresa_id = 2 and ltrim(e.nota_k2, '0') = n.nota and c.saiu_em is not null)) t $$;
create or replace function public.pesagem_lista() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('operador', 'tv', 'gestor', 'logistica');
  return jsonb_build_object('pedidos', privado.pedidos_abertos(true, privado.meu_papel() <> 'tv'),
    'lido_em', (select ultima_ok from public.sincronizacoes where nome = 'pedidos_velis_auto'),
    'sm_lido_em', (select ultima_ok from public.sincronizacoes where nome = 'pedidos_sm'), 'sm', privado.sm_para_separar());
end $$;
--#### 20261229230615 sm_itens_farofa_cebola
create or replace function privado.sm_itens(t text) returns jsonb language plpgsql immutable set search_path to '' as $$
declare r jsonb; ruim text;
begin
  -- kg = peso líquido; o app usa o bruto (BRUTO_SM). Pão de cebola ainda sem peso.
  with p(cod, nome, kg) as (values ('T4','P. Alho Trd 400 g',4),('P4','P. Alho Pic 400 g',4),('T2','P. Alho Trd 240 g',2.4),('PP','P. Pepperoni 240 g',2.4),('B3','P. Alho Bol Trd 300 g',3),
      ('DB','P. Doce Bolinha 300 g',3),('PU','Pururuca Tradicional 20x40 g',0.8),('PD','Pururuca Defumada 20x40 g',0.8),('PL','Pururuca Limão 20x40 g',0.8),
      ('FT','Farofa Trd 20x200 g',4),('FP','Farofa Pic 20x200 g',4),('PC','Pão de cebola',null::numeric)),
    i as (select split_part(x, ':', 1) cod, split_part(x, ':', 2)::numeric cx from unnest(string_to_array(t, ',')) x)
  select jsonb_agg(jsonb_build_object('codigo', i.cod, 'nome', p.nome, 'cx', i.cx, 'kg', i.cx * p.kg)), string_agg(i.cod, ',') filter (where p.cod is null) into r, ruim from i left join p using (cod);
  if ruim is not null then raise exception 'Produto sem cadastro: %', ruim; end if;
  return coalesce(r, '[]'::jsonb);
end $$;
--#### 20261230025910 fila_pedidos_colunas_e_peso
alter table public.entregas add column if not exists pedido_em timestamptz, add column if not exists pedido_hash text, add column if not exists itens_hash text, add column if not exists aviso text;
alter table public.velis_clientes add column if not exists endereco text, add column if not exists cep text;
create unique index if not exists entregas_velis_pedido_key on public.entregas (velis_pedido_id) where velis_pedido_id is not null;

-- Mesma regra de pesoItem do app.js (kg, cadastro à mão, Velis, descrição)
create or replace function privado.peso_item(p_emp smallint, p_cod text, p_desc text, p_un text, p_q numeric, out peso_kg numeric, out origem text)
 language plpgsql stable security definer set search_path to '' as $f$
declare un text := upper(trim(coalesce(p_un, ''))); d text := upper(coalesce(p_desc, '')); k numeric; m text[];
begin
  if un = 'KG' then peso_kg := p_q; origem := 'kg'; return; end if;
  select x.peso_kg_unidade into k from public.produtos_peso x where x.empresa_id = p_emp and x.codigo = p_cod;
  if k is not null then peso_kg := round(p_q * k, 3); origem := 'manual'; return; end if;
  select x.peso_kg_unidade into k from public.produtos_peso_velis x where x.empresa_id = p_emp and x.codigo = p_cod and upper(trim(x.unidade)) = un;
  if k is not null then peso_kg := round(p_q * k, 3); origem := 'velis'; return; end if;
  if un = 'CX' then
    m := regexp_match(d, '(\d+)\s*(?:B|P|PC|PCT|PT|UN|SC)?\s*[/X]\s*(\d+(?:[.,]\d+)?)\s*(KG|K|GR|G)\M');
    if m is not null then k := m[1]::numeric * replace(m[2], ',', '.')::numeric * case when m[3] like 'K%' then 1 else 0.001 end; end if;
  else
    m := regexp_match(d, '(\d+(?:[.,]\d+)?)\s*(KG|K|GR|G)\M');
    if m is not null then k := replace(m[1], ',', '.')::numeric * case when m[2] like 'K%' then 1 else 0.001 end; end if;
  end if;
  if k > 0 then peso_kg := round(p_q * k, 3); origem := 'descricao'; end if;
end $f$;

-- Itens do pedido como vão para a entrega: o peso confirmado na balança vale enquanto o pedido está aberto; depois de faturado, vale o do Velis
create or replace function privado.itens_entrega(p_pedido bigint) returns jsonb
 language sql stable security definer set search_path to '' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('n', t.ord, 'codigo', t.codigo, 'descricao', t.descricao, 'unidade', t.unidade, 'q', q.q, 'peso', w.peso_kg, 'origem', w.origem) order by t.ord), '[]'::jsonb)
  from public.pedidos_velis v cross join lateral privado.itens_pedido(v.itens) t
  left join public.pesagem_itens b on b.pedido_id = v.id and b.chave = t.chave and b.confirmado and b.qtd_pedido = t.qtd and v.status_aprovacao = 102 and upper(t.unidade) = 'KG'
  cross join lateral (select coalesce(b.peso_kg, t.qtd) as q) q
  cross join lateral privado.peso_item(1::smallint, t.codigo, t.descricao, t.unidade, q.q) w
  where v.id = p_pedido $f$;

-- Santa Massa: caixa com peso bruto (embalagem incluída), a mesma tabela BRUTO_SM do app.js
create or replace function privado.itens_entrega_sm(p_nota text) returns jsonb
 language sql stable security definer set search_path to '' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('n', e.ord, 'codigo', e.i->>'codigo', 'descricao', e.i->>'nome', 'unidade', 'CX', 'q', (e.i->>'cx')::numeric,
    'peso', coalesce(round((e.i->>'cx')::numeric * b.k, 3), (e.i->>'kg')::numeric), 'origem', case when b.k is not null then 'manual' when e.i->>'kg' is not null then 'descricao' end) order by e.ord), '[]'::jsonb)
  from public.notas_sm s cross join lateral jsonb_array_elements(s.itens) with ordinality e(i, ord)
  left join (values ('T4',5),('P4',5),('T2',2.866),('PP',2.866),('B3',3.5),('DB',3.94),('PU',0.85),('PT',0.85),('PD',0.85),('PL',0.85),('FT',4.34),('FP',4.34)) b(c, k) on b.c = e.i->>'codigo'
  where s.nota = p_nota $f$;
revoke all on function privado.peso_item(smallint,text,text,text,numeric), privado.itens_entrega(bigint), privado.itens_entrega_sm(text) from public, anon, authenticated;
--#### 20261230030031 fila_pedidos_atualizar
-- Troca os itens de uma entrega que nasceu do pedido, só quando mudou alguma coisa
create or replace function privado.gravar_itens_entrega(p_entrega bigint, p_itens jsonb) returns boolean
 language plpgsql security definer set search_path to '' as $f$
declare h text := md5(p_itens::text);
begin
  if exists (select 1 from public.entregas where id = p_entrega and itens_hash = h) then return false; end if;
  delete from public.entrega_itens where entrega_id = p_entrega;
  insert into public.entrega_itens (entrega_id, n_item, codigo, descricao, unidade, quantidade, peso_kg, peso_origem)
    select p_entrega, (x->>'n')::smallint, x->>'codigo', x->>'descricao', x->>'unidade', (x->>'q')::numeric, (x->>'peso')::numeric, x->>'origem' from jsonb_array_elements(p_itens) x;
  update public.entregas set itens_hash = h where id = p_entrega;
  return true;
end $f$;

-- Cliente do pedido: acha pelo CNPJ (ou pelo código do Velis); se já existe, só completa o que está vazio
create or replace function privado.cliente_do_pedido(v public.pedidos_velis) returns bigint
 language plpgsql security definer set search_path to '' as $f$
declare c public.velis_clientes; doc text := nullif(regexp_replace(coalesce(v.cnpj, ''), '\D', '', 'g'), ''); r bigint; u text := case when upper(v.uf) ~ '^[A-Z]{2}$' then upper(v.uf) end;
begin
  select * into c from public.velis_clientes where id = v.cliente_velis_id;
  select id into r from public.clientes where doc is not null and cnpj = doc;
  if r is null then select id into r from public.clientes where velis_customer_id = v.cliente_velis_id and (doc is null or cnpj is null); end if;
  if r is null then
    insert into public.clientes (cnpj, nome, endereco, bairro, cidade, uf, cep, velis_customer_id)
      values (doc, coalesce(v.cliente_nome, 'Cliente ' || v.cliente_velis_id), nullif(c.endereco, ''), v.bairro, v.cidade, u, nullif(c.cep, ''),
        case when not exists (select 1 from public.clientes where velis_customer_id = v.cliente_velis_id) then v.cliente_velis_id end) returning id into r;
  else
    update public.clientes set endereco = coalesce(nullif(endereco, ''), nullif(c.endereco, '')), bairro = coalesce(nullif(bairro, ''), v.bairro), cidade = coalesce(nullif(cidade, ''), v.cidade), uf = coalesce(uf, u), cep = coalesce(nullif(cep, ''), nullif(c.cep, ''))
      where id = r and (nullif(endereco, '') is null and nullif(c.endereco, '') is not null or nullif(bairro, '') is null and v.bairro is not null or nullif(cidade, '') is null and v.cidade is not null or uf is null and u is not null or nullif(cep, '') is null and nullif(c.cep, '') is not null);
  end if;
  return r;
end $f$;

-- Nota informada (ou desfeita) no "Pode faturar" vai junto para a entrega, com a placa do caminhão da carga
create or replace function privado.nota_na_entrega() returns trigger
 language plpgsql security definer set search_path to '' as $f$
begin
  update public.entregas e set nota_k2 = new.nota_k2,
      emissao = case when new.nota_k2 is not null then (now() at time zone 'America/Sao_Paulo')::date end,
      placa_nota = case when new.nota_k2 is not null then (select c.placa from public.cargas c where c.id = e.carga_id) end
    where e.velis_pedido_id = new.pedido_id and e.chave_nfe is null and e.nota_k2 is distinct from new.nota_k2;
  return new;
end $f$;
drop trigger if exists pesagens_nota_entrega on public.pesagens;
create trigger pesagens_nota_entrega after insert or update of nota_k2 on public.pesagens for each row execute function privado.nota_na_entrega();

-- Atualiza a fila de Montar carga: pedidos do Velis e notas da Santa Massa viram entregas sem depender do XML
create or replace function public.fila_atualizar() returns jsonb
 language plpgsql security definer set search_path to '' as $f$
declare ativa timestamptz; v public.pedidos_velis; s public.notas_sm; r record; x bigint; cid bigint; doc text; itens jsonb; h text; novos int := 0; mudou int := 0; sairam int := 0; sm int := 0; ligados int := 0;
begin
  perform privado.exigir_papel('gestor', 'logistica');
  perform pg_advisory_xact_lock(hashtext('fila_pedidos'));
  insert into public.sincronizacoes (nome, ultima_ok, resultado) values ('fila_pedidos', now(), 'Data em que a carga passou a nascer dos pedidos') on conflict (nome) do nothing;
  select ultima_ok into ativa from public.sincronizacoes where nome = 'fila_pedidos';

  -- 1) Pedidos novos: abertos dos últimos 7 dias, e já faturados só os enviados depois da virada
  for v in select p.* from public.pedidos_velis p where p.sumiu_em is null and p.cliente_velis_id is not null and jsonb_array_length(coalesce(p.itens, '[]'::jsonb)) > 0
      and (p.status_aprovacao = 102 and p.enviado_em >= (now() at time zone 'America/Sao_Paulo') - interval '7 days' or p.status_aprovacao = 103 and p.enviado_em >= ativa at time zone 'America/Sao_Paulo')
      and not exists (select 1 from public.entregas e where e.velis_pedido_id = p.id) order by p.enviado_em, p.id loop
    itens := privado.itens_entrega(v.id);
    -- o XML dele já entrou? mesma nota, ou mesmo cliente com os mesmos produtos e quantidade parecida, emitida no dia do pedido ou depois
    select e.id into x from public.entregas e join public.clientes c on c.id = e.cliente_id
      where e.empresa_id = 1 and e.velis_pedido_id is null and e.chave_nfe is not null and c.cnpj = v.cnpj and (
        e.nota_k2 = (select g.nota_k2 from public.pesagens g where g.pedido_id = v.id)
        or (e.emissao >= v.enviado_em::date and not exists (select 1 from public.pesagens g where g.pedido_id = v.id and g.nota_k2 is not null)
          and (select array_agg(distinct i.codigo order by i.codigo) from public.entrega_itens i where i.entrega_id = e.id) = (select array_agg(distinct j->>'codigo' order by j->>'codigo') from jsonb_array_elements(itens) j)
          and abs((select sum(i.quantidade) from public.entrega_itens i where i.entrega_id = e.id) - (select sum((j->>'q')::numeric) from jsonb_array_elements(itens) j)) <= 0.2 * (select sum((j->>'q')::numeric) from jsonb_array_elements(itens) j)))
      order by e.emissao, e.id limit 1;
    if x is not null then
      update public.entregas set velis_pedido_id = v.id, pedido_k2 = v.id_erp, pedido_em = v.enviado_em at time zone 'America/Sao_Paulo' where id = x;
      ligados := ligados + 1; continue;
    end if;
    cid := privado.cliente_do_pedido(v);
    insert into public.entregas (cliente_id, empresa_id, velis_pedido_id, pedido_k2, pedido_em, valor, cnpj_emitente, vendedor_id, nota_k2, emissao)
      select cid, 1, v.id, v.id_erp, v.enviado_em at time zone 'America/Sao_Paulo', v.valor, (select cnpj from public.empresas where id = 1),
        coalesce((select p.id from public.pessoas p where p.velis_user_id = v.vendedor_velis_id and p.papel = 'vendedor' limit 1), (select k.vendedor_id from public.carteira k where k.cliente_id = cid and k.empresa_id = 1)),
        g.nota_k2, (g.faturado_em at time zone 'America/Sao_Paulo')::date
      from (select 1) um left join public.pesagens g on g.pedido_id = v.id and g.nota_k2 is not null returning id into x;
    perform privado.gravar_itens_entrega(x, itens);
    novos := novos + 1;
  end loop;

  -- 2) Pedidos que já estão no app: acompanha o Velis e a balança até o caminhão sair ou o XML chegar
  for r in select e.id, e.carga_id, e.nota_k2, e.pedido_hash, e.aviso, e.valor, e.chave_nfe, p.id as pid, p.itens as pit, p.status_aprovacao as st, p.sumiu_em, p.valor as pval, p.id_erp, e.pedido_k2
      from public.entregas e join public.pedidos_velis p on p.id = e.velis_pedido_id left join public.cargas c on c.id = e.carga_id
      where e.status = 'pendente' and c.saiu_em is null loop
    if r.nota_k2 is not null and not r.sumiu_em is not null and not exists (select 1 from public.pesagens g where g.pedido_id = r.pid and g.nota_k2 is not null) then -- nota veio pelo XML: tira do "Pode faturar"
      insert into public.pesagens (pedido_id, nota_k2, faturado_em) values (r.pid, r.nota_k2, now())
        on conflict (pedido_id) do update set nota_k2 = excluded.nota_k2, faturado_em = now(), reservado_em = null, reservado_por = null, atualizado_em = now();
      insert into public.pesagem_eventos (pedido_id, tipo, detalhe) values (r.pid, 'nota_informada', jsonb_build_object('nota', r.nota_k2, 'origem', 'xml'));
    end if;
    if r.sumiu_em is not null or r.st is null or r.st not in (102, 103) then
      if r.carga_id is null and r.nota_k2 is null and r.chave_nfe is null then delete from public.entregas where id = r.id; sairam := sairam + 1;
      elsif r.aviso is distinct from 'Este pedido saiu do Velis. Confira se foi cancelado antes de carregar.' then update public.entregas set aviso = 'Este pedido saiu do Velis. Confira se foi cancelado antes de carregar.' where id = r.id; end if;
      continue;
    end if;
    if r.chave_nfe is not null then continue; end if;
    if r.st = 102 then
      select md5(coalesce(string_agg(t.codigo || '=' || t.qtd, ';' order by t.ord), '')) into h from privado.itens_pedido(r.pit) t;
      if r.pedido_hash is distinct from h then
        update public.entregas set pedido_hash = h, aviso = case when r.pedido_hash is not null and (r.carga_id is not null or r.nota_k2 is not null)
          then 'O pedido mudou no Velis em ' || to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI') || case when r.nota_k2 is not null then ', depois da nota.' else ', depois de entrar na carga.' end else aviso end where id = r.id;
      end if;
    end if;
    if privado.gravar_itens_entrega(r.id, privado.itens_entrega(r.pid)) then mudou := mudou + 1; end if;
    if r.valor is distinct from r.pval or r.pedido_k2 is distinct from r.id_erp then update public.entregas set valor = r.pval, pedido_k2 = r.id_erp where id = r.id; end if;
  end loop;

  -- 3) Santa Massa: notas lidas do portal desde a virada, com o peso bruto da caixa
  for s in select n.* from public.notas_sm n where n.saiu_em is null and n.emissao >= (ativa at time zone 'America/Sao_Paulo')::date
      and not exists (select 1 from public.entregas e where e.empresa_id = 2 and ltrim(e.nota_k2, '0') = ltrim(n.nota, '0')) order by n.nota loop
    doc := nullif(regexp_replace(coalesce(s.cnpj, ''), '\D', '', 'g'), ''); cid := null;
    if doc is not null then select id into cid from public.clientes where cnpj = doc;
    else select id into cid from public.clientes where upper(nome) = upper(s.cliente) and privado.sem_acento(cidade) = privado.sem_acento(s.cidade) order by id limit 1; end if;
    if cid is null then insert into public.clientes (cnpj, nome, cidade, uf) values (doc, s.cliente, s.cidade, case when upper(s.uf) ~ '^[A-Z]{2}$' then upper(s.uf) end) returning id into cid; end if;
    insert into public.entregas (cliente_id, empresa_id, nota_k2, emissao, cnpj_emitente, vendedor_id)
      values (cid, 2, s.nota, s.emissao, (select cnpj from public.empresas where id = 2), (select k.vendedor_id from public.carteira k where k.cliente_id = cid and k.empresa_id = 2)) returning id into x;
    perform privado.gravar_itens_entrega(x, privado.itens_entrega_sm(s.nota));
    sm := sm + 1;
  end loop;
  return jsonb_build_object('novos', novos, 'mudaram', mudou, 'sairam', sairam, 'santa_massa', sm, 'ligados_ao_xml', ligados, 'desde', ativa,
    'lido_em', (select ultima_ok from public.sincronizacoes where nome = 'pedidos_velis_auto'));
end $f$;

create or replace function privado.sem_acento(t text) returns text language sql immutable set search_path to '' as $f$
  select upper(trim(translate(coalesce(t, ''), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ', 'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn'))) $f$;

revoke all on function privado.gravar_itens_entrega(bigint, jsonb), privado.cliente_do_pedido(public.pedidos_velis), privado.nota_na_entrega(), privado.sem_acento(text) from public, anon, authenticated;
revoke all on function public.fila_atualizar() from public, anon;
grant execute on function public.fila_atualizar() to authenticated;
--#### 20261230030102 fila_faturar_por_carga_funcoes_novas
-- Funções novas, usadas só pela versão nova do app. faturar_lista e faturar_informar_nota continuam como estão.
create function public.fila_cargas_dos_pedidos() returns jsonb
 language plpgsql stable security definer set search_path to '' as $f$
begin
  perform privado.exigir_papel('gestor', 'logistica');
  return jsonb_build_object(
    'cargas', (select coalesce(jsonb_object_agg(e.velis_pedido_id, jsonb_build_object('id', c.id, 'data', c.data, 'placa', c.placa, 'regiao', c.regiao, 'motorista', m.nome, 'ordem', e.ordem)), '{}'::jsonb)
      from public.entregas e join public.cargas c on c.id = e.carga_id left join public.pessoas m on m.id = c.motorista_id where e.velis_pedido_id is not null and e.status = 'pendente'),
    'sem_numero', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'numero', p.id_erp, 'cliente', p.cliente_nome, 'cidade', p.cidade) order by p.enviado_em), '[]'::jsonb)
      from public.entregas e join public.pedidos_velis p on p.id = e.velis_pedido_id where e.nota_k2 is null and e.chave_nfe is null and e.status <> 'retirado' and p.status_aprovacao = 103 and p.sumiu_em is null));
end $f$;

create function public.fila_informar_nota(p_pedido bigint, p_nota text) returns void
 language plpgsql security definer set search_path to '' as $f$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); n text := regexp_replace(coalesce(p_nota, ''), '\D', '', 'g');
begin
  if length(n) not between 4 and 9 then raise exception 'Escreva o número da nota do K2'; end if;
  if exists (select 1 from public.pesagens where nota_k2 = n and pedido_id <> p_pedido) or exists (select 1 from public.entregas where empresa_id = 1 and nota_k2 = n and velis_pedido_id <> p_pedido) then
    raise exception 'A nota % já está em outro pedido. Confira o número', n; end if;
  if exists (select 1 from public.pedidos_velis p join public.entregas e on e.velis_pedido_id = p.id where p.id = p_pedido and p.status_aprovacao = 103 and p.sumiu_em is null and e.nota_k2 is null)
     and not exists (select 1 from public.pesagens where pedido_id = p_pedido and nota_k2 is not null) then
    -- o K2 já faturou e só falta o número
    insert into public.pesagens (pedido_id, nota_k2, faturado_em, faturado_por) values (p_pedido, n, now(), eu)
      on conflict (pedido_id) do update set nota_k2 = excluded.nota_k2, faturado_em = now(), faturado_por = eu, reservado_em = null, reservado_por = null, atualizado_em = now();
    insert into public.pesagem_eventos (pedido_id, tipo, detalhe, por) values (p_pedido, 'nota_informada', jsonb_build_object('nota', n, 'depois_de_faturado', true), eu);
  else
    perform public.faturar_informar_nota(p_pedido, n);
  end if;
  if exists (select 1 from public.entregas where empresa_id = 1 and nota_k2 = n and velis_pedido_id is null and chave_nfe is not null) then
    update public.entregas set aviso = 'A nota ' || n || ' também entrou pelo XML. Fique com uma só, para não carregar em dobro.' where velis_pedido_id = p_pedido and chave_nfe is null;
  end if;
end $f$;
revoke all on function public.fila_cargas_dos_pedidos(), public.fila_informar_nota(bigint, text) from public, anon;
grant execute on function public.fila_cargas_dos_pedidos(), public.fila_informar_nota(bigint, text) to authenticated;
--#### 20261230030752 fila_completa_endereco
-- fila_atualizar (ainda não usada pelo app no ar): endereço lido depois do pedido também completa o cadastro vazio
do $m$
declare d text := pg_get_functiondef('public.fila_atualizar()'::regprocedure); a text := '    if r.chave_nfe is not null then continue; end if;';
begin
  if position(a in d) = 0 then raise exception 'trecho não encontrado'; end if;
  execute replace(d, a, '    if exists (select 1 from public.entregas e join public.clientes k on k.id = e.cliente_id where e.id = r.id and nullif(k.endereco, '''') is null) then
      perform privado.cliente_do_pedido(p) from public.pedidos_velis p where p.id = r.pid; end if;
' || a);
end $m$;
--#### 20261230113127 fila_liga_so_com_velis_lido
-- A fila só liga (1ª vez) com o Velis lido há menos de 15 min: senão, pedido faturado desde a última leitura entraria como se ainda faltasse entregar.
do $m$
declare d text := pg_get_functiondef('public.fila_atualizar()'::regprocedure); a text := '  insert into public.sincronizacoes (nome, ultima_ok, resultado) values (''fila_pedidos''';
begin
  if position(a in d) = 0 then raise exception 'trecho não encontrado'; end if;
  execute replace(d, a, '  if not exists (select 1 from public.sincronizacoes where nome = ''fila_pedidos'')
     and not exists (select 1 from public.sincronizacoes where nome = ''pedidos_velis_auto'' and ultima_ok > now() - interval ''15 minutes'') then
    return jsonb_build_object(''novos'', 0, ''aguardando_leitura'', true, ''lido_em'', (select ultima_ok from public.sincronizacoes where nome = ''pedidos_velis_auto''));
  end if;
' || a);
end $m$;
--#### 20261231150102 custos_frota
create table public.custo_notas (
  chave text primary key check (chave ~ '^[0-9]{44}$'),
  nota text not null, emissao date not null,
  fornecedor text, cnpj text,
  tipo text not null check (tipo in ('posto', 'pecas')),
  valor numeric(12,2) not null,
  importado_em timestamptz not null default now(),
  importado_por uuid default privado.meu_id()
);

create table public.custo_abastecimentos (
  id bigint generated always as identity primary key,
  chave text not null references public.custo_notas on delete cascade,
  seq int not null, cupom text,
  em timestamptz not null, so_data boolean not null default false,
  placa_lida text,            -- como foi digitada na bomba
  placa text,                 -- corrigida; nula = não identificada; fora de veiculos = outro veículo
  km_lido int, km int,        -- km nulo = ilegível, não entra na conta
  litros numeric(10,3),       -- nulo = nota da quinzena, que não separa por abastecimento
  valor numeric(12,2),
  combustivel text, motorista text,
  conferido boolean not null default false,
  unique (chave, seq)
);
create index on public.custo_abastecimentos (em);

create table public.custo_pecas (
  id bigint generated always as identity primary key,
  chave text not null references public.custo_notas on delete cascade,
  n_item int not null, em date not null,
  placa_lida text, placa text,
  descricao text, quantidade numeric(12,3), valor numeric(12,2) not null,
  conferido boolean not null default false,
  unique (chave, n_item)
);
create index on public.custo_pecas (em);

alter table public.custo_notas enable row level security;
alter table public.custo_abastecimentos enable row level security;
alter table public.custo_pecas enable row level security;
create policy custo_notas_gestor on public.custo_notas for all to authenticated
  using ((select privado.meu_papel()) = 'gestor') with check ((select privado.meu_papel()) = 'gestor');
create policy custo_abast_gestor on public.custo_abastecimentos for all to authenticated
  using ((select privado.meu_papel()) = 'gestor') with check ((select privado.meu_papel()) = 'gestor');
create policy custo_pecas_gestor on public.custo_pecas for all to authenticated
  using ((select privado.meu_papel()) = 'gestor') with check ((select privado.meu_papel()) = 'gestor');
revoke all on public.custo_notas, public.custo_abastecimentos, public.custo_pecas from anon, authenticated;
grant select, insert, update on public.custo_notas, public.custo_abastecimentos, public.custo_pecas to authenticated;

-- Grava tudo ou nada; nota que já está no banco é pulada inteira (a chave da NF-e é única).
create function public.custos_gravar(p jsonb) returns int
language plpgsql security invoker set search_path to '' as $$
declare n jsonb; novas int := 0;
begin
  for n in select * from jsonb_array_elements(p) loop
    insert into public.custo_notas (chave, nota, emissao, fornecedor, cnpj, tipo, valor)
    values (n->>'chave', n->>'nota', (n->>'emissao')::date, n->>'fornecedor', n->>'cnpj', n->>'tipo', (n->>'valor')::numeric)
    on conflict (chave) do nothing;
    if not found then continue; end if;
    novas := novas + 1;
    insert into public.custo_abastecimentos (chave, seq, cupom, em, so_data, placa_lida, placa, km_lido, km, litros, valor, combustivel, motorista)
    select n->>'chave', a.seq, a.cupom, a.em, a.so_data, a.placa_lida, a.placa, a.km_lido, a.km, a.litros, a.valor, a.combustivel, a.motorista
      from jsonb_to_recordset(coalesce(n->'abastecimentos', '[]')) as a(seq int, cupom text, em timestamptz, so_data boolean, placa_lida text, placa text, km_lido int, km int, litros numeric, valor numeric, combustivel text, motorista text);
    insert into public.custo_pecas (chave, n_item, em, placa_lida, placa, descricao, quantidade, valor)
    select n->>'chave', i.n_item, (n->>'emissao')::date, i.placa_lida, i.placa, i.descricao, i.quantidade, i.valor
      from jsonb_to_recordset(coalesce(n->'pecas', '[]')) as i(n_item int, placa_lida text, placa text, descricao text, quantidade numeric, valor numeric);
  end loop;
  return novas;
end $$;
revoke all on function public.custos_gravar(jsonb) from public, anon;
grant execute on function public.custos_gravar(jsonb) to authenticated;

--#### custos_pedagio
-- Aba Custos: pedágio (fatura do Sem Parar) e sugestão de placa com o motivo.
-- Só tabelas e colunas novas. Leitura e escrita só para o papel "gestor".
begin;

create table public.custo_faturas_pedagio (
  numero text primary key, fechamento date not null, valor numeric(12,2) not null,
  importado_em timestamptz not null default now(), importado_por uuid default privado.meu_id()
);
create table public.custo_pedagios (
  id bigint generated always as identity primary key,
  fatura text not null references public.custo_faturas_pedagio on delete cascade,
  seq int not null, placa text,
  tipo text not null check (tipo in ('passagem', 'mensalidade', 'outro')),
  em timestamptz not null,
  concessionaria text, praca text, categoria int,   -- vazios para veículo de fora da frota
  valor numeric(12,2) not null,
  unique (fatura, seq)
);
create index on public.custo_pedagios (em);

alter table public.custo_abastecimentos add column sugestao text, add column sugestao_motivo text;
alter table public.custo_pecas add column sugestao text, add column sugestao_motivo text;

alter table public.custo_faturas_pedagio enable row level security;
alter table public.custo_pedagios enable row level security;
create policy custo_faturas_ped_gestor on public.custo_faturas_pedagio for all to authenticated
  using ((select privado.meu_papel()) = 'gestor') with check ((select privado.meu_papel()) = 'gestor');
create policy custo_pedagios_gestor on public.custo_pedagios for all to authenticated
  using ((select privado.meu_papel()) = 'gestor') with check ((select privado.meu_papel()) = 'gestor');
revoke all on public.custo_faturas_pedagio, public.custo_pedagios from anon, authenticated;
grant select, insert, update on public.custo_faturas_pedagio, public.custo_pedagios to authenticated;

-- Grava a fatura inteira ou nada; fatura repetida é pulada.
create function public.custos_gravar_pedagio(p jsonb) returns int
language plpgsql security invoker set search_path to '' as $$
declare f jsonb; novas int := 0;
begin
  for f in select * from jsonb_array_elements(p) loop
    insert into public.custo_faturas_pedagio (numero, fechamento, valor)
    values (f->>'numero', (f->>'fechamento')::date, (f->>'valor')::numeric) on conflict (numero) do nothing;
    if not found then continue; end if;
    novas := novas + 1;
    insert into public.custo_pedagios (fatura, seq, placa, tipo, em, concessionaria, praca, categoria, valor)
    select f->>'numero', l.seq, l.placa, l.tipo, l.em, l.concessionaria, l.praca, l.categoria, l.valor
      from jsonb_to_recordset(f->'linhas') as l(seq int, placa text, tipo text, em timestamptz, concessionaria text, praca text, categoria int, valor numeric);
  end loop;
  return novas;
end $$;
revoke all on function public.custos_gravar_pedagio(jsonb) from public, anon;
grant execute on function public.custos_gravar_pedagio(jsonb) to authenticated;

commit;

--#### 20261231 pesagem_pix

-- Pedido com Pix: pesa normalmente e só libera para faturar depois de alguém da gestão ou do faturamento marcar o Pix como pago.
-- (Marcelo, 31/12/2026: o Pix só é feito depois de pesar, porque o valor final depende do peso.)
alter table public.pesagens add column pix_pago_em timestamptz, add column pix_pago_por uuid references public.pessoas(id) on delete set null;

create or replace function privado.obs_pix(t text) returns boolean language sql immutable set search_path to '' as $$ select coalesce(t ~* '\ypix\y', false) $$;

-- "aguardando pix" deixa de segurar a pesagem; qualquer outro aviso na mesma observação continua valendo
create or replace function privado.obs_alerta(t text) returns int language sql immutable set search_path to '' as $$
  select case when s ~* 'aguardando|reservar|mandar quando|cancelar|vou levar|vai retirar|(para|pra) (segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo|amanh|[0-9]{1,2}/[0-9])|(segunda|ter[cç]a|quarta|quinta|sexta)-feira' then 1
              when s ~* 'acrescentar|incluir|complement' then 2 else 0 end
  from (select regexp_replace(t, 'aguardando\s+(o\s+|a\s+)?((pagamento|pagto|pgto|comprovante|confirma[cç][aã]o)\s+)?(do\s+|no\s+|via\s+|por\s+|em\s+|de\s+)?pix\y', 'pix', 'gi') as s) x $$;

create or replace function privado.exigir_pix(p_pedido bigint) returns void language plpgsql stable security definer set search_path to '' as $$
begin
  if exists (select 1 from public.pedidos_velis v left join public.pesagens s on s.pedido_id = v.id where v.id = p_pedido and privado.obs_pix(v.obs) and s.pix_pago_em is null) then
    raise exception 'Falta o Pix deste pedido. Marque como pago antes de faturar'; end if;
end $$;

create or replace function privado.pedidos_abertos(so_pesaveis boolean, com_obs boolean) returns jsonb language sql stable security definer set search_path to '' as $$
  with p as (
    select v.*, s.status, s.liberado_em, s.reservado_em, s.reservado_por, s.concluido_em, s.pix_pago_em, privado.obs_alerta(v.obs) as alerta, privado.obs_pix(v.obs) as tem_pix
    from public.pedidos_velis v left join public.pesagens s on s.pedido_id = v.id
    where v.status_aprovacao = 102 and v.sumiu_em is null and s.nota_k2 is null and v.cliente_velis_id is not null
      and v.enviado_em >= (now() at time zone 'America/Sao_Paulo') - interval '7 days'),
  i as (
    select p.id, t.ord, t.pesavel, t.chave, t.qtd, w.confirmado and w.qtd_pedido = t.qtd as ok,
      jsonb_build_object('chave', t.chave, 'codigo', t.codigo, 'descricao', t.descricao, 'unidade', t.unidade, 'qtd', t.qtd, 'pesavel', t.pesavel,
        'obs', t.obs, 'obs_produto', case when com_obs then t.obs_produto end,
        'peso', case when w.qtd_pedido = t.qtd then w.peso_kg end, 'complemento', case when w.qtd_pedido = t.qtd then w.complemento end,
        'ok', coalesce(w.confirmado and w.qtd_pedido = t.qtd, false), 'mudou', coalesce(w.qtd_pedido <> t.qtd, false)) as j
    from p cross join lateral privado.itens_pedido(p.itens) t
    left join public.pesagem_itens w on w.pedido_id = p.id and w.chave = t.chave),
  a as (select id, count(*) filter (where pesavel) as np, count(*) filter (where not pesavel) as nn, bool_and(coalesce(ok, false)) filter (where pesavel) as tudo_ok,
      jsonb_agg(j order by ord) filter (where pesavel or not so_pesaveis) as itens from i group by id)
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'numero', p.id_erp, 'enviado_em', p.enviado_em, 'cliente', p.cliente_nome, 'cnpj', p.cnpj, 'cidade', p.cidade, 'uf', p.uf,
      'obs', case when com_obs then nullif(p.obs, '') end, 'alerta', p.alerta, 'liberado', p.liberado_em is not null, 'pesaveis', a.np, 'outros', a.nn, 'itens', a.itens,
      'concluido_em', p.concluido_em,
      'pix', case when com_obs and p.tem_pix then case when p.pix_pago_em is null then 'falta' else 'pago' end end,
      'reservado_por', case when p.reservado_em > now() - interval '30 minutes' then (select nome from public.pessoas where id = p.reservado_por) end,
      'reserva_minha', coalesce(p.reservado_por = privado.meu_id() and p.reservado_em > now() - interval '30 minutes', false),
      'situacao', case
        when a.np = 0 then case when p.alerta > 0 and p.liberado_em is null then 'conferir' else 'livre' end
        when p.status = 'pesado' and a.tudo_ok then 'pesado'
        when p.status = 'pesado' then 'mudou'
        when p.alerta = 1 and p.liberado_em is null then 'conferir'
        when p.status = 'pesando' then 'pesando' else 'aguardando' end) order by p.enviado_em), '[]'::jsonb)
  from p join a on a.id = p.id where not so_pesaveis or a.np > 0 $$;

create or replace function public.faturar_reservar(p_pedido bigint, p_reservar boolean) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); s public.pesagens;
begin
  perform privado.pedido_aberto(p_pedido);
  if p_reservar then perform privado.exigir_pix(p_pedido); end if;
  insert into public.pesagens (pedido_id) values (p_pedido) on conflict do nothing;
  select * into s from public.pesagens where pedido_id = p_pedido;
  if s.reservado_em > now() - interval '30 minutes' and s.reservado_por is distinct from eu then raise exception 'Outra pessoa já está faturando este pedido'; end if;
  update public.pesagens set reservado_em = case when p_reservar then now() end, reservado_por = case when p_reservar then eu end, atualizado_em = now() where pedido_id = p_pedido;
end $$;

create or replace function public.faturar_informar_nota(p_pedido bigint, p_nota text) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); n text := regexp_replace(coalesce(p_nota, ''), '\D', '', 'g'); sit text;
begin
  perform privado.pedido_aberto(p_pedido);
  if length(n) not between 4 and 9 then raise exception 'Escreva o número da nota do K2'; end if;
  select x->>'situacao' into sit from jsonb_array_elements(privado.pedidos_abertos(false, false)) x where (x->>'id')::bigint = p_pedido;
  if sit is null or sit not in ('livre', 'pesado') then raise exception 'Este pedido ainda não está pronto para faturar'; end if;
  perform privado.exigir_pix(p_pedido);
  insert into public.pesagens (pedido_id) values (p_pedido) on conflict do nothing;
  if exists (select 1 from public.pesagens where pedido_id = p_pedido and reservado_em > now() - interval '30 minutes' and reservado_por is distinct from eu) then raise exception 'Outra pessoa já está faturando este pedido'; end if;
  update public.pesagens set nota_k2 = n, faturado_em = now(), faturado_por = eu, reservado_em = null, reservado_por = null, atualizado_em = now() where pedido_id = p_pedido;
  insert into public.pesagem_eventos (pedido_id, tipo, detalhe, por) values (p_pedido, 'nota_informada', jsonb_build_object('nota', n), eu);
end $$;

-- reabrir a pesagem muda o valor final: o Pix precisa ser conferido de novo
create or replace function public.pesagem_reabrir(p_pedido bigint) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('operador', 'gestor', 'logistica');
begin
  perform privado.pedido_aberto(p_pedido);
  if exists (select 1 from public.pesagens where pedido_id = p_pedido and reservado_em > now() - interval '30 minutes' and reservado_por is distinct from eu) then
    raise exception 'O faturamento já está com este pedido. Fale com quem está faturando'; end if;
  update public.pesagens set status = 'pesando', concluido_em = null, concluido_por = null, pix_pago_em = null, pix_pago_por = null, atualizado_em = now() where pedido_id = p_pedido and status = 'pesado';
  if not found then raise exception 'Este pedido não está pesado'; end if;
  insert into public.pesagem_eventos (pedido_id, tipo, por) values (p_pedido, 'reaberta', eu);
end $$;

create or replace function public.faturar_pix(p_pedido bigint, p_pago boolean) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); v public.pedidos_velis; sit text;
begin
  v := privado.pedido_aberto(p_pedido);
  if not privado.obs_pix(v.obs) then raise exception 'Este pedido não fala de Pix na observação'; end if;
  if p_pago is null then raise exception 'Diga se o Pix foi pago'; end if;
  if p_pago then
    select x->>'situacao' into sit from jsonb_array_elements(privado.pedidos_abertos(false, false)) x where (x->>'id')::bigint = p_pedido;
    if sit is null or sit not in ('livre', 'pesado') then raise exception 'Pese o pedido antes: o valor do Pix depende do peso'; end if;
  end if;
  insert into public.pesagens (pedido_id) values (p_pedido) on conflict do nothing;
  if exists (select 1 from public.pesagens where pedido_id = p_pedido and reservado_em > now() - interval '30 minutes' and reservado_por is distinct from eu) then raise exception 'Outra pessoa já está faturando este pedido'; end if;
  update public.pesagens set pix_pago_em = case when p_pago then now() end, pix_pago_por = case when p_pago then eu end,
    reservado_em = case when p_pago then reservado_em end, reservado_por = case when p_pago then reservado_por end, atualizado_em = now() where pedido_id = p_pedido;
  insert into public.pesagem_eventos (pedido_id, tipo, por) values (p_pedido, case when p_pago then 'pix_pago' else 'pix_desfeito' end, eu);
end $$;
revoke execute on function public.faturar_pix(bigint, boolean) from public, anon;
grant execute on function public.faturar_pix(bigint, boolean) to authenticated;

--#### 20261231 pix_valor

alter table public.pedidos_velis add column forma_pgto text;
comment on column public.pedidos_velis.forma_pgto is 'Forma de pagamento no Velis (PIX, Dinheiro, V. BOLETO...). Null = ainda não lida.';

drop function privado.itens_pedido(jsonb);
create function privado.itens_pedido(itens jsonb) returns table (ord bigint, chave text, codigo text, descricao text, unidade text, qtd numeric, pesavel boolean, obs text, obs_produto text, preco numeric)
language sql stable security definer set search_path to '' as $$
  select x.ord, x.codigo || '#' || row_number() over (partition by x.codigo order by x.ord), x.codigo, x.i->>'descricao', x.i->>'unidade', (x.i->>'qtd')::numeric,
    coalesce((x.i->>'pesavel')::boolean, false) or exists (select 1 from public.produtos_variavel v where v.empresa_id = 1 and v.codigo = x.codigo),
    nullif(trim(x.i->>'obs'), ''), nullif(trim(x.i->>'obs_produto'), ''), (x.i->>'preco')::numeric
  from (select e.i, e.ord, e.i->>'codigo' as codigo from jsonb_array_elements(coalesce(itens, '[]'::jsonb)) with ordinality e(i, ord)) x
  order by x.ord $$;

create or replace function privado.exigir_pix(p_pedido bigint) returns void language plpgsql stable security definer set search_path to '' as $$
begin
  if exists (select 1 from public.pedidos_velis v left join public.pesagens s on s.pedido_id = v.id where v.id = p_pedido and privado.obs_pix(concat_ws(' ', v.obs, v.forma_pgto)) and s.pix_pago_em is null) then
    raise exception 'Falta o Pix deste pedido. Marque como pago antes de faturar'; end if;
end $$;

create or replace function privado.pedidos_abertos(so_pesaveis boolean, com_obs boolean) returns jsonb language sql stable security definer set search_path to '' as $$
  with p as (
    select v.*, s.status, s.liberado_em, s.reservado_em, s.reservado_por, s.concluido_em, s.pix_pago_em, privado.obs_alerta(v.obs) as alerta, privado.obs_pix(concat_ws(' ', v.obs, v.forma_pgto)) as tem_pix
    from public.pedidos_velis v left join public.pesagens s on s.pedido_id = v.id
    where v.status_aprovacao = 102 and v.sumiu_em is null and s.nota_k2 is null and v.cliente_velis_id is not null
      and v.enviado_em >= (now() at time zone 'America/Sao_Paulo') - interval '7 days'),
  i as (
    select p.id, t.ord, t.pesavel, t.chave, t.qtd, round(t.preco * coalesce(case when w.qtd_pedido = t.qtd then w.peso_kg end, t.qtd), 2) as valor, w.confirmado and w.qtd_pedido = t.qtd as ok,
      jsonb_build_object('chave', t.chave, 'codigo', t.codigo, 'descricao', t.descricao, 'unidade', t.unidade, 'qtd', t.qtd, 'pesavel', t.pesavel,
        'obs', t.obs, 'obs_produto', case when com_obs then t.obs_produto end,
        'peso', case when w.qtd_pedido = t.qtd then w.peso_kg end, 'complemento', case when w.qtd_pedido = t.qtd then w.complemento end,
        'ok', coalesce(w.confirmado and w.qtd_pedido = t.qtd, false), 'mudou', coalesce(w.qtd_pedido <> t.qtd, false)) as j
    from p cross join lateral privado.itens_pedido(p.itens) t
    left join public.pesagem_itens w on w.pedido_id = p.id and w.chave = t.chave),
  a as (select id, case when bool_and(valor is not null) then sum(valor) end as total, count(*) filter (where pesavel) as np, count(*) filter (where not pesavel) as nn, bool_and(coalesce(ok, false)) filter (where pesavel) as tudo_ok,
      jsonb_agg(j order by ord) filter (where pesavel or not so_pesaveis) as itens from i group by id)
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'numero', p.id_erp, 'enviado_em', p.enviado_em, 'cliente', p.cliente_nome, 'cnpj', p.cnpj, 'cidade', p.cidade, 'uf', p.uf,
      'obs', case when com_obs then nullif(p.obs, '') end, 'alerta', p.alerta, 'liberado', p.liberado_em is not null, 'pesaveis', a.np, 'outros', a.nn, 'itens', a.itens,
      'concluido_em', p.concluido_em,
      'pix', case when com_obs and p.tem_pix then case when p.pix_pago_em is null then 'falta' else 'pago' end end,
      'valor_pix', case when com_obs and not so_pesaveis and p.tem_pix then a.total end,
      'reservado_por', case when p.reservado_em > now() - interval '30 minutes' then (select nome from public.pessoas where id = p.reservado_por) end,
      'reserva_minha', coalesce(p.reservado_por = privado.meu_id() and p.reservado_em > now() - interval '30 minutes', false),
      'situacao', case
        when a.np = 0 then case when p.alerta > 0 and p.liberado_em is null then 'conferir' else 'livre' end
        when p.status = 'pesado' and a.tudo_ok then 'pesado'
        when p.status = 'pesado' then 'mudou'
        when p.alerta = 1 and p.liberado_em is null then 'conferir'
        when p.status = 'pesando' then 'pesando' else 'aguardando' end) order by p.enviado_em), '[]'::jsonb)
  from p join a on a.id = p.id where not so_pesaveis or a.np > 0 $$;

create or replace function public.faturar_pix(p_pedido bigint, p_pago boolean) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor', 'logistica'); v public.pedidos_velis; sit text;
begin
  v := privado.pedido_aberto(p_pedido);
  if not privado.obs_pix(concat_ws(' ', v.obs, v.forma_pgto)) then raise exception 'Este pedido não é com Pix'; end if;
  if p_pago is null then raise exception 'Diga se o Pix foi pago'; end if;
  if p_pago then
    select x->>'situacao' into sit from jsonb_array_elements(privado.pedidos_abertos(false, false)) x where (x->>'id')::bigint = p_pedido;
    if sit is null or sit not in ('livre', 'pesado') then raise exception 'Pese o pedido antes: o valor do Pix depende do peso'; end if;
  end if;
  insert into public.pesagens (pedido_id) values (p_pedido) on conflict do nothing;
  if exists (select 1 from public.pesagens where pedido_id = p_pedido and reservado_em > now() - interval '30 minutes' and reservado_por is distinct from eu) then raise exception 'Outra pessoa já está faturando este pedido'; end if;
  update public.pesagens set pix_pago_em = case when p_pago then now() end, pix_pago_por = case when p_pago then eu end,
    reservado_em = case when p_pago then reservado_em end, reservado_por = case when p_pago then reservado_por end, atualizado_em = now() where pedido_id = p_pedido;
  insert into public.pesagem_eventos (pedido_id, tipo, por) values (p_pedido, case when p_pago then 'pix_pago' else 'pix_desfeito' end, eu);
end $$;
--#### 20261231 vendedor_retirada (igual a supabase/migrations/20261231_vendedor_retirada.sql)
-- Vendedor: retira a mercadoria com o motorista e registra a entrega ao cliente.
-- São os únicos registros que ele faz, e só pelas funções abaixo (não há política de escrita para vendedor em entregas).
-- A situação continua "pendente" enquanto a mercadoria está com ele: ainda não chegou ao cliente.
alter table public.entregas add column if not exists retirada_em timestamptz,
  add column if not exists retirada_por uuid references public.pessoas(id) on delete set null,
  add column if not exists retirada_nome text;
comment on column public.entregas.retirada_em is 'Quando o vendedor retirou a mercadoria com o motorista; nulo = segue com o motorista';
create index if not exists entregas_retirada_por_idx on public.entregas (retirada_por) where retirada_por is not null;

-- O que está com o vendedor sai da mão do motorista (vale também para marcação antiga que chega depois, sem sinal)
alter policy entregas_motorista_upd on public.entregas
  using (privado.sou_motorista_da_carga(carga_id) and retirada_em is null)
  with check (privado.sou_motorista_da_carga(carga_id) and retirada_em is null and retirada_por is null);

-- E não muda de carga até o vendedor desfazer a retirada
create or replace function privado.proteger_retirada() returns trigger language plpgsql set search_path to '' as $$
begin
  raise exception 'A mercadoria % está com o vendedor %. Ele precisa desfazer a retirada antes', coalesce('da nota ' || old.nota_k2, 'do pedido ' || old.pedido_k2, ''), coalesce(old.retirada_nome, '') using errcode = 'P0001';
end $$;
create or replace trigger entregas_retirada_carga before update of carga_id on public.entregas for each row
  when (old.retirada_em is not null and new.carga_id is distinct from old.carga_id) execute function privado.proteger_retirada();

create or replace function privado.vendedor_entregas(p_ids bigint[]) returns setof public.entregas
 language plpgsql security definer set search_path to '' as $$
declare n int := (select count(distinct i) from unnest(p_ids) i);
begin
  perform privado.exigir_papel('vendedor');
  if n = 0 or n > 50 then raise exception 'Escolha as entregas'; end if;
  perform 1 from public.entregas e where e.id = any(p_ids) order by e.id for update;
  if (select count(*) from public.entregas e where e.id = any(p_ids) and privado.pode_ver_entrega(e)) <> n then raise exception 'Esta entrega não é de um cliente seu'; end if;
  return query select * from public.entregas e where e.id = any(p_ids) order by e.id;
end $$;

create or replace function public.vendedor_retirar(p_ids bigint[], p_em timestamptz default now()) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); meu_nome text; e public.entregas; c public.cargas;
begin
  select nome into meu_nome from public.pessoas where id = eu;
  for e in select * from privado.vendedor_entregas(p_ids) loop
    if e.retirada_por = eu then continue; end if; -- repetição da fila do celular
    if e.retirada_em is not null then raise exception 'Esta mercadoria já está com %', coalesce(e.retirada_nome, 'outro vendedor'); end if;
    if e.status not in ('pendente', 'retornar') then raise exception 'O motorista já registrou esta entrega. Atualize a tela'; end if;
    select * into c from public.cargas where id = e.carga_id;
    if not found then raise exception 'Esta entrega ainda não está em uma carga'; end if;
    if c.data > (now() at time zone 'America/Sao_Paulo')::date then raise exception 'Esta carga só sai em %', to_char(c.data, 'DD/MM'); end if;
    update public.entregas set retirada_em = least(p_em, now()), retirada_por = eu, retirada_nome = meu_nome where id = e.id;
    insert into public.entrega_eventos (entrega_id, status, marcado_em, por) values (e.id, 'retirada_vendedor', least(p_em, now()), eu);
  end loop;
end $$;

create or replace function public.vendedor_entregar(p_ids bigint[], p_em timestamptz default now(), p_recebeu text default null) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); e public.entregas; q text := left(nullif(trim(p_recebeu), ''), 80);
begin
  for e in select * from privado.vendedor_entregas(p_ids) loop
    if e.retirada_por is distinct from eu then raise exception 'Registre antes a retirada da mercadoria com o motorista'; end if;
    if e.status = 'entregue' then continue; end if;
    if e.status not in ('pendente', 'retornar') then raise exception 'Esta entrega já foi registrada. Atualize a tela'; end if;
    update public.entregas set status = 'entregue', marcado_em = least(p_em, now()), marcado_por = eu, motivo_id = null, observacao = 'Recebido por ' || q,
      devolucao = null, peso_devolvido_kg = null, latitude = null, longitude = null where id = e.id;
  end loop;
end $$;

-- Toque errado: a entrega volta a "com o vendedor" (até 24 h) e a retirada volta para o motorista
create or replace function public.vendedor_desfazer(p_ids bigint[]) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); e public.entregas;
begin
  for e in select * from privado.vendedor_entregas(p_ids) loop
    if e.retirada_por is distinct from eu then raise exception 'Esta mercadoria não está com você'; end if;
    if e.status = 'entregue' then
      if e.marcado_em < now() - interval '24 hours' then raise exception 'Passou de 24 horas. Peça a correção à logística'; end if;
      update public.entregas set status = 'pendente', marcado_em = null, marcado_por = eu, observacao = null where id = e.id;
    else
      update public.entregas set retirada_em = null, retirada_por = null, retirada_nome = null where id = e.id;
      insert into public.entrega_eventos (entrega_id, status, marcado_em, por) values (e.id, 'retirada_desfeita', now(), eu);
    end if;
  end loop;
end $$;

-- A rota inteira do motorista, nas cargas que levam clientes do vendedor. Das paradas dos outros vendedores
-- saem só cliente, cidade, ordem e situação: sem valor, telefone, endereço, nota ou motivo (decisão do Marcelo, 31/12/2026).
create or replace function public.vendedor_cargas() returns jsonb
 language plpgsql stable security definer set search_path to '' as $$
begin
  perform privado.exigir_papel('vendedor');
  return coalesce((
    with cs as (select c.* from public.cargas c where c.data >= (now() at time zone 'America/Sao_Paulo')::date - 15 and privado.carga_tem_entrega_visivel(c.id)),
      ps as (select e.carga_id, e.cliente_id, min(coalesce(e.ordem, 9999)) as ordem, min(e.id) as id, max(e.marcado_em) as em, bool_or(privado.pode_ver_entrega(e)) as minha,
          array_agg(distinct case when e.retirada_em is not null and e.status in ('pendente', 'retornar') then 'com_vendedor' else e.status end) as st
        from public.entregas e where e.carga_id in (select id from cs) group by e.carga_id, e.cliente_id, case when e.cliente_id is null then e.id end)
    select jsonb_object_agg(c.id, jsonb_build_object('data', c.data, 'placa', c.placa, 'regiao', c.regiao, 'motorista', m.nome, 'saiu_em', c.saiu_em,
      'paradas', (select jsonb_agg(jsonb_build_object('cliente_id', case when p.minha then p.cliente_id end, 'cliente', coalesce(k.nome, 'Cliente'), 'cidade', k.cidade, 'minha', p.minha, 'em', p.em,
          'status', case when cardinality(p.st) = 1 then p.st[1] when 'pendente' = any(p.st) then 'pendente' when 'retornar' = any(p.st) then 'retornar' when 'com_vendedor' = any(p.st) then 'com_vendedor' else 'parcial' end) order by p.ordem, p.id)
        from ps p left join public.clientes k on k.id = p.cliente_id where p.carga_id = c.id)))
    from cs c left join public.pessoas m on m.id = c.motorista_id), '{}'::jsonb);
end $$;

revoke all on function privado.proteger_retirada(), privado.vendedor_entregas(bigint[]) from public, anon, authenticated;
revoke all on function public.vendedor_retirar(bigint[], timestamptz), public.vendedor_entregar(bigint[], timestamptz, text), public.vendedor_desfazer(bigint[]), public.vendedor_cargas() from public, anon;
grant execute on function public.vendedor_retirar(bigint[], timestamptz), public.vendedor_entregar(bigint[], timestamptz, text), public.vendedor_desfazer(bigint[]), public.vendedor_cargas() to authenticated;
--#### 20261231 vendedor_recusa (igual a supabase/migrations/20261231_vendedor_recusa.sql)
-- Vendedor registra a recusa do cliente, com os mesmos motivos e foto do motorista, e diz com quem ficou a mercadoria (pedido do Marcelo, 31/12/2026).
-- Rodar depois de 20261231_vendedor_retirada.sql.
alter table public.entregas add column if not exists devolucao_com text check (devolucao_com in ('vendedor', 'motorista', 'empresa'));
comment on column public.entregas.devolucao_com is 'Recusa registrada pelo vendedor: com quem está a mercadoria que voltou';

create or replace function public.vendedor_recusa(p_ids bigint[], p_em timestamptz, p_motivo int, p_obs text, p_foto text, p_com text) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); e public.entregas; m public.motivos; d jsonb;
begin
  select * into m from public.motivos where id = p_motivo and ativo;
  if not found then raise exception 'Escolha o motivo'; end if;
  if m.exige_foto and p_foto is null then raise exception 'Esse motivo pede uma foto do local'; end if;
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

-- A mercadoria recusada que estava com o vendedor foi para o motorista ou para a empresa
create or replace function public.vendedor_devolveu(p_ids bigint[], p_com text) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); e public.entregas;
begin
  if p_com is null or p_com not in ('motorista', 'empresa') then raise exception 'Diga para quem você devolveu a mercadoria'; end if;
  for e in select * from privado.vendedor_entregas(p_ids) loop
    if e.retirada_por is distinct from eu or e.status <> 'nao_entregue' or e.devolucao_com is null then raise exception 'Esta mercadoria não está com você'; end if;
    if e.devolucao_com = p_com then continue; end if;
    if e.devolucao_com <> 'vendedor' then raise exception 'A devolução desta mercadoria já foi registrada'; end if;
    update public.entregas set devolucao_com = p_com where id = e.id;
    insert into public.entrega_eventos (entrega_id, status, marcado_em, por) values (e.id, 'devolvida_' || p_com, now(), eu);
  end loop;
end $$;

-- Toque errado: agora também desfaz a recusa (até 24 h)
create or replace function public.vendedor_desfazer(p_ids bigint[]) returns void
 language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('vendedor'); e public.entregas;
begin
  for e in select * from privado.vendedor_entregas(p_ids) loop
    if e.retirada_por is distinct from eu then raise exception 'Esta mercadoria não está com você'; end if;
    if e.status in ('entregue', 'nao_entregue') then
      if e.marcado_em < now() - interval '24 hours' then raise exception 'Passou de 24 horas. Peça a correção à logística'; end if;
      update public.entregas set status = 'pendente', marcado_em = null, marcado_por = eu, observacao = null, motivo_id = null, foto_path = null, devolucao = null, peso_devolvido_kg = null, devolucao_com = null where id = e.id;
    else
      update public.entregas set retirada_em = null, retirada_por = null, retirada_nome = null where id = e.id;
      insert into public.entrega_eventos (entrega_id, status, marcado_em, por) values (e.id, 'retirada_desfeita', now(), eu);
    end if;
  end loop;
end $$;

-- Quem registrou a recusa não recebe aviso da própria marcação
create or replace function privado.gerar_avisos() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.status in ('nao_entregue','parcial') and old.status is distinct from new.status then
    insert into public.avisos (entrega_id, pessoa_id, canal)
    select new.id, p.id, 'app' from public.pessoas p
     where p.ativo and p.recebe_avisos and p.aviso_app and not (p.papel = 'vendedor' and p.id is not distinct from new.marcado_por) and (
       (p.papel in ('gestor','logistica') and exists (select 1 from public.pessoa_empresas pe where pe.pessoa_id = p.id and pe.empresa_id = new.empresa_id))
       or (p.papel = 'vendedor' and (p.id = new.vendedor_id or exists (
             select 1 from public.carteira k where k.cliente_id = new.cliente_id and k.empresa_id = new.empresa_id and k.vendedor_id = p.id))));
  end if;
  return new;
end $$;

-- Foto: o vendedor só envia para a entrega que está com ele
create policy fotos_ins_vendedor on storage.objects for insert to authenticated with check (
  bucket_id = 'fotos-entregas' and privado.meu_papel() = 'vendedor' and exists (select 1 from public.entregas e where e.id::text = (storage.foldername(name))[1] and e.retirada_por = privado.meu_id()));

revoke all on function public.vendedor_recusa(bigint[], timestamptz, int, text, text, text), public.vendedor_devolveu(bigint[], text) from public, anon;
grant execute on function public.vendedor_recusa(bigint[], timestamptz, int, text, text, text), public.vendedor_devolveu(bigint[], text) to authenticated;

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

-- Lista das não entregas e recusas registradas sem foto, para o gerente revisar (Marcelo, 31/12/2026).
-- Rodar depois de 20261231_vendedor_recusa_foto.sql. A tela só chama com CONFIG semFotoRevisao: true.
-- A fonte é o histórico (entrega_eventos): desfazer ou refazer a marcação não apaga o registro sem foto.
-- Uma parada com várias notas conta uma vez: mesma pessoa e mesma hora.
create table public.sem_foto_revisoes (
  por uuid not null references public.pessoas(id) on delete cascade,
  marcado_em timestamptz not null,
  revisado_por uuid references public.pessoas(id) on delete set null,
  revisado_em timestamptz not null default now(),
  primary key (por, marcado_em));
alter table public.sem_foto_revisoes enable row level security; -- sem policy: só pelas funções abaixo
revoke all on public.sem_foto_revisoes from anon, authenticated;

create function public.sem_foto_lista() returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare r jsonb;
begin
  perform privado.exigir_papel('gestor');
  with ev as (
    select v.por, v.marcado_em, bool_or(coalesce(v.observacao, '') like 'Sem foto: %') as sem, min(v.observacao) as obs, min(v.motivo_id) as motivo,
      min(c.nome) as cliente, min(c.cidade) as cidade, min(e.id) as entrega
    from public.entrega_eventos v join public.entregas e on e.id = v.entrega_id left join public.clientes c on c.id = e.cliente_id
    where v.status = 'nao_entregue' and v.por is not null and v.marcado_em is not null group by v.por, v.marcado_em)
  select jsonb_build_object(
    'pessoas', coalesce((select jsonb_agg(x order by x.sem_foto desc, x.nome) from (
      select p.nome, p.papel, count(*) filter (where ev.sem) as sem_foto, count(*) as total from ev join public.pessoas p on p.id = ev.por
      where ev.marcado_em > now() - interval '30 days' group by p.id, p.nome, p.papel having bool_or(ev.sem)) x), '[]'),
    'lista', coalesce((select jsonb_agg(y order by y.revisado_em is not null, y.marcado_em desc) from (
      select ev.por, ev.marcado_em, p.nome, p.papel, ev.cliente, ev.cidade, ev.entrega, ev.obs, m.descricao as motivo, r.revisado_em, q.nome as revisado_por
      from ev join public.pessoas p on p.id = ev.por left join public.motivos m on m.id = ev.motivo
      left join public.sem_foto_revisoes r on r.por = ev.por and r.marcado_em = ev.marcado_em left join public.pessoas q on q.id = r.revisado_por
      where ev.sem and (r.por is null or ev.marcado_em > now() - interval '30 days')) y), '[]')) into r;
  return r;
end $$;

create function public.sem_foto_revisar(p_por uuid, p_marcado_em timestamptz, p_revisada boolean) returns void language plpgsql security definer set search_path to '' as $$
declare eu uuid := privado.exigir_papel('gestor');
begin
  if not exists (select 1 from public.entrega_eventos where por = p_por and marcado_em = p_marcado_em and observacao like 'Sem foto: %') then raise exception 'Registro não encontrado. Atualize a tela'; end if;
  if p_revisada then insert into public.sem_foto_revisoes (por, marcado_em, revisado_por) values (p_por, p_marcado_em, eu) on conflict do nothing;
  else delete from public.sem_foto_revisoes where por = p_por and marcado_em = p_marcado_em; end if;
end $$;
revoke all on function public.sem_foto_lista(), public.sem_foto_revisar(uuid, timestamptz, boolean) from public, anon;
grant execute on function public.sem_foto_lista(), public.sem_foto_revisar(uuid, timestamptz, boolean) to authenticated;
