create extension if not exists pg_jsonschema with schema extensions;

create table app_private.planning_release (
  session_cutoff timestamptz not null
);
alter table app_private.planning_release enable row level security;

create table app_private.legacy_planning_sessions (
  session_id uuid primary key references auth.sessions(id) on delete cascade
);
alter table app_private.legacy_planning_sessions enable row level security;

-- Legacy OAuth distributes ordinary Auth sessions, without the native
-- OAuth client_id claim. Mark them before the old Edge function returns
-- the credentials, including during the DB-before-Edge deployment.
create function app_private.mark_legacy_planning_session()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  payload text := translate(split_part(new.access_token, '.', 2), '-_', '+/');
  token_session uuid;
begin
  if tg_op = 'UPDATE' and new.access_token is not distinct from old.access_token then
    return new;
  end if;
  token_session := (convert_from(decode(rpad(payload, ((length(payload) + 3) / 4) * 4, '='), 'base64'), 'UTF8')
    ::jsonb ->> 'session_id')::uuid;
  if token_session is null or not exists (
    select from auth.sessions where id = token_session and user_id = new.user_id
  ) then
    raise invalid_parameter_value using message = 'Legacy token has no matching session';
  end if;
  insert into app_private.legacy_planning_sessions (session_id) values (token_session) on conflict do nothing;
  return new;
end;
$$;

create trigger mark_legacy_planning_session
before insert or update of access_token on public.chatgpt_oauth_tokens
for each row execute function app_private.mark_legacy_planning_session();

-- CREATE TRIGGER has locked issuance writes for the rest of the migration.
-- Set the cutoff only now, so no unmarked session can slip through rollout.
insert into app_private.planning_release values (clock_timestamp());

create function app_private.can_manage_planning(p_household_id uuid)
returns boolean language sql stable set search_path = ''
as $$
  select coalesce(public.user_household_role(p_household_id) in ('owner', 'member'), false)
$$;

create function public.can_read_planning(p_household_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select app_private.can_manage_planning(p_household_id)
    and (auth.jwt() ->> 'client_id') is null
    and exists (
      select from auth.sessions s
      where s.id = (auth.jwt() ->> 'session_id')::uuid and s.user_id = auth.uid()
        and s.created_at >= (select session_cutoff from app_private.planning_release)
        and not exists (select from app_private.legacy_planning_sessions l where l.session_id = s.id)
    )
$$;

create table app_private.household_planning (
  household_id uuid primary key references public.households(id) on delete cascade,
  revision integer not null check (revision > 0),
  document jsonb not null
);
alter table app_private.household_planning enable row level security;

alter table public.meal_plans add constraint meal_plans_household_identity unique (id, household_id);
create table app_private.meal_reviews (
  meal_id uuid primary key,
  household_id uuid not null,
  revision integer not null check (revision > 0),
  document jsonb not null,
  foreign key (meal_id, household_id) references public.meal_plans(id, household_id) on delete cascade
);
alter table app_private.meal_reviews enable row level security;
create index meal_reviews_household_idx on app_private.meal_reviews(household_id);

-- Realtime carries only an invalidation, never a roster or review payload.
create table public.planning_signals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null unique references public.households(id) on delete cascade,
  changed_at timestamptz not null default clock_timestamp()
);
alter table public.planning_signals enable row level security;
revoke all on public.planning_signals from public, anon, authenticated;
grant select on public.planning_signals to authenticated;
create policy "First-party household planners get planning signals"
on public.planning_signals for select to authenticated using (public.can_read_planning(household_id));
alter publication supabase_realtime add table public.planning_signals;

create table public.household_portions (
  household_id uuid primary key references public.households(id) on delete cascade,
  adults integer,
  children integer,
  babies integer,
  check ((adults is null and children is null and babies is null)
    or (adults is not null and children is not null and babies is not null
      and adults >= 0 and children >= 0 and babies >= 0))
);
alter table public.household_portions enable row level security;
revoke all on public.household_portions from public, anon, authenticated;
grant select on public.household_portions to authenticated;
create policy "Household collaborators can read effective portions"
on public.household_portions for select to authenticated using (public.is_household_member(household_id));
alter publication supabase_realtime add table public.household_portions;

