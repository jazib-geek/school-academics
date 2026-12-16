const isCalendarDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export const validateFeeReceiveDate = ({ ready, date, today, canBackdate }) => {
  if (!ready) return 'Pakistan date could not be verified. Retry before receiving fee.'
  if (!isCalendarDate(date)) return 'Choose a valid receipt date.'
  if (date > today) return 'The receipt date cannot be after Pakistan today.'
  if (!canBackdate && date !== today) return 'The receipt date must be Pakistan today.'
  return ''
}

export const emptyFeeReceiveDate = () => ({
  date: '', today: '', canBackdate: false, explicit: false,
  ready: false, checking: false, error: '',
})

// No browser wall clock is used. The API supplies the calendar day, permission,
// and delay to Pakistan midnight. Only a deliberate backdate survives rollover.
export const createFeeReceiveDateSession = ({
  loadContext, onChange, schedule = setTimeout, cancel = clearTimeout,
}) => {
  let state = emptyFeeReceiveDate()
  let disposed = false
  let timer
  let pending
  const publish = (next) => {
    if (!disposed) { state = next; onChange(state) }
  }
  const refresh = () => {
    if (disposed) return Promise.resolve(null)
    if (pending) return pending
    cancel(timer)
    publish({ ...state, checking: true })
    pending = (async () => {
      let delay = 30_000
      try {
        const context = await loadContext()
        if (disposed) return null
        if (!isCalendarDate(context?.today) || typeof context.canReceivePreviousDate !== 'boolean' ||
            !Number.isFinite(context.millisecondsUntilMidnight) || context.millisecondsUntilMidnight <= 0 ||
            context.millisecondsUntilMidnight > 86_400_000) {
          throw new Error('Pakistan date could not be verified. Retry before receiving fee.')
        }
        const canBackdate = context.canReceivePreviousDate
        const keepChosenDate = canBackdate && state.explicit
        publish({
          ...state, today: context.today, canBackdate,
          date: keepChosenDate ? state.date : context.today,
          explicit: keepChosenDate, ready: true, checking: false, error: '',
        })
        delay = Math.min(60_000, context.millisecondsUntilMidnight + 50)
        return state
      } catch (error) {
        if (!disposed) publish({ ...state, ready: false, checking: false,
          error: error?.response?.data?.message || 'Pakistan date could not be verified. Retry before receiving fee.' })
        return null
      } finally {
        pending = null
        if (!disposed) timer = schedule(() => { void refresh() }, delay)
      }
    })()
    return pending
  }
  return {
    refresh,
    select(date) {
      if (!disposed && state.ready && state.canBackdate) {
        publish({ ...state, date, explicit: date !== state.today })
      }
    },
    dispose() { disposed = true; cancel(timer) },
  }
}
