create function app_private.write_household_planning(p_household_id uuid, p_revision integer, p_document jsonb)
returns integer language plpgsql set search_path = ''
as $$
declare
  previous app_private.household_planning;
  use_roster boolean;
  adult_count integer;
  child_count integer;
  baby_count integer;
begin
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
            "age_band":{"enum":[null,"under 6 months","6-11 months","12-23 months","under 1 year","under 2 years","about 2-4 years","about 5-11 years","about 12-17 years","about 18 years or older"]},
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

revoke all on function app_private.write_household_planning(uuid, integer, jsonb) from public, anon, authenticated;

create or replace function public.save_household_planning(p_household_id uuid, p_revision integer, p_document jsonb)
returns integer language plpgsql security definer set search_path = ''
as $$
begin
  perform app_private.require_planning(p_household_id, true);
  return app_private.write_household_planning(p_household_id, p_revision, p_document);
end;
$$;

create function public.edit_connector_planning(
  p_household_id uuid, p_revision integer, p_action text, p_patch jsonb, p_confirmed boolean
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  plan jsonb;
  target_id uuid;
  entries text;
  position integer;
  item jsonb;
  result jsonb;
  next_revision integer;
begin
  perform app_private.require_planning(p_household_id, false);
  if p_confirmed is distinct from true then
    raise invalid_parameter_value using message = 'Get explicit user confirmation before changing planning details.';
  end if;
  if jsonb_typeof(p_patch) is distinct from 'object' then
    raise invalid_parameter_value using message = 'Provide a planning edit object.';
  end if;
  if p_revision is distinct from coalesce(
    (select revision from app_private.household_planning where household_id = p_household_id), 0
  ) then
    raise serialization_failure using message = 'Planning details changed. Read the latest context and confirm again.';
  end if;
  plan := app_private.planning_document(p_household_id);

  case p_action
    when 'update_diner' then
      if p_patch - array['diner_id','category','age_band'] <> '{}' or not (p_patch ?| array['category','age_band']) then
        raise invalid_parameter_value using message = 'Provide a category or age band for the diner.';
      end if;
      entries := 'diners';
      target_id := (p_patch ->> 'diner_id')::uuid;
    when 'create_goal' then
      if p_patch - array['diner_id','title','detail'] <> '{}' or not (p_patch ?& array['diner_id','title']) then
        raise invalid_parameter_value using message = 'Provide a goal title and a diner ID (null for the household).';
      end if;
      target_id := (p_patch ->> 'diner_id')::uuid;
      if target_id is not null and not exists (
        select from jsonb_array_elements(plan -> 'diners') as d
        where d ->> 'id' = target_id::text and not (d ->> 'archived')::boolean
      ) then
        raise invalid_parameter_value using message = 'No active diner with that ID in this household.';
      end if;
      entries := 'outcomes';
      item := jsonb_build_object('id', gen_random_uuid(), 'diner_id', target_id, 'archived', false,
        'title', p_patch -> 'title', 'detail', p_patch -> 'detail');
      plan := jsonb_set(plan, array[entries], (plan -> entries) || jsonb_build_array(item));
    when 'edit_goal' then
      if p_patch - array['goal_id','title','detail'] <> '{}' or not (p_patch ?| array['title','detail']) then
        raise invalid_parameter_value using message = 'Provide a title or detail change for the goal.';
      end if;
      entries := 'outcomes';
      target_id := (p_patch ->> 'goal_id')::uuid;
    when 'archive_goal' then
      if p_patch - 'goal_id' <> '{}' then
        raise invalid_parameter_value using message = 'Provide only the goal ID to archive.';
      end if;
      entries := 'outcomes';
      target_id := (p_patch ->> 'goal_id')::uuid;
    else
      raise invalid_parameter_value using message = 'Unknown planning edit.';
  end case;

  if p_action <> 'create_goal' then
    select (ordinality - 1)::integer, value into position, item
    from jsonb_array_elements(plan -> entries) with ordinality
    where value ->> 'id' = target_id::text and not (value ->> 'archived')::boolean;
    if not found then
      raise invalid_parameter_value using message = 'No active diner or goal with that ID in this household.';
    end if;
    item := case p_action
      when 'update_diner' then item || (p_patch - 'diner_id')
      when 'edit_goal' then item || (p_patch - 'goal_id')
      else item || '{"archived":true}'::jsonb
    end;
    plan := jsonb_set(plan, array[entries, position::text], item);
  end if;

  next_revision := app_private.write_household_planning(p_household_id, p_revision, plan);
  result := case when entries = 'diners' then jsonb_build_object(
    'id', item -> 'id', 'category', item -> 'category', 'age_band', item -> 'age_band'
  ) else jsonb_build_object(
    'id', item -> 'id', 'diner_id', item -> 'diner_id', 'title', item -> 'title',
    'detail', item -> 'detail', 'archived', item -> 'archived'
  ) end;
  return jsonb_build_object('revision', next_revision, 'record', result);
end;
$$;

revoke execute on function public.edit_connector_planning(uuid, integer, text, jsonb, boolean) from public, anon;
grant execute on function public.edit_connector_planning(uuid, integer, text, jsonb, boolean) to authenticated;

create or replace function public.get_meal_planning_context(p_household_id uuid)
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
    'household_id', p_household_id,
    'revision', coalesce((select revision from app_private.household_planning where household_id = p_household_id), 0),
    'from', today - 29, 'through', today, 'future_through', today + 30,
    'reviewed_meals', (select count(*) from reviews where date <= today),
    'future_reviewed_meals', (select count(*) from reviews where date > today),
    'diners', coalesce((select jsonb_agg(jsonb_build_object(
      'id', d -> 'id', 'category', d -> 'category', 'age_band', d -> 'age_band',
      'age', coalesce(d ->> 'age_band', app_private.planning_age((d ->> 'birth_year')::integer, (d ->> 'birth_month')::integer))
    )) from jsonb_array_elements(plan -> 'diners') as d where not (d ->> 'archived')::boolean), '[]'),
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