create function app_private.signal_planning(p_household_id uuid)
returns void language sql set search_path = ''
as $$
  insert into public.planning_signals(household_id) values (p_household_id)
  on conflict (household_id) do update set changed_at = clock_timestamp()
$$;

create function app_private.planning_document(p_household_id uuid)
returns jsonb language sql stable set search_path = ''
as $$
  select coalesce((select document from app_private.household_planning where household_id = p_household_id),
    '{"version":1,"diners":[],"outcomes":[],"roster_counts":false,"encourage":false}'::jsonb)
$$;

create function app_private.require_planning(p_household_id uuid, p_app boolean)
returns void language plpgsql stable set search_path = ''
as $$
begin
  if not app_private.can_manage_planning(p_household_id) then
    raise insufficient_privilege using message = 'Only household Owners and Members can access planning details.';
  end if;
  if p_app and not public.can_read_planning(p_household_id) then
    raise insufficient_privilege using message = 'Sign in again in Planny Planny to use People and Outcomes.';
  end if;
end;
$$;

create function public.get_household_planning(p_household_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app_private.require_planning(p_household_id, true);
  return jsonb_build_object('document', app_private.planning_document(p_household_id),
    'revision', coalesce((select revision from app_private.household_planning where household_id = p_household_id), 0));
end;
$$;

create function public.save_household_planning(p_household_id uuid, p_revision integer, p_document jsonb)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  previous app_private.household_planning;
  use_roster boolean;
  adult_count integer;
  child_count integer;
  baby_count integer;
begin
  perform app_private.require_planning(p_household_id, true);
  perform from public.households where id = p_household_id for no key update;
  select * into previous from app_private.household_planning where household_id = p_household_id;
  if p_revision is distinct from coalesce(previous.revision, 0) then
    raise serialization_failure using message = 'People or outcomes changed. Reload and try again.';
  end if;

  if p_document is null or not extensions.jsonb_matches_schema($schema$
    {
      "type":"object","required":["version","diners","outcomes","roster_counts","encourage"],
      "properties":{
        "version":{"const":1},"roster_counts":{"type":"boolean"},"encourage":{"type":"boolean"},
        "diners":{"type":"array","maxItems":250,"items":{
          "type":"object","required":["id","name","category","birth_year","birth_month","archived"],
          "properties":{
            "id":{"type":"string","format":"uuid"},"name":{"type":"string","minLength":1,"maxLength":80},
            "category":{"enum":["adult","child","baby"]},
            "birth_year":{"type":["integer","null"],"minimum":1900,"maximum":9999},
            "birth_month":{"type":["integer","null"],"minimum":1,"maximum":12},
            "archived":{"type":"boolean"}
          }
        }},
        "outcomes":{"type":"array","maxItems":500,"items":{
          "type":"object","required":["id","title","detail","diner_id","archived"],
          "properties":{
            "id":{"type":"string","format":"uuid"},"title":{"type":"string","minLength":1,"maxLength":100},
            "detail":{"type":["string","null"],"maxLength":350},
            "diner_id":{"type":["string","null"],"format":"uuid"},"archived":{"type":"boolean"}
          }
        }}
      }
    }
  $schema$, p_document) then
    raise invalid_parameter_value using message = 'Invalid household planning document.';
  end if;

  if exists (
    select from jsonb_array_elements(p_document -> 'diners') as d
    where trim(d ->> 'name') = '' or d ->> 'id' <> ((d ->> 'id')::uuid)::text
      or ((d ->> 'birth_year') is null and (d ->> 'birth_month') is not null)
      or (d ->> 'birth_year')::integer > extract(year from current_date)
      or ((d ->> 'birth_year')::integer = extract(year from current_date)
        and (d ->> 'birth_month')::integer > extract(month from current_date))
  ) or exists (
    select from jsonb_array_elements(p_document -> 'diners') as d group by (d ->> 'id')::uuid having count(*) > 1
  ) or exists (
    select from jsonb_array_elements(p_document -> 'outcomes') as o group by (o ->> 'id')::uuid having count(*) > 1
  ) or exists (
    select from jsonb_array_elements(p_document -> 'outcomes') as o
    where trim(o ->> 'title') = '' or o ->> 'id' <> ((o ->> 'id')::uuid)::text
      or (o ->> 'diner_id' is not null and not exists (
      select from jsonb_array_elements(p_document -> 'diners') as d
      where d ->> 'id' = o ->> 'diner_id'
        and ((o ->> 'archived')::boolean or not (d ->> 'archived')::boolean)
    ))
  ) then
    raise invalid_parameter_value using message = 'Check names, ages and who each outcome belongs to.';
  end if;

  if exists (
    select from jsonb_array_elements(previous.document -> 'diners') as old
    where not exists (select from jsonb_array_elements(p_document -> 'diners') as d where d -> 'id' = old -> 'id')
  ) or exists (
    select from jsonb_array_elements(previous.document -> 'outcomes') as old
    where not exists (select from jsonb_array_elements(p_document -> 'outcomes') as o
      where o -> 'id' = old -> 'id' and o -> 'diner_id' = old -> 'diner_id')
  ) then
    raise invalid_parameter_value using message = 'Archive people and outcomes instead of deleting or moving them.';
  end if;

  use_roster := (p_document ->> 'roster_counts')::boolean;
  select count(*) filter (where d ->> 'category' = 'adult'),
    count(*) filter (where d ->> 'category' = 'child'),
    count(*) filter (where d ->> 'category' = 'baby')
    into adult_count, child_count, baby_count
  from jsonb_array_elements(p_document -> 'diners') as d where not (d ->> 'archived')::boolean;
  if adult_count + child_count + baby_count > 99 or (
    select count(*) from jsonb_array_elements(p_document -> 'outcomes') as o where not (o ->> 'archived')::boolean
  ) > 100 then
    raise invalid_parameter_value using message = 'A household can have up to 99 active people and 100 active outcomes.';
  end if;

  insert into app_private.household_planning values (p_household_id, p_revision + 1, p_document)
  on conflict (household_id) do update set revision = excluded.revision, document = excluded.document;
  if use_roster or exists (select from public.household_portions where household_id = p_household_id) then
    insert into public.household_portions as current (household_id, adults, children, babies)
    values (p_household_id, case when use_roster then adult_count end,
      case when use_roster then child_count end, case when use_roster then baby_count end)
    on conflict (household_id) do update set adults = excluded.adults, children = excluded.children, babies = excluded.babies
    where (current.adults, current.children, current.babies) is distinct from (excluded.adults, excluded.children, excluded.babies);
  end if;
  perform app_private.signal_planning(p_household_id);
  return p_revision + 1;
end;
$$;

create function public.get_meal_goal_reviews(p_household_id uuid, p_meal_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app_private.require_planning(p_household_id, true);
  if cardinality(p_meal_ids) > 370 then
    raise invalid_parameter_value using message = 'Request at most 370 meal reviews.';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'meal_id', meal_id, 'revision', revision, 'ticks', document -> 'ticks', 'none_applied', document -> 'none_applied'
  )) from app_private.meal_reviews where household_id = p_household_id and meal_id = any(p_meal_ids)), '[]');
