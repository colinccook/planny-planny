import type { AppRow } from '../types/database.ts'

// Only select the fields a caller needs, even when a document adds more keys.
export const documentSelect = {
  households: 'id, name:document->>name, alias:document->>alias, default_adults:document->default_adults, default_children:document->default_children, default_babies:document->default_babies, public_share_token, created_by, created_at',
  meal_plans: 'id, household_id, date, title:document->>title, description:document->>description, created_by, created_at, updated_at',
  meal_ideas: 'id, household_id, date, title:document->>title, description:document->>description, created_by, created_at',
  ingredients: 'id, household_id, name:document->>name, starred:document->starred, warning:document->warning, created_at',
  day_contexts: 'id, household_id, date, end_date, event_name:document->>event_name, extra_adults:document->extra_adults, extra_children:document->extra_children, extra_babies:document->extra_babies, created_at',
  day_placeholders: 'id, household_id, day_of_week, label:document->>label',
  todo_items: 'id, household_id, user_id, date, title:document->>title, note:document->>note, completed_on, completed_at, created_by, created_at',
  meal_outcomes: 'id, meal_plan_id, household_id, status, reason:document->>reason, note:document->>note, recorded_by, created_at, updated_at',
} as const

interface DocumentKeys {
  households: 'name' | 'alias' | 'default_adults' | 'default_children' | 'default_babies'
  meal_plans: 'title' | 'description'
  meal_ideas: 'title' | 'description'
  ingredients: 'name' | 'starred' | 'warning'
  day_contexts: 'event_name' | 'extra_adults' | 'extra_children' | 'extra_babies'
  day_placeholders: 'label'
  todo_items: 'title' | 'note'
  meal_outcomes: 'reason' | 'note'
}

export type ContentPatch<T extends keyof DocumentKeys> =
  Partial<Pick<AppRow<T>, Extract<DocumentKeys[T], keyof AppRow<T>>>>
