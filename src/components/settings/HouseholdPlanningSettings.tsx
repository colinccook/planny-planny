import { Link } from 'react-router-dom'
import { useHouseholdPlanning, useSaveHouseholdPlanning } from '../../hooks/useHouseholdPlanning'
import { roughAge, type PlanningDocument } from '../../lib/householdPlanning'
import CollapsibleSection from '../ui/CollapsibleSection'
import PlanningOutcomesEditor from './PlanningOutcomesEditor'

export default function HouseholdPlanningSettings({ householdId }: { householdId: string }) {
  const planning = useHouseholdPlanning(householdId)
  const save = useSaveHouseholdPlanning(householdId)
  const data = planning.data

  async function saveDocument(document: PlanningDocument, revision: number) {
    await save.mutateAsync({ document, revision })
  }

  return (
    <CollapsibleSection title="People & outcomes" data-testid="household-planning">
      <div className="space-y-4 p-4">
        {planning.isError && <p role="alert" className="text-sm text-red-700">{planning.error.message}</p>}
        {planning.isPending && <p role="status" className="text-sm text-gray-600">Loading People and Outcomes...</p>}
        {planning.isSuccess && data && (
          <>
            <section aria-label="People" className="space-y-2">
              <h3 className="font-semibold text-gray-900">People</h3>
              <p className="text-sm text-gray-600">Add anyone you plan meals for. This does not give them a login or invite them.</p>
              {data.document.diners.length > 0 && (
                <ul className="divide-y divide-gray-100">
                  {data.document.diners.map((diner) => (
                    <li key={diner.id}>
                      <Link to={`/settings/people/${diner.id}`}
                        className="flex min-h-11 items-center justify-between gap-3 text-sm">
                        <span className="min-w-0 break-words font-medium text-emerald-800">{diner.name}</span>
                        <span className="shrink-0 text-gray-600">
                          {diner.archived ? 'Archived' : roughAge(diner) ?? diner.category}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <Link to="/settings/people/new"
                className="inline-flex min-h-11 items-center rounded-md border border-emerald-200 px-3 text-sm font-medium text-emerald-800">
                Add person
              </Link>
            </section>
            <div className="space-y-1 rounded-lg bg-gray-50 px-3 py-1">
              <label className="flex min-h-11 items-center gap-2 text-sm text-gray-800">
                <input type="checkbox" className="size-4 accent-emerald-700" checked={data.document.roster_counts}
                  disabled={save.isPending} onChange={(event) => save.mutate({
                    revision: data.revision, document: { ...data.document, roster_counts: event.target.checked },
                  })} />
                Use People for default headcounts
              </label>
              <label className="flex min-h-11 items-center gap-2 text-sm text-gray-800">
                <input type="checkbox" className="size-4 accent-emerald-700" checked={data.document.encourage}
                  disabled={save.isPending} onChange={(event) => save.mutate({
                    revision: data.revision, document: { ...data.document, encourage: event.target.checked },
                  })} />
                Encourage recording outcomes
              </label>
              {save.isError && <p role="alert" className="pb-2 text-sm text-red-700">{save.error.message}</p>}
            </div>
            <PlanningOutcomesEditor planning={data} dinerId={null} pending={save.isPending} onSave={saveDocument} />
          </>
        )}
      </div>
    </CollapsibleSection>
  )
}
