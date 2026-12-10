create function public.save_meal_plan(
  p_household_id uuid,
  p_date date,
  p_title text,
  p_description text,
  p_ingredient_ids uuid[],
  p_meal_id uuid default null
)
returns public.meal_plans
language plpgsql
security invoker
set search_path = ''
as $$
declare
  meal public.meal_plans;
begin
  if p_meal_id is null then
    insert into public.meal_plans (household_id, date, title, description)
    values (p_household_id, p_date, p_title, p_description)
    returning * into meal;
  else
    -- Updating the row locks it until the ingredient replacement commits.
    update public.meal_plans
    set title = p_title, description = p_description
    where id = p_meal_id and household_id = p_household_id
    returning * into meal;
    if not found then
      raise no_data_found using message = 'Meal not found';
    end if;
  end if;

  if exists (
    select 1
    from unnest(p_ingredient_ids) as requested(ingredient_id)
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
  select meal.id, ingredient_id
  from unnest(p_ingredient_ids) as requested(ingredient_id)
  on conflict do nothing;

  return meal;
end;
$$;

create function public.reschedule_meal_plan(
  p_household_id uuid,
  p_meal_id uuid,
  p_date date,
  p_copy boolean
)
returns public.meal_plans
language plpgsql
security invoker
set search_path = ''
as $$
declare
  meal public.meal_plans;
  original public.meal_plans;
begin
  if not p_copy then
    update public.meal_plans
    set date = p_date
    where id = p_meal_id and household_id = p_household_id
    returning * into meal;
    if not found then
      raise no_data_found using message = 'Meal not found';
    end if;
    return meal;
  end if;

  select * into original
  from public.meal_plans
  where id = p_meal_id and household_id = p_household_id
  for share;
  if not found then
    raise no_data_found using message = 'Meal not found';
  end if;

  select * into meal
  from public.save_meal_plan(
    p_household_id, p_date, original.title, original.description,
    array(select ingredient_id from public.meal_plan_ingredients where meal_plan_id = original.id)
  );
  return meal;
end;
$$;

revoke execute on function public.save_meal_plan(uuid, date, text, text, uuid[], uuid) from public, anon;
revoke execute on function public.reschedule_meal_plan(uuid, uuid, date, boolean) from public, anon;
grant execute on function public.save_meal_plan(uuid, date, text, text, uuid[], uuid) to authenticated;
grant execute on function public.reschedule_meal_plan(uuid, uuid, date, boolean) to authenticated;
