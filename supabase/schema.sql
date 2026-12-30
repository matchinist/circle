-- Circle on Supabase. Paste this whole file into the SQL editor and run it. Running it again is safe.
--
-- Tables live in the "circle" schema, which the Data API does not expose. The browser can only call the
-- functions at the bottom, and each one works out who is calling from auth.uid().

create schema if not exists circle;
revoke all on schema circle from public, anon, authenticated;

create table if not exists circle.users (
  id           uuid primary key references auth.users on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60)
);

create table if not exists circle.invites (
  token_hash  text primary key,
  inviter_id  uuid not null references circle.users on delete cascade,
  expires_at  timestamptz not null,
  accepted_by uuid references circle.users on delete set null,
  accepted_at timestamptz
);

create table if not exists circle.friendships (
  user_a uuid not null references circle.users on delete cascade,
  user_b uuid not null references circle.users on delete cascade,
  primary key (user_a, user_b),
  check (user_a < user_b)
);
create index if not exists friendships_user_b on circle.friendships (user_b);

create table if not exists circle.blocks (
  blocker_id uuid not null references circle.users on delete cascade,
  blocked_id uuid not null references circle.users on delete cascade,
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create table if not exists circle.posts (
  id         uuid primary key default gen_random_uuid(),
  author_id  uuid not null references circle.users on delete cascade,
  type       text not null,
  payload    jsonb not null,
  created_at timestamptz(3) not null default now()
);
create index if not exists posts_feed on circle.posts (created_at desc, id desc);

create table if not exists circle.post_tags (
  post_id uuid not null references circle.posts on delete cascade,
  user_id uuid not null references circle.users on delete cascade,
  primary key (post_id, user_id)
);
create index if not exists post_tags_user on circle.post_tags (user_id);

create table if not exists circle.responses (
  post_id    uuid not null,
  user_id    uuid not null,
  payload    jsonb not null,
  created_at timestamptz(3) not null default now(),
  primary key (post_id, user_id),
  foreign key (post_id, user_id) references circle.post_tags on delete cascade
);

create table if not exists circle.comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references circle.posts on delete cascade,
  user_id    uuid not null references circle.users on delete cascade,
  body       text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz(3) not null default now()
);
create index if not exists comments_post on circle.comments (post_id, created_at);

create table if not exists circle.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references circle.users on delete cascade,
  actor_id   uuid not null references circle.users on delete cascade,
  post_id    uuid not null references circle.posts on delete cascade,
  kind       text not null check (kind in ('mention', 'response', 'comment')),
  created_at timestamptz(3) not null default now(),
  read_at    timestamptz(3)
);
create index if not exists notifications_user on circle.notifications (user_id, created_at desc);

-- A second lock: even if the schema were exposed by mistake, no row is readable without a policy.
alter table circle.users enable row level security;
alter table circle.invites enable row level security;
alter table circle.friendships enable row level security;
alter table circle.blocks enable row level security;
alter table circle.posts enable row level security;
alter table circle.post_tags enable row level security;
alter table circle.responses enable row level security;
alter table circle.comments enable row level security;
alter table circle.notifications enable row level security;

---------------------------------------------------------------------------------------------- helpers

create or replace function circle.fail(message text) returns void language plpgsql as $$
begin
  raise exception '%', message;
end $$;

-- The signed-in person, who must already have chosen a name.
create or replace function circle.me() returns uuid language plpgsql stable set search_path = '' as $$
declare mine uuid;
begin
  select id into mine from circle.users where id = auth.uid();
  if mine is null then perform circle.fail('Sign in required'); end if;
  return mine;
end $$;

create or replace function circle.are_friends(a uuid, b uuid) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from circle.friendships f where f.user_a = least(a, b) and f.user_b = greatest(a, b));
$$;

create or replace function circle.is_blocked(a uuid, b uuid) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from circle.blocks x
                 where (x.blocker_id = a and x.blocked_id = b) or (x.blocker_id = b and x.blocked_id = a));
$$;

-- Mentions that still count: the person is still a friend of the author.
create or replace function circle.active_tags(p_post uuid) returns setof uuid language sql stable set search_path = '' as $$
  select t.user_id from circle.post_tags t join circle.posts p on p.id = t.post_id
  where t.post_id = p_post and circle.are_friends(p.author_id, t.user_id);
$$;

-- Who sees a post: someone must still be mentioned, and the viewer is the author, one of the mentioned,
-- or a friend of the author and of every mentioned person.
create or replace function circle.visible(p_post uuid, viewer uuid) returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from circle.posts p
    where p.id = p_post
      and exists (select 1 from circle.active_tags(p.id))
      and (p.author_id = viewer
           or viewer in (select circle.active_tags(p.id))
           or (circle.are_friends(viewer, p.author_id)
               and not exists (select 1 from circle.active_tags(p.id) t where not circle.are_friends(viewer, t))))
  );
