-- @MealCalendar #DatabaseSchemas #IntegrationTesting
-- Run only against the disposable pre-upgrade local database.
\set ON_ERROR_STOP on

insert into auth.users (id, email, raw_user_meta_data)
values ('d0000000-0000-4000-8000-000000000001', 'document-upgrade@example.test', '{"display_name":"Upgrade fixture"}');

create schema document_upgrade_fixture;
create table document_upgrade_fixture.expected (entity text primary key, data jsonb not null);

do $$
declare
  person constant uuid := 'd0000000-0000-4000-8000-000000000001';
  home uuid;
  meal uuid;
  ingredient uuid;
  kind text;
  original jsonb;
begin
  select household_id into strict home from public.household_members where user_id = person;
  update public.households set alias = 'Test alias', default_babies = 1, public_share_token = gen_random_uuid()
  where id = home;
  update public.profiles set last_household_id = home where id = person;

  insert into public.meal_plans (household_id, date, title, created_by)
  values (home, '2026-06-02', 'Soup', person) returning id into meal;
  insert into public.ingredients (household_id, name, starred, warning)
  values (home, 'Lentils', true, true) returning id into ingredient;
  insert into public.meal_plan_ingredients values (meal, ingredient);
  insert into public.meal_ideas (household_id, title, description)
  values (home, 'Second course', 'Optional description');
  insert into public.day_contexts (household_id, date, end_date, extra_adults, extra_children, extra_babies)
  values (home, '2026-06-02', '2026-06-04', 2, -1, 1);
  insert into public.day_placeholders (household_id, day_of_week, label)
  values (home, 2, 'Soup Tuesday');
  insert into public.todo_items (household_id, user_id, date, title, note, completed_on, completed_at)
  values (home, person, '2026-06-01', 'Prep', 'Keep private', '2026-06-02', '2026-06-02T18:00Z');
  insert into public.meal_outcomes (meal_plan_id, household_id, status, reason, note, recorded_by, updated_at)
  values (meal, home, 'did_not_happen', 'other', 'Plans changed', person, '2026-06-02T19:00Z');
  insert into public.reactions (household_id, target_type, target_id, user_id, emoji)
  values (home, 'meal_plan', meal, person, '👍');

  insert into document_upgrade_fixture.expected values ('households', (select to_jsonb(h) from public.households h where id = home));
  foreach kind in array array['meal_plans','ingredients','meal_ideas','day_contexts','day_placeholders',
    'todo_items','meal_outcomes','reactions','household_members']
  loop
    execute format('select to_jsonb(row) from public.%I row where household_id = $1', kind)
      into strict original using home;
    insert into document_upgrade_fixture.expected values (kind, original);
  end loop;
  insert into document_upgrade_fixture.expected values ('meal_plan_ingredients', (
    select to_jsonb(row) from public.meal_plan_ingredients row where meal_plan_id = meal
  ));
end;
$$;
