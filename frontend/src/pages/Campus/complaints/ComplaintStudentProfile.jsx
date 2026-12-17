import { useEffect, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import StudentProfileModal from '../students/StudentProfileModal.jsx'
import { getStudentAdmissionDetail } from '../../../services/studentService'

// Reuse the existing student profile without leaving the complaint or loading its roster.
export default function ComplaintStudentProfile({ studentId, onClose }) {
  const [state, setState] = useState({ detail: null, error: '' })
  useEffect(() => {
    let cancelled = false
    getStudentAdmissionDetail(studentId).then(detail => {
      if (!cancelled) setState({ detail, error: detail ? '' : 'Student profile could not be loaded.' })
    }).catch(error => {
      if (!cancelled) setState({ detail: null, error: error.response?.data?.message || 'Student profile could not be loaded. Close and retry.' })
    })
    return () => { cancelled = true }
  }, [studentId])
  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  if (state.detail) return <StudentProfileModal detail={state.detail} onClose={onClose} />
  return <div className="fixed inset-0 z-[86] grid place-items-center bg-slate-950/50 p-4 backdrop-blur-sm">
    <div role="dialog" aria-modal="true" aria-label="Student profile" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
      <div className="flex items-center justify-between gap-4"><h2 className="font-semibold">Student profile</h2><button aria-label="Close" onClick={onClose} className="rounded-lg border p-2"><X size={18} /></button></div>
      {state.error ? <p role="alert" className="mt-4 text-sm text-rose-700">{state.error}</p> : <p className="mt-4 flex items-center gap-2 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" />Loading student profile...</p>}
    </div>
  </div>
}