$$;

-- Within a visible post, you only read replies from the author, yourself and your friends.
create or replace function circle.readable(viewer uuid, author uuid, speaker uuid) returns boolean language sql stable set search_path = '' as $$
  select speaker = author or speaker = viewer or circle.are_friends(viewer, speaker);
$$;

create or replace function circle.person(p_id uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', u.id, 'displayName', u.display_name) from circle.users u where u.id = p_id;
$$;

create or replace function circle.post_json(p circle.posts, viewer uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'type', p.type, 'payload', p.payload, 'createdAt', p.created_at,
    'author', circle.person(p.author_id),
    'mentioned', coalesce((select jsonb_agg(circle.person(u.id) order by u.display_name, u.id) from circle.users u
                           where u.id in (select circle.active_tags(p.id)) and not circle.is_blocked(u.id, viewer)), '[]'),
    'responses', coalesce((select jsonb_agg(jsonb_build_object('user', circle.person(r.user_id), 'payload', r.payload)
                                            order by r.created_at)
                           from circle.responses r
                           where r.post_id = p.id and circle.readable(viewer, p.author_id, r.user_id)), '[]'),
    'commentCount', (select count(*) from circle.comments c
                     where c.post_id = p.id and circle.readable(viewer, p.author_id, c.user_id)));
$$;

-- The 30-friend limit and blocks, checked under row locks so concurrent requests cannot slip past.
create or replace function circle.check_friendship() returns trigger language plpgsql set search_path = '' as $$
begin
  perform 1 from circle.users where id in (new.user_a, new.user_b) order by id for no key update;
  if circle.is_blocked(new.user_a, new.user_b) then
    perform circle.fail('Invite is invalid, expired or already used');
  end if;
  if (select count(*) from circle.friendships where new.user_a in (user_a, user_b)) >= 30
     or (select count(*) from circle.friendships where new.user_b in (user_a, user_b)) >= 30 then
    perform circle.fail('One of you already has 30 friends');
  end if;
  return new;
end $$;

create or replace trigger friendships_check before insert on circle.friendships
  for each row execute function circle.check_friendship();

-- A trimmed string field of at most "size" characters, or an error.
create or replace function circle.text_field(p jsonb, key text, size int, required boolean default true)
returns text language plpgsql immutable set search_path = '' as $$
declare value text;
begin
  if p -> key is not null and jsonb_typeof(p -> key) <> 'string' then perform circle.fail(key || ' must be text'); end if;
  value := nullif(btrim(p ->> key, E' \t\r\n'), '');
  if value is null and required then perform circle.fail(key || ' is required'); end if;
  if char_length(value) > size then perform circle.fail(key || ' is too long'); end if;
  return value;
end $$;

-- Returns the payload reduced to the allowed fields. packages/shared/src/posts.ts mirrors these rules.
create or replace function circle.clean_payload(p_type text, p jsonb) returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  items jsonb;
  url text;
  host text;
  allowed text;
  item jsonb;
begin
  if jsonb_typeof(p) is distinct from 'object' then perform circle.fail('Invalid post'); end if;
  if p_type = 'ab' then
    return jsonb_build_object('question', circle.text_field(p, 'question', 300),
                              'a', circle.text_field(p, 'a', 80), 'b', circle.text_field(p, 'b', 80));
  elsif p_type = 'question' then
    return jsonb_build_object('question', circle.text_field(p, 'question', 500));
  elsif p_type = 'ranking' then
    if jsonb_typeof(p -> 'items') is distinct from 'array' then perform circle.fail('Items are required'); end if;
    if jsonb_array_length(p -> 'items') not between 2 and 6 then perform circle.fail('Give 2 to 6 items'); end if;
    items := '[]';
    for item in select value from jsonb_array_elements(p -> 'items') loop
      items := items || to_jsonb(circle.text_field(jsonb_build_object('item', item), 'item', 80));
    end loop;
    return jsonb_build_object('question', circle.text_field(p, 'question', 300), 'items', items);
  elsif p_type in ('movie', 'music', 'place') then
    url := circle.text_field(p, 'url', 2000, false);
    if url is not null then
      -- Only a plain "https://host/..." address: no user names, ports or look-alike tricks.
      host := lower(substring(url from '^https?://([A-Za-z0-9.-]+)(?:[/?#]|$)'));
      allowed := case p_type
        when 'movie' then '^(www\.|m\.)?imdb\.com$'
        when 'music' then '^(open\.spotify\.com|spotify\.link)$'
        else '^(maps\.app\.goo\.gl|goo\.gl|(maps|www)\.google\.(com|[a-z]{2}|(com|co)\.[a-z]{2})|google\.(com|[a-z]{2}|(com|co)\.[a-z]{2}))$'
      end;
      if host is null or host !~ allowed or url ~ '\s'
         or (p_type = 'place' and host !~ '^maps\.' and url !~* '^https?://[^/]+/maps') then
        perform circle.fail(case p_type when 'movie' then 'Use an IMDb link' when 'music' then 'Use a Spotify link' else 'Use a Google Maps link' end);
      end if;
    end if;
    return jsonb_strip_nulls(jsonb_build_object('title', circle.text_field(p, 'title', 200), 'url', url,
                                                'note', circle.text_field(p, 'note', 500, false)));
  elsif p_type = 'praise' then
    if p ->> 'skill' is null or p ->> 'skill' not in
       ('cooking', 'humour', 'kindness', 'style', 'advice', 'creativity', 'listening', 'sport') then
      perform circle.fail('Choose a skill');
    end if;
    return jsonb_strip_nulls(jsonb_build_object('skill', p ->> 'skill', 'note', circle.text_field(p, 'note', 500, false)));
  end if;
  perform circle.fail('Unknown type');
end $$;

---------------------------------------------------------------------------- functions the app may call

create or replace function public.me() returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then perform circle.fail('Sign in required'); end if;
  -- null means signed in, but no name chosen yet.
  return (select jsonb_build_object('id', u.id, 'displayName', u.display_name, 'skills', coalesce((
            select jsonb_agg(jsonb_build_object('skill', s.skill, 'count', s.total) order by s.total desc, s.skill)
            from (select p.payload ->> 'skill' as skill, count(distinct p.author_id) as total
                  from circle.posts p join circle.post_tags t on t.post_id = p.id
                  where p.type = 'praise' and t.user_id = u.id group by 1) s), '[]'))
          from circle.users u where u.id = auth.uid());
end $$;

create or replace function public.create_profile(p_name text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then perform circle.fail('Sign in required'); end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 60 then perform circle.fail('Choose a name'); end if;
  insert into circle.users (id, display_name) values (auth.uid(), btrim(p_name)) on conflict (id) do nothing;
end $$;

create or replace function public.friends() returns jsonb language plpgsql security definer set search_path = '' as $$
declare mine uuid := circle.me();
begin
  return jsonb_build_object('limit', 30, 'friends', coalesce((
    select jsonb_agg(circle.person(u.id) order by u.display_name, u.id)
    from circle.users u where circle.are_friends(mine, u.id)), '[]'));
end $$;

create or replace function public.remove_friend(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare mine uuid := circle.me();
begin
  delete from circle.friendships where user_a = least(mine, p_id) and user_b = greatest(mine, p_id);
end $$;

create or replace function public.blocks() returns jsonb language plpgsql security definer set search_path = '' as $$
declare mine uuid := circle.me();
begin
  return jsonb_build_object('blocked', coalesce((
    select jsonb_agg(circle.person(u.id) order by u.display_name, u.id)
    from circle.blocks b join circle.users u on u.id = b.blocked_id where b.blocker_id = mine), '[]'));
end $$;

create or replace function public.block(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare mine uuid := circle.me();
begin
  if p_id = mine then perform circle.fail('You cannot block yourself'); end if;
  -- The same locks, in the same order, as the friendship trigger.
  perform 1 from circle.users where id in (mine, p_id) order by id for no key update;
  if not exists (select 1 from circle.users where id = p_id) then perform circle.fail('Not found'); end if;
  insert into circle.blocks values (mine, p_id) on conflict do nothing;
  delete from circle.friendships where user_a = least(mine, p_id) and user_b = greatest(mine, p_id);
end $$;

create or replace function public.unblock(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare mine uuid := circle.me();
begin
  delete from circle.blocks where blocker_id = mine and blocked_id = p_id;
end $$;

create or replace function public.create_invite() returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  mine uuid := circle.me();
  token text := replace(gen_random_uuid()::text, '-', '');
begin
  delete from circle.invites where inviter_id = mine and accepted_at is null and expires_at <= now();
  if (select count(*) from circle.invites where inviter_id = mine and accepted_at is null) >= 60 then
    perform circle.fail('You have too many unused invites. Wait for some to expire.');
  end if;
  insert into circle.invites (token_hash, inviter_id, expires_at)
  values (encode(sha256(convert_to(token, 'UTF8')), 'hex'), mine, now() + interval '7 days');
  return jsonb_build_object('token', token);
end $$;

create or replace function public.peek_invite(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  mine uuid := circle.me();
  inviter uuid;
begin
  select inviter_id into inviter from circle.invites
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and accepted_at is null and expires_at > now() and inviter_id <> mine;
  if inviter is null or circle.is_blocked(inviter, mine) then
    perform circle.fail('Invite is invalid, expired or already used');
  end if;
  return jsonb_build_object('inviterId', inviter, 'inviterName', circle.person(inviter) ->> 'displayName');
end $$;

create or replace function public.accept_invite(p_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  mine uuid := circle.me();
  inviter uuid;
begin
  -- Claiming with one update makes the invite single-use. A later error rolls the claim back.
  update circle.invites set accepted_by = mine, accepted_at = now()
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and accepted_at is null and expires_at > now() and inviter_id <> mine
  returning inviter_id into inviter;
  if inviter is null then perform circle.fail('Invite is invalid, expired or already used'); end if;
  if circle.are_friends(mine, inviter) then perform circle.fail('You are already friends'); end if;
  insert into circle.friendships values (least(mine, inviter), greatest(mine, inviter));
  return jsonb_build_object('friendId', inviter);
end $$;

create or replace function public.delete_account() returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then perform circle.fail('Sign in required'); end if;
  delete from auth.users where id = auth.uid();
end $$;

create or replace function public.create_post(p_type text, p_mention_ids uuid[], p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  mine uuid := circle.me();
  clean jsonb := circle.clean_payload(p_type, p_payload);
  ids uuid[] := (select array_agg(distinct x) from unnest(p_mention_ids) x where x is not null);
  new_id uuid;
  friends int;
begin
  if coalesce(cardinality(ids), 0) not between 1 and 30 then perform circle.fail('Mention 1 to 30 friends'); end if;
  -- The row locks stop a friendship being removed while we write.
  select count(*) into friends from (
    select 1 from circle.friendships
    where (user_a = mine and user_b = any(ids)) or (user_b = mine and user_a = any(ids))
    for share) locked;
  if friends <> cardinality(ids) then perform circle.fail('You can only mention your friends'); end if;
  insert into circle.posts (author_id, type, payload) values (mine, p_type, clean) returning id into new_id;
  insert into circle.post_tags select new_id, x from unnest(ids) x;
  insert into circle.notifications (user_id, actor_id, post_id, kind) select x, mine, new_id, 'mention' from unnest(ids) x;
  return jsonb_build_object('id', new_id);
end $$;

create or replace function public.feed(p_limit int default 20, p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  mine uuid := circle.me();
  size int := least(greatest(coalesce(p_limit, 20), 1), 50);
  items jsonb;
begin
  select coalesce(jsonb_agg(circle.post_json(p, mine) order by p.created_at desc, p.id desc), '[]') into items
  from circle.posts p
  where p.id in (select x.id from circle.posts x
                 where (p_before_at is null or (x.created_at, x.id) < (p_before_at, p_before_id))
                   and circle.visible(x.id, mine)
                 order by x.created_at desc, x.id desc limit size + 1);
  return jsonb_build_object(
    'items', case when jsonb_array_length(items) > size then items - size else items end,
    'nextCursor', case when jsonb_array_length(items) > size then 'more' end);
end $$;

create or replace function public.get_post(p_id uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  mine uuid := circle.me();
  post circle.posts;
begin
  select * into post from circle.posts where id = p_id;
  if post.id is null or not circle.visible(p_id, mine) then perform circle.fail('Not found'); end if;
  return circle.post_json(post, mine) || jsonb_build_object('comments', coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'body', c.body, 'createdAt', c.created_at, 'user', circle.person(c.user_id))
                     order by c.created_at, c.id)
    from circle.comments c where c.post_id = p_id and circle.readable(mine, post.author_id, c.user_id)), '[]'));
end $$;

create or replace function public.respond(p_id uuid, p_payload jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare
  mine uuid := circle.me();
  post circle.posts;
  clean jsonb;
  total int;
  first boolean;
begin
  select * into post from circle.posts where id = p_id;
  if post.id is null or not circle.visible(p_id, mine) then perform circle.fail('Not found'); end if;
  if post.type = 'praise' or not exists (select 1 from circle.post_tags where post_id = p_id and user_id = mine) then
    perform circle.fail('You cannot respond to this');
  end if;
  if post.type = 'ab' then
    if p_payload -> 'choice' is null or p_payload -> 'choice' not in ('0'::jsonb, '1'::jsonb) then perform circle.fail('Choose A or B'); end if;
    clean := jsonb_build_object('choice', p_payload -> 'choice');
  elsif post.type = 'question' then
    clean := jsonb_build_object('text', circle.text_field(p_payload, 'text', 1000));
  elsif post.type = 'ranking' then
    total := jsonb_array_length(post.payload -> 'items');
    -- Every position 0 .. total-1 must appear exactly once.
    if jsonb_typeof(p_payload -> 'order') is distinct from 'array'
       or jsonb_array_length(p_payload -> 'order') <> total
       or (select count(*) from generate_series(0, total - 1) i where p_payload -> 'order' @> to_jsonb(i)) <> total then
      perform circle.fail('Rank every item once');
    end if;
    clean := jsonb_build_object('order', p_payload -> 'order');
  else
    if p_payload -> 'stars' is null or p_payload -> 'stars' not in ('1'::jsonb, '2', '3', '4', '5') then perform circle.fail('Rate 1 to 5'); end if;
    clean := jsonb_build_object('stars', p_payload -> 'stars');
  end if;
  insert into circle.responses (post_id, user_id, payload) values (p_id, mine, clean)
  on conflict (post_id, user_id) do update set payload = excluded.payload
  returning (xmax = 0) into first;
  -- Changing your mind does not alert the author again.
  if first then
    insert into circle.notifications (user_id, actor_id, post_id, kind) values (post.author_id, mine, p_id, 'response');
  end if;
end $$;

create or replace function public.add_comment(p_id uuid, p_body text) returns void language plpgsql security definer set search_path = '' as $$
declare
  mine uuid := circle.me();
  author uuid;
  text_body text := circle.text_field(jsonb_build_object('comment', p_body), 'comment', 1000);
begin
  select author_id into author from circle.posts where id = p_id;
  if author is null or not circle.visible(p_id, mine) then perform circle.fail('Not found'); end if;
  if author <> mine and not exists (select 1 from circle.post_tags where post_id = p_id and user_id = mine) then
    perform circle.fail('Only the people in this post can comment');
  end if;
  insert into circle.comments (post_id, user_id, body) values (p_id, mine, text_body);
  -- The author's comments alert the mentioned friends; everyone else's alert the author.
  if author = mine then
    insert into circle.notifications (user_id, actor_id, post_id, kind)
    select t, mine, p_id, 'comment' from circle.active_tags(p_id) t;
  else
    insert into circle.notifications (user_id, actor_id, post_id, kind) values (author, mine, p_id, 'comment');
  end if;
end $$;

-- The author deletes the post. A mentioned friend removes only their own mention.
create or replace function public.delete_post(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare mine uuid := circle.me();
begin
  delete from circle.posts where id = p_id and author_id = mine;
  if found then return; end if;
  delete from circle.post_tags where post_id = p_id and user_id = mine;
  if not found then perform circle.fail('Not found'); end if;
  delete from circle.notifications where post_id = p_id and user_id = mine;
end $$;

create or replace function public.notifications() returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  mine uuid := circle.me();
  items jsonb;
begin
  select coalesce(jsonb_agg(row order by at desc), '[]') into items from (
    select n.created_at as at, jsonb_build_object('id', n.id, 'kind', n.kind, 'postId', n.post_id, 'createdAt', n.created_at,
             'unread', n.read_at is null, 'type', p.type, 'actor', circle.person(n.actor_id)) as row
    from circle.notifications n join circle.posts p on p.id = n.post_id
    where n.user_id = mine and circle.visible(n.post_id, mine) and circle.readable(mine, p.author_id, n.actor_id)
    order by n.created_at desc limit 40) recent;
  return jsonb_build_object('items', items,
    'unread', (select count(*) from jsonb_array_elements(items) i where (i ->> 'unread')::boolean));
end $$;

create or replace function public.read_notifications() returns void language plpgsql security definer set search_path = '' as $$
declare mine uuid := circle.me();
begin
  update circle.notifications set read_at = now() where user_id = mine and read_at is null;
end $$;

------------------------------------------------------------------------------------------ permissions

-- Supabase lets everyone run new functions by default. Take that away, then allow signed-in people the API.
revoke execute on all functions in schema circle from public, anon, authenticated;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (
             'me', 'create_profile', 'friends', 'remove_friend', 'blocks', 'block', 'unblock', 'create_invite',
             'peek_invite', 'accept_invite', 'delete_account', 'create_post', 'feed', 'get_post', 'respond',
             'add_comment', 'delete_post', 'notifications', 'read_notifications')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- Tell the Data API about the new functions.
notify pgrst, 'reload schema';
