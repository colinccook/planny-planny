import type { AppRow } from '../types/database'

export type Household = AppRow<'households'> & {
  household_portions?: Pick<AppRow<'household_portions'>, 'adults' | 'children' | 'babies'> | null
}

export function effectivePortions(household: Household) {
  const roster = household.household_portions
  return {
    adults: roster?.adults ?? household.default_adults,
    children: roster?.children ?? household.default_children,
    babies: roster?.babies ?? household.default_babies,
  }
}