end;
$$;

create function public.change_meal_goal_review(
  p_household_id uuid, p_meal_id uuid, p_action text, p_outcome_ids uuid[],
  p_revision integer default null, p_none_applied boolean default false
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  meal_title text;
  previous app_private.meal_reviews;
  plan jsonb;
  before_ticks jsonb;
  ticks jsonb;
  blocked jsonb;
  none_applied boolean;
  result jsonb;
  next_revision integer;
begin
  perform app_private.require_planning(p_household_id, p_action = 'app');
  if p_action is null or p_action not in ('app','mcp_add','mcp_remove')
    or p_outcome_ids is null or cardinality(p_outcome_ids) > 500 or array_position(p_outcome_ids, null) is not null
    or p_none_applied is null or (p_none_applied and (p_action <> 'app' or cardinality(p_outcome_ids) <> 0)) then
    raise invalid_parameter_value using message = 'Invalid meal outcome change.';
  end if;
  perform from public.households where id = p_household_id for no key update;
  select document ->> 'title' into meal_title from public.meal_plans
    where id = p_meal_id and household_id = p_household_id for key share;
  if not found then
    raise no_data_found using message = 'Meal not found in this household.';
  end if;
  select * into previous from app_private.meal_reviews where meal_id = p_meal_id and household_id = p_household_id;
  next_revision := coalesce(previous.revision, 0);
  if p_action = 'app' and p_revision is distinct from next_revision then
    raise serialization_failure using message = 'Someone changed these outcomes. Reopen the review and try again.';
  end if;
  plan := app_private.planning_document(p_household_id);
  before_ticks := coalesce(previous.document -> 'ticks', '{}'::jsonb);
  ticks := before_ticks;
  blocked := coalesce(previous.document -> 'blocked', '{}'::jsonb);
  none_applied := coalesce((previous.document ->> 'none_applied')::boolean, false);

  if exists (
    select from unnest(p_outcome_ids) as requested(id)
    where not exists (
      select from jsonb_array_elements(plan -> 'outcomes') as o
      where o ->> 'id' = requested.id::text and (
        not (o ->> 'archived')::boolean or p_action = 'mcp_remove'
        or (p_action = 'app' and before_ticks ? requested.id::text)
      )
    )
  ) then
    raise invalid_parameter_value using message = 'An outcome is unavailable in this household.';
  end if;

  if p_action = 'app' then
    if p_none_applied and not none_applied and not (plan ->> 'encourage')::boolean then
      raise invalid_parameter_value using message = 'Enable outcome encouragement to record None applied.';
    end if;
    none_applied := p_none_applied;
    select coalesce(jsonb_object_agg(id::text, coalesce(before_ticks -> id::text, '"app"'::jsonb)), '{}')
      into ticks from unnest(p_outcome_ids) as id;
    blocked := (blocked || coalesce((select jsonb_object_agg(key, true)
      from jsonb_object_keys(before_ticks) as key where not ticks ? key), '{}')) - p_outcome_ids::text[];
  elsif p_action = 'mcp_add' and not none_applied then
    ticks := before_ticks || coalesce((select jsonb_object_agg(id::text, 'mcp'::text)
      from unnest(p_outcome_ids) as id where not (blocked ? id::text or before_ticks ? id::text)), '{}');
  elsif p_action = 'mcp_remove' then
    ticks := before_ticks - p_outcome_ids::text[];
    blocked := blocked || coalesce((select jsonb_object_agg(id::text, true) from unnest(p_outcome_ids) as id), '{}');
  end if;

  result := jsonb_build_object('version', 1, 'ticks', ticks, 'blocked', blocked, 'none_applied', none_applied);
  if (previous.revision is not null and result is distinct from previous.document)
    or (previous.revision is null and (ticks <> '{}' or blocked <> '{}' or none_applied)) then
    next_revision := next_revision + 1;
    insert into app_private.meal_reviews values (p_meal_id, p_household_id, next_revision, result)
    on conflict (meal_id) do update set document = excluded.document, revision = excluded.revision;
    perform app_private.signal_planning(p_household_id);
  end if;

  return jsonb_build_object('meal_id', p_meal_id, 'meal_title', meal_title, 'revision', next_revision,
    'added', coalesce((select jsonb_agg(jsonb_build_object('id', o -> 'id', 'title', o -> 'title', 'diner_id', o -> 'diner_id') order by o ->> 'title')
      from jsonb_array_elements(plan -> 'outcomes') as o where ticks ? (o ->> 'id') and not before_ticks ? (o ->> 'id')), '[]'),
    'removed', coalesce((select jsonb_agg(jsonb_build_object('id', o -> 'id', 'title', o -> 'title', 'diner_id', o -> 'diner_id') order by o ->> 'title')
      from jsonb_array_elements(plan -> 'outcomes') as o where before_ticks ? (o ->> 'id') and not ticks ? (o ->> 'id')), '[]'),
    'none_applied', none_applied);
end;
$$;

create function app_private.planning_age(p_year integer, p_month integer)
returns text language sql stable set search_path = ''
as $$
  select case
    when p_year is null then null
    when p_month is null and years = 0 then 'under 1 year'
    when p_month is null and years = 1 then 'under 2 years'
    when months < 6 then 'under 6 months'
    when months < 12 then '6-11 months'
    when months < 24 then '12-23 months'
    when coalesce(months / 12, years) < 5 then 'about 2-4 years'
    when coalesce(months / 12, years) < 12 then 'about 5-11 years'
    when coalesce(months / 12, years) < 18 then 'about 12-17 years'
    else 'about 18 years or older'
  end
  from (select extract(year from current_date)::integer - p_year as years,
    12 * (extract(year from current_date)::integer - p_year) + extract(month from current_date)::integer - p_month as months) a
$$;

create function public.get_meal_planning_context(p_household_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  plan jsonb;
  context jsonb;
  today date := current_date;
begin
  perform app_private.require_planning(p_household_id, false);
  plan := app_private.planning_document(p_household_id);
  with reviews as materialized (
    select m.date, r.document -> 'ticks' as ticks
    from public.meal_plans m join app_private.meal_reviews r
      on r.meal_id = m.id and r.household_id = p_household_id
    where m.household_id = p_household_id and m.date between today - 29 and today + 30
      and (r.document -> 'ticks' <> '{}' or (r.document ->> 'none_applied')::boolean)
  ), history as (
    select goal, count(*) filter (where date <= today) as tick_count,
      max(date) filter (where date <= today) as last_tick_date,
      count(*) filter (where date > today) as future_tick_count,
      min(date) filter (where date > today) as next_tick_date
    from reviews cross join lateral jsonb_object_keys(ticks) as goal
    group by goal
  )
  select jsonb_build_object(
    'from', today - 29, 'through', today, 'future_through', today + 30,
    'reviewed_meals', (select count(*) from reviews where date <= today),
    'future_reviewed_meals', (select count(*) from reviews where date > today),
    'diners', coalesce((select jsonb_agg(jsonb_build_object('id', d -> 'id', 'category', d -> 'category',
      'age', app_private.planning_age((d ->> 'birth_year')::integer, (d ->> 'birth_month')::integer)))
      from jsonb_array_elements(plan -> 'diners') as d where not (d ->> 'archived')::boolean), '[]'),
    'outcomes', coalesce((select jsonb_agg(jsonb_build_object(
      'id', o -> 'id', 'title', o -> 'title', 'detail', o -> 'detail', 'diner_id', o -> 'diner_id',
      'tick_count', coalesce(h.tick_count, 0), 'last_tick_date', h.last_tick_date,
      'future_tick_count', coalesce(h.future_tick_count, 0), 'next_tick_date', h.next_tick_date
    ) order by h.last_tick_date nulls first, o ->> 'title')
      from jsonb_array_elements(plan -> 'outcomes') as o left join history h on h.goal = o ->> 'id'
      where not (o ->> 'archived')::boolean), '[]'),
    'headcounts', (select jsonb_build_object('adults', coalesce(p.adults, h.default_adults),
      'children', coalesce(p.children, h.default_children), 'babies', coalesce(p.babies, h.default_babies))
      from public.households h left join public.household_portions p on p.household_id = h.id
      where h.id = p_household_id)
  ) into context;
  return context;
end;
$$;

revoke execute on function public.can_read_planning(uuid),
  public.get_household_planning(uuid), public.save_household_planning(uuid, integer, jsonb),
  public.get_meal_goal_reviews(uuid, uuid[]), public.change_meal_goal_review(uuid, uuid, text, uuid[], integer, boolean),
  public.get_meal_planning_context(uuid) from public, anon;
grant execute on function public.can_read_planning(uuid),
  public.get_household_planning(uuid), public.save_household_planning(uuid, integer, jsonb),
  public.get_meal_goal_reviews(uuid, uuid[]), public.change_meal_goal_review(uuid, uuid, text, uuid[], integer, boolean),
  public.get_meal_planning_context(uuid) to authenticated;
