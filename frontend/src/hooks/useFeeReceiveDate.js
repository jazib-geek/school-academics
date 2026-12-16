import { useEffect, useRef, useState } from 'react'
import { getFeeReceiveDateContext } from '../services/studentService'
import { createFeeReceiveDateSession, emptyFeeReceiveDate } from '../utils/feeReceiveDate.js'

export default function useFeeReceiveDate(open) {
  const [state, setState] = useState(emptyFeeReceiveDate)
  const sessionRef = useRef(null)
  useEffect(() => {
    if (!open) return
    setState(emptyFeeReceiveDate())
    const session = createFeeReceiveDateSession({ loadContext: getFeeReceiveDateContext, onChange: setState })
    sessionRef.current = session
    void session.refresh()
    const refresh = () => { if (document.visibilityState === 'visible') void session.refresh() }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      session.dispose()
      sessionRef.current = null
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [open])
  return {
    ...state,
    selectDate: (value) => sessionRef.current?.select(value),
    refreshDate: () => sessionRef.current?.refresh() ?? Promise.resolve(null),
  }
}
