-- @MealCalendar #DatabaseSchemas #IntegrationTesting
\set ON_ERROR_STOP on

do $$
declare
  spec record;
  current_row jsonb;
  document_keys text[];
  expected_document jsonb;
  home uuid := (select (data ->> 'id')::uuid from document_upgrade_fixture.expected where entity = 'households');
begin
  for spec in select * from document_upgrade_fixture.expected loop
    execute format('select to_jsonb(row) from public.%I row where to_jsonb(row) @> $1', spec.entity)
      into strict current_row using spec.data;
    if current_row - 'document' is distinct from spec.data then
      raise exception 'Upgrade changed legacy % values', spec.entity;
    end if;
    document_keys := case spec.entity
      when 'households' then array['name','alias','default_adults','default_children','default_babies']
      when 'meal_plans' then array['title','description']
      when 'meal_ideas' then array['title','description']
      when 'ingredients' then array['name','starred','warning']
      when 'day_contexts' then array['event_name','extra_adults','extra_children','extra_babies']
      when 'day_placeholders' then array['label']
      when 'todo_items' then array['title','note']
      when 'meal_outcomes' then array['reason','note']
    end;
    select '{"version": 1}'::jsonb || jsonb_object_agg(key, spec.data -> key)
      into expected_document from unnest(document_keys) as key;
    if current_row -> 'document' is distinct from expected_document then
      raise exception 'Upgrade produced a nonmatching % document', spec.entity;
    end if;
  end loop;
  if exists (select from app_private.household_planning where household_id = home) then
    raise exception 'The upgrade invented household planning data';
  end if;
end;
$$;

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'd0000000-0000-4000-8000-000000000001', true);
do $$
declare
  meal public.meal_plans;
  copied public.meal_plans;
begin
  select * into strict meal from public.meal_plans where title = 'Soup';
  update public.meal_plans set document = '{"optional_key":"keep me"}' where id = meal.id;
  update public.meal_plans set title = 'Legacy edit' where id = meal.id;
  update public.meal_plans set document = '{"description":"Document edit"}' where id = meal.id returning * into meal;
  if meal.document ->> 'optional_key' is distinct from 'keep me'
    or meal.document ->> 'title' is distinct from 'Legacy edit'
    or meal.description is distinct from 'Document edit' then
    raise exception 'Legacy and document edits did not stay in sync';
  end if;
  select * into copied from public.reschedule_meal_plan(meal.household_id, meal.id, '2026-06-03', true);
  if copied.document is distinct from meal.document or not exists (
    select from public.meal_plan_ingredients where meal_plan_id = copied.id
  ) then
    raise exception 'Copy did not preserve the document and ingredient links';
  end if;
end;
$$;
rollback;
