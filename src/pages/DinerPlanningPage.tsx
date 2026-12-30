import { useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useHousehold } from '../hooks/useHousehold'
import { useHouseholdPlanning, useSaveHouseholdPlanning } from '../hooks/useHouseholdPlanning'
import { canManagePlanning } from '../lib/permissions'
import { portionCategories, roughAge, type Diner, type HouseholdPlanningData, type PlanningDocument } from '../lib/householdPlanning'
import FullScreenView from '../components/ui/FullScreenView'
import PlanningOutcomesEditor from '../components/settings/PlanningOutcomesEditor'

const monthNames = Array.from({ length: 12 }, (_, index) =>
  new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2020, index, 1))))
const inputClass = 'mt-1 w-full rounded-md border border-gray-300 bg-white p-2 text-base disabled:bg-gray-100'

function DinerForm({ diner, planning, pending, onSave, onDone }: {
  diner?: Diner
  planning: HouseholdPlanningData
  pending: boolean
  onSave: (document: PlanningDocument, revision: number) => Promise<void>
  onDone: () => void
}) {
  const [draft, setDraft] = useState<{
    original?: Diner
    fields: Partial<{ name: string; category: Diner['category']; year: string; month: string; useBirthDetails: boolean }>
  }>()
  const [error, setError] = useState('')
  const name = draft?.fields.name ?? diner?.name ?? ''
  const category = draft?.fields.category ?? diner?.category ?? 'adult'
  const year = draft?.fields.year ?? diner?.birth_year?.toString() ?? ''
  const month = draft?.fields.month ?? diner?.birth_month?.toString() ?? ''
  const useBirthDetails = draft?.fields.useBirthDetails ?? false
  const age = diner && roughAge(useBirthDetails ? { ...diner, age_band: null } : diner)

  function edit(fields: NonNullable<typeof draft>['fields']) {
    setDraft((current) => ({ original: current ? current.original : diner, fields: { ...current?.fields, ...fields } }))
  }

  async function persist(next: Diner) {
    setError('')
    if (draft && JSON.stringify(draft.original) !== JSON.stringify(diner)) {
      setError('This person changed. Reopen their details before saving.')
      return
    }
    const { document, revision } = planning
    try {
      await onSave({
        ...document,
        diners: diner ? document.diners.map((current) => current.id === next.id ? next : current) : [...document.diners, next],
        outcomes: next.archived
          ? document.outcomes.map((outcome) => outcome.diner_id === next.id ? { ...outcome, archived: true } : outcome)
          : document.outcomes,
      }, revision)
      onDone()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save this person.')
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) {
      setError('Enter a name.')
      return
    }
    void persist({
      ...diner, id: diner?.id ?? crypto.randomUUID(), name: name.trim(), category,
      birth_year: year ? Number(year) : null, birth_month: year && month ? Number(month) : null,
      ...(useBirthDetails && { age_band: null }),
      archived: diner?.archived ?? false,
    })
  }

  return (
    <form className="space-y-3 rounded-lg bg-white p-4 shadow" onSubmit={submit}>
      <h2 className="text-lg font-semibold text-gray-900">{diner ? 'Person details' : 'Add person'}</h2>
      {age && <p className="text-sm text-gray-600">{age}</p>}
      <label className="block text-sm font-medium text-gray-800">
        Name
        <input required maxLength={80} className={inputClass} value={name} onChange={(event) => edit({ name: event.target.value })} />
      </label>
      <label className="block text-sm font-medium text-gray-800">
        Portion category
        <select className={inputClass} value={category} onChange={(event) => {
          const value = portionCategories.find((option) => option === event.target.value)
          if (value) edit({ category: value })
        }}>
          <option value="adult">Adult</option>
          <option value="child">Child</option>
          <option value="baby">Baby</option>
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm font-medium text-gray-800">
          Birth year (optional)
          <input type="number" inputMode="numeric" min={1900} max={new Date().getFullYear()} value={year}
            className={inputClass} onChange={(event) => {
              const nextYear = event.target.value
              edit(nextYear ? { year: nextYear } : { year: '', month: '' })
            }} />
        </label>
        <label className="block text-sm font-medium text-gray-800">
          Month (optional)
          <select className={inputClass} value={month} disabled={!year} onChange={(event) => edit({ month: event.target.value })}>
            <option value="">Not provided</option>
            {monthNames.map((name, index) => <option value={index + 1} key={name}>{name}</option>)}
          </select>
        </label>
      </div>
      {diner?.age_band && (
        <label className="flex min-h-11 items-center gap-2 text-sm text-gray-800">
          <input type="checkbox" checked={useBirthDetails} onChange={(event) => edit({ useBirthDetails: event.target.checked })} />
          Clear age estimate and use birth details if provided
        </label>
      )}
      <p className="text-xs text-gray-600">Age is approximate. Connected planners see the approximate age, not this name or birth date.</p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending}
          className="min-h-11 rounded-md bg-emerald-700 px-3 text-sm font-medium text-white disabled:opacity-50">Save person</button>
        {diner && <button type="button" disabled={pending} className="min-h-11 px-3 text-sm text-gray-700"
          onClick={() => void persist({ ...diner, archived: !diner.archived })}>
          {diner.archived ? 'Restore person' : 'Archive person'}
        </button>}
      </div>
      {diner?.archived && <p className="text-sm text-gray-600">Archived outcomes stay in meal history. Restore this person before restoring any of their outcomes.</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </form>
  )
}

function DinerPlanning({ householdId, dinerId }: { householdId: string; dinerId: string }) {
  const navigate = useNavigate()
  const back = () => navigate('/settings')
  const planning = useHouseholdPlanning(householdId)
  const save = useSaveHouseholdPlanning(householdId)
  const isNew = dinerId === 'new'
  const diner = planning.data?.document.diners.find(({ id }) => id === dinerId)
  const saveDocument = async (document: PlanningDocument, revision: number) => {
    await save.mutateAsync({ document, revision })
  }

  return (
    <FullScreenView title={diner?.name ?? (isNew ? 'Add person' : 'Person details')} onBack={back}>
      <div className="mx-auto max-w-sm space-y-3 p-4">
        {planning.isError && <p role="alert" className="text-sm text-red-700">{planning.error.message}</p>}
        {planning.isPending && <p role="status">Loading person details...</p>}
        {planning.isSuccess && !isNew && !diner && <p role="status">This person is not in the active household.</p>}
        {planning.isSuccess && (isNew || diner) && (
          <>
            <DinerForm diner={diner} planning={planning.data} pending={save.isPending} onSave={saveDocument} onDone={back} />
            {diner && !diner.archived && (
              <div className="rounded-lg bg-white p-4 shadow">
                <PlanningOutcomesEditor planning={planning.data} dinerId={diner.id} pending={save.isPending} onSave={saveDocument} />
              </div>
            )}
          </>
        )}
      </div>
    </FullScreenView>
  )
}

export default function DinerPlanningPage() {
  const { dinerId } = useParams()
  const { currentHousehold, currentRole, isLoading } = useHousehold()
  const navigate = useNavigate()
  if (isLoading) return <p role="status" className="p-4">Loading household...</p>
  if (!currentHousehold || !dinerId || !canManagePlanning(currentRole)) {
    return (
      <FullScreenView title="People" onBack={() => navigate('/settings')}>
        <p className="p-4">Only household Owners and Members can manage People.</p>
      </FullScreenView>
    )
  }
  return <DinerPlanning key={`${currentHousehold.id}:${dinerId}`} householdId={currentHousehold.id} dinerId={dinerId} />
}
