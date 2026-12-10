import { Link } from 'react-router-dom'

export default function EditRecordUnavailable({
  record,
  date,
  retry,
}: {
  record: 'meal' | 'todo'
  date: string
  retry?: () => void
}) {
  return (
    <div className="space-y-3 p-8 text-center">
      <p role="alert" className="text-gray-700">
        {retry
          ? `Could not load this ${record}.`
          : `This ${record} is no longer available in this household.`}
      </p>
      {retry && (
        <button type="button" onClick={retry} className="block min-h-11 w-full py-2 font-semibold text-emerald-700">
          Try again
        </button>
      )}
      <Link to={`/calendar/${date}`} className="inline-flex min-h-11 items-center py-2 font-semibold text-emerald-700">
        Back to day
      </Link>
    </div>
  )
}
