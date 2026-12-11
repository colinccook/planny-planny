import type { Database as Generated, Json } from './database.generated.ts'

export type { Json }

type Public = Generated['public']
type Role = 'owner' | 'member' | 'honoured_guest' | 'voting_guest'
type MealStatus = 'as_planned' | 'did_not_happen'
type MissReason = 'no_shopping' | 'ate_out' | 'unexpected_event' | 'didnt_fancy_it' | 'other'

// SQL checks and before-insert document projections are not represented in
// the generator's column types.
interface Constraints {
  household_members: { role: Role }
  household_invites: { role: Exclude<Role, 'owner'> }
  meal_outcomes: { status: MealStatus; reason: MissReason | null }
}

interface DocumentRequired {
  households: 'name'
  ingredients: 'name'
  day_placeholders: 'label'
  meal_ideas: 'title'
  meal_plans: 'title'
  todo_items: 'title'
}

type TableName = keyof Public['Tables']
type Source<T extends TableName> = Public['Tables'][T]
type Checked<T, K extends TableName> = K extends keyof Constraints
  ? { [P in keyof T]: P extends keyof Constraints[K] ? Constraints[K][P] : T[P] }
  : T
type ProjectedInsert<I, K extends keyof I> =
  I | (Omit<I, K> & Partial<Pick<I, K>> & { document: NonNullable<Json> })
type Insert<T extends TableName, I = Checked<Source<T>['Insert'], T>> =
  T extends keyof DocumentRequired ? ProjectedInsert<I, Extract<keyof I, DocumentRequired[T]>> : I

type Functions = Public['Functions']
type SaveMeal = Functions['save_meal_plan']

export interface Database {
  public: Omit<Public, 'Tables' | 'Functions'> & {
    Tables: {
      [T in TableName]: Omit<Source<T>, 'Row' | 'Insert' | 'Update'> & {
        Row: Checked<Source<T>['Row'], T>
        Insert: Insert<T>
        Update: Checked<Source<T>['Update'], T>
      }
    }
    Functions: Omit<Functions, 'save_meal_plan'> & {
      save_meal_plan: Omit<SaveMeal, 'Args'> & {
        Args: Omit<SaveMeal['Args'], 'p_description'> & { p_description: string | null }
      }
    }
  }
}

export type AppRow<T extends TableName> = Omit<Database['public']['Tables'][T]['Row'], 'document'>
export type LegacyInsert<T extends TableName> = Omit<Checked<Source<T>['Insert'], T>, 'document'>
