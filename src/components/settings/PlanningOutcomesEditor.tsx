import { useState, type FormEvent } from 'react'
import type { HouseholdPlanningData, PlanningDocument, PlanningOutcome } from '../../lib/householdPlanning'

interface Props {
  planning: HouseholdPlanningData
  dinerId: string | null
  pending: boolean
  onSave: (document: PlanningDocument, revision: number) => Promise<void>
}

export default function PlanningOutcomesEditor({ planning, dinerId, pending, onSave }: Props) {
  const [editing, setEditing] = useState<{ id: string; revision: number } | null>(null)
  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [error, setError] = useState('')
  const outcomes = planning.document.outcomes.filter((outcome) => outcome.diner_id === dinerId)

  function edit(outcome?: PlanningOutcome) {
    setEditing({ id: outcome?.id ?? crypto.randomUUID(), revision: planning.revision })
    setTitle(outcome?.title ?? '')
    setDetail(outcome?.detail ?? '')
    setError('')
  }

  async function save(outcome: PlanningOutcome, revision: number) {
    setError('')
    const all = planning.document.outcomes
    try {
      await onSave({
        ...planning.document,
        outcomes: all.some(({ id }) => id === outcome.id)
          ? all.map((current) => current.id === outcome.id ? outcome : current)
          : [...all, outcome],
      }, revision)
      setEditing(null)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save this outcome.')
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!editing) return
    if (!title.trim()) {
      setError('Enter an outcome name.')
      return
    }
    const existing = outcomes.find(({ id }) => id === editing.id)
    void save({
      ...existing, id: editing.id, title: title.trim(), detail: detail.trim() || null,
      diner_id: dinerId, archived: false,
    }, editing.revision)
  }

  return (
    <section className="space-y-2" aria-label={dinerId ? 'Personal outcomes' : 'Household outcomes'}>
      <h3 className="font-semibold text-gray-900">{dinerId ? 'Personal outcomes' : 'Household outcomes'}</h3>
      {outcomes.length === 0 && <p className="text-sm text-gray-600">No outcomes yet.</p>}
      {outcomes.length > 0 && (
        <ul className="divide-y divide-gray-100">
          {outcomes.map((outcome) => (
            <li key={outcome.id} className="flex items-center justify-between gap-2 py-1">
              <span className="min-w-0 break-words text-sm text-gray-800">
                {outcome.title} {outcome.archived && <span className="text-gray-500">(archived)</span>}
              </span>
              <div className="flex shrink-0 text-sm">
                {!outcome.archived && (
                  <button type="button" className="min-h-11 px-2 text-emerald-800" disabled={pending}
                    onClick={() => edit(outcome)} aria-label={`Edit ${outcome.title}`}>Edit</button>
                )}
                <button type="button" className="min-h-11 px-2 text-gray-600" disabled={pending || editing !== null}
                  onClick={() => void save({ ...outcome, archived: !outcome.archived }, planning.revision)}
                  aria-label={`${outcome.archived ? 'Restore' : 'Archive'} ${outcome.title}`}>
                  {outcome.archived ? 'Restore' : 'Archive'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!editing && (
        <button type="button" className="min-h-11 rounded-md border border-emerald-200 px-3 text-sm font-medium text-emerald-800"
          onClick={() => edit()} disabled={pending}>Add outcome</button>
      )}
      {editing && (
        <form className="space-y-3 rounded-lg bg-emerald-50 p-3" onSubmit={submit}>
          <label className="block text-sm font-medium text-gray-800">
            Outcome name
            <input required maxLength={100} value={title} onChange={(event) => setTitle(event.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white p-2 text-base" />
          </label>
          <label className="block text-sm font-medium text-gray-800">
            Planning details (optional)
            <textarea maxLength={350} value={detail} onChange={(event) => setDetail(event.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white p-2 text-base" />
          </label>
          <p className="text-xs text-gray-600">Connected planners can use this wording for suggestions and meal reviews.</p>
          <div className="flex gap-2">
            <button type="submit" disabled={pending}
              className="min-h-11 rounded-md bg-emerald-700 px-3 text-sm font-medium text-white disabled:opacity-50">Save outcome</button>
            <button type="button" disabled={pending} className="min-h-11 px-3 text-sm text-gray-700"
              onClick={() => { setEditing(null); setError('') }}>Cancel</button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </section>
  )
}
