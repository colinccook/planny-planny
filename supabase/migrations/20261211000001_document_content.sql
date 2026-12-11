create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;

create function app_private.project_content(p_row jsonb, p_keys text[])
returns jsonb language sql immutable set search_path = ''
as $$
  select jsonb_object_agg(key, p_row -> key) from unnest(p_keys) as key
$$;

create function app_private.sync_document_content()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  keys text[] := tg_argv;
  projected jsonb := app_private.project_content(to_jsonb(new), keys);
  previous jsonb;
  patch jsonb;
begin
  if tg_op = 'UPDATE' then
    previous := app_private.project_content(to_jsonb(old), keys);
    if new.document is not distinct from old.document then
      new.document := old.document || projected;
      return new;
    end if;
  end if;

  if tg_op = 'INSERT' and new.document is null then
    new.document := '{"version": 1}'::jsonb || projected;
    return new;
  end if;

  patch := new.document;
  if patch is null or jsonb_typeof(patch) <> 'object'
    or (patch ? 'version' and patch -> 'version' <> '1'::jsonb) then
    raise invalid_parameter_value using message = 'Expected a version 1 content patch';
  end if;
  if tg_op = 'UPDATE' and projected <> previous then
    raise invalid_parameter_value using message = 'Update document content or legacy fields, not both';
  end if;

  new := jsonb_populate_record(new, app_private.project_content(projected || patch, keys));
  projected := app_private.project_content(to_jsonb(new), keys);
  if not (projected @> (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
    from jsonb_each(patch) where key = any(keys))) then
    raise invalid_parameter_value using message = 'Invalid document field type';
  end if;

  new.document := coalesce(case when tg_op = 'UPDATE' then old.document end, '{"version": 1}'::jsonb)
    || patch || projected;
  return new;
end;
$$;

-- This transaction locks the affected tables while it copies and verifies
-- their content. Fail rather than wait indefinitely behind a live query.
set local lock_timeout = '5s';
alter table public.meal_outcomes disable trigger meal_outcomes_set_updated_at;

do $$
declare
  spec record;
  mismatch boolean;
begin
  for spec in
    select * from (values
      ('households', array['name','alias','default_adults','default_children','default_babies']),
      ('meal_plans', array['title','description']),
      ('meal_ideas', array['title','description']),
      ('ingredients', array['name','starred','warning']),
      ('day_contexts', array['event_name','extra_adults','extra_children','extra_babies']),
      ('day_placeholders', array['label']),
      ('todo_items', array['title','note']),
      ('meal_outcomes', array['reason','note'])
    ) as entity(table_name, keys)
  loop
    execute format('alter table public.%I add column document jsonb', spec.table_name);
    execute format(
      'update public.%I as row set document = jsonb_build_object(''version'', 1) || app_private.project_content(to_jsonb(row), $1)',
      spec.table_name
    ) using spec.keys;
    execute format(
      'select exists (select from public.%I as row where document is distinct from
       (jsonb_build_object(''version'', 1) || app_private.project_content(to_jsonb(row), $1)))',
      spec.table_name
    ) into mismatch using spec.keys;
    if mismatch then
      raise exception 'Document backfill mismatch: %', spec.table_name;
    end if;
    execute format('alter table public.%I alter column document set not null', spec.table_name);
    execute format('alter table public.%I alter column document set default ''{}''::jsonb', spec.table_name);
    execute format(
      'create trigger sync_document_content before insert or update on public.%I
       for each row execute function app_private.sync_document_content(%s)',
      spec.table_name,
      (select string_agg(quote_literal(key), ', ') from unnest(spec.keys) as key)
    );
  end loop;
end;
$$;

alter table public.meal_outcomes enable trigger meal_outcomes_set_updated_at;

-- Keep the existing RPC signature and ingredient transaction. The document
-- trigger also keeps older direct writers and the legacy API compatible.
create or replace function public.save_meal_plan(
  p_household_id uuid, p_date date, p_title text, p_description text,
  p_ingredient_ids uuid[], p_meal_id uuid default null
)
returns public.meal_plans language plpgsql security invoker set search_path = ''
as $$
declare
  meal public.meal_plans;
  patch jsonb := jsonb_build_object('title', p_title, 'description', p_description);
begin
  if p_meal_id is null then
    insert into public.meal_plans (household_id, date, document)
    values (p_household_id, p_date, patch)
    returning * into meal;
  else
    update public.meal_plans set document = patch
    where id = p_meal_id and household_id = p_household_id
    returning * into meal;
    if not found then
      raise no_data_found using message = 'Meal not found';
    end if;
  end if;

  if exists (
    select 1 from unnest(p_ingredient_ids) as requested(ingredient_id)
    where not exists (
      select 1 from public.ingredients
      where id = requested.ingredient_id and household_id = p_household_id
    )
  ) then
    raise invalid_parameter_value using message = 'Ingredient not found in this household';
  end if;

  delete from public.meal_plan_ingredients
  where meal_plan_id = meal.id
    and not (ingredient_id = any(coalesce(p_ingredient_ids, '{}'::uuid[])));
  insert into public.meal_plan_ingredients (meal_plan_id, ingredient_id)
  select meal.id, ingredient_id from unnest(p_ingredient_ids) as requested(ingredient_id)
  on conflict do nothing;
  return meal;
end;
$$;

create or replace function public.reschedule_meal_plan(
  p_household_id uuid, p_meal_id uuid, p_date date, p_copy boolean
)
returns public.meal_plans language plpgsql security invoker set search_path = ''
as $$
declare
  meal public.meal_plans;
  original public.meal_plans;
begin
  if not p_copy then
    update public.meal_plans set date = p_date
    where id = p_meal_id and household_id = p_household_id returning * into meal;
    if not found then
      raise no_data_found using message = 'Meal not found';
    end if;
    return meal;
  end if;

  select * into original from public.meal_plans
  where id = p_meal_id and household_id = p_household_id for share;
  if not found then
    raise no_data_found using message = 'Meal not found';
  end if;
  select * into meal from public.save_meal_plan(
    p_household_id, p_date, original.document ->> 'title', original.document ->> 'description',
    array(select ingredient_id from public.meal_plan_ingredients where meal_plan_id = original.id)
  );
  if meal.document <> original.document then
    update public.meal_plans set document = original.document
    where id = meal.id returning * into meal;
  end if;
  return meal;
end;
$$;
