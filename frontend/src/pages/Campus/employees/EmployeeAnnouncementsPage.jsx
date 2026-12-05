import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, Megaphone, RefreshCw, Send, X } from 'lucide-react'
import { toast } from 'sonner'
import CampusShell from '../../../components/campus/CampusShell.jsx'
import { hasCampusPermission } from '../../../services/authService'
import { getAnnouncementEmployees, getEmployeeAnnouncements, publishEmployeeAnnouncement } from '../../../services/employeeAnnouncementsService'

const inputClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-[var(--campus-primary)]'
const emptyForm = () => ({ id: crypto.randomUUID(), title: '', message: '', audience: 'all', employeeId: '' })
const dateText = (value) => new Date(value.endsWith('Z') ? value : `${value}Z`).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' })

export default function EmployeeAnnouncementsPage() {
  const allowed = hasCampusPermission('manage_employee_announcements')
  const [items, setItems] = useState([])
  const [employees, setEmployees] = useState([])
  const [form, setForm] = useState(emptyForm)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [pushEnabled, setPushEnabled] = useState(false)
  const [review, setReview] = useState(false)
  const [query, setQuery] = useState('')
  const selectedEmployee = employees.find((employee) => String(employee.id) === String(form.employeeId))
  const audienceText = form.audience === 'all' ? `All ${employees.length} active employees in this campus` : selectedEmployee?.name
  const visible = useMemo(() => items.filter((row) => `${row.title} ${row.message} ${row.senderName}`.toLowerCase().includes(query.toLowerCase())), [items, query])

  const load = useCallback(async () => {
    if (!allowed) { setLoading(false); return }
    setLoading(true)
    setLoadError('')
    try {
      const [history, audience] = await Promise.all([getEmployeeAnnouncements(), getAnnouncementEmployees()])
      setItems(history.items || [])
      setPushEnabled(history.pushEnabled)
      setEmployees(audience || [])
    } catch (error) {
      setLoadError(error?.response?.data?.message || 'Could not load employee announcements. Please retry.')
    } finally { setLoading(false) }
  }, [allowed])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!busy) return undefined
    const guard = (event) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [busy])

  const prepare = (event) => {
    event.preventDefault()
    if (!form.title.trim() || !form.message.trim()) { toast.error('Enter a title and message.'); return }
    if (!employees.length || (form.audience === 'employee' && !selectedEmployee)) { toast.error('Choose an active employee.'); return }
    setReview(true)
  }
  const publish = async () => {
    if (busy) return
    setBusy(true)
    try {
      await publishEmployeeAnnouncement({ ...form, title: form.title.trim(), message: form.message.trim(), employeeId: form.audience === 'all' ? null : Number(form.employeeId) })
      toast.success('Employee announcement published.')
      setForm(emptyForm())
      setReview(false)
      await load()
    } catch (error) {
      // Keep the request ID on retry: a lost response must not cause a duplicate.
      toast.error(error?.response?.data?.message || 'Publication could not be confirmed. Retry this announcement.')
    } finally { setBusy(false) }
  }

  return (
    <CampusShell headerContext="Employee announcements">
      <main className="min-h-screen bg-slate-100 p-4 pt-[4.25rem] md:p-6 md:pt-[4.5rem]">
        <div className="mx-auto max-w-6xl space-y-5">
          <section className="rounded-2xl bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3"><Megaphone className="text-[var(--campus-primary)]" /><div><h1 className="text-2xl font-bold text-slate-800">Employee announcements</h1><p className="text-sm text-slate-500">Send an update to all employees or one employee in this campus.</p></div></div>
              <button type="button" onClick={() => void load()} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm disabled:opacity-50"><RefreshCw size={16} />Refresh</button>
            </div>
          </section>
          {!allowed ? <div className="rounded-xl bg-white p-5 text-slate-600">You need Manage Employee Announcements permission to use this page.</div> : <>
            {loadError && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">{loadError}</div>}
            {!loading && !loadError && !pushEnabled && <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Phone delivery is not enabled yet. Published announcements will be stored in employees’ notification history.</div>}
            <section className="rounded-2xl bg-white p-5 shadow-sm">
              <h2 className="mb-4 text-lg font-semibold text-slate-800">New announcement</h2>
              <form onSubmit={prepare} className="space-y-4">
                <fieldset disabled={loading || busy || review || Boolean(loadError)} className="space-y-4 disabled:opacity-60">
                  <div className="grid gap-4 md:grid-cols-2">
                    <label className="space-y-1 text-sm font-medium">Audience<select className={inputClass} value={form.audience} onChange={(event) => setForm({ ...form, audience: event.target.value, employeeId: '' })}><option value="all">All active employees</option><option value="employee">Single employee</option></select></label>
                    {form.audience === 'employee' && <label className="space-y-1 text-sm font-medium">Employee<select required className={inputClass} value={form.employeeId} onChange={(event) => setForm({ ...form, employeeId: event.target.value })}><option value="">Select employee</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} (#{employee.id})</option>)}</select></label>}
                  </div>
                  <label className="block space-y-1 text-sm font-medium">Title<input required maxLength={160} className={inputClass} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
                  <label className="block space-y-1 text-sm font-medium">Message<textarea required rows={5} maxLength={1000} className={inputClass} value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })} /><span className="text-xs font-normal text-slate-500">{form.message.length}/1000 · Announcement text can appear on phone lock screens.</span></label>
                  <button type="submit" disabled={!employees.length} className="inline-flex items-center gap-2 rounded-lg bg-[var(--campus-primary)] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"><Send size={16} />Review announcement</button>
                </fieldset>
              </form>
            </section>
            <section className="rounded-2xl bg-white p-5 shadow-sm">
              <div className="mb-4 flex flex-wrap justify-between gap-3"><h2 className="text-lg font-semibold text-slate-800">Published announcements</h2><input aria-label="Search announcements" className={`${inputClass} max-w-xs`} placeholder="Search announcements" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
              {loading ? <div className="flex items-center gap-2 py-8 text-slate-500"><Loader2 className="animate-spin" size={18} />Loading…</div> : !visible.length ? <p className="py-8 text-center text-sm text-slate-500">No announcements found.</p> : <div className="divide-y divide-slate-100">{visible.map((row) => <article key={row.id} className="space-y-2 py-4"><div className="flex flex-wrap items-start justify-between gap-2"><h3 className="font-semibold text-slate-800">{row.title}</h3><span className="rounded-full bg-indigo-50 px-3 py-1 text-xs text-indigo-800">{row.employeeId ? `Employee #${row.employeeId}` : 'All active employees'}</span></div><p className="whitespace-pre-wrap break-words text-sm text-slate-700">{row.message}</p><p className="text-xs text-slate-500">{dateText(row.createdAtUtc)} PKT · {row.senderName} · {row.recipientCount} recipients · {row.queuedDeviceCount} phone deliveries queued</p></article>)}</div>}
            </section>
          </>}
        </div>
      </main>
      {review && <div className="fixed inset-0 z-[100] grid place-items-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="announcement-review-title"><div className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-2xl bg-white p-6 shadow-xl"><div className="flex justify-between gap-3"><h2 id="announcement-review-title" className="text-xl font-bold">Publish announcement?</h2><button aria-label="Close review" disabled={busy} onClick={() => setReview(false)}><X /></button></div><p className="mt-3 text-sm text-indigo-800">{audienceText}</p><h3 className="mt-4 break-words font-semibold">{form.title}</h3><p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{form.message}</p><p className="mt-4 text-xs text-slate-500">This announcement is published immediately and cannot be edited after sending.</p><div className="mt-5 flex justify-end gap-3"><button disabled={busy} className="rounded-lg border px-4 py-2" onClick={() => setReview(false)}>Back</button><button disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-[var(--campus-primary)] px-4 py-2 text-white disabled:opacity-50" onClick={() => void publish()}>{busy && <Loader2 className="animate-spin" size={16} />}{busy ? 'Publishing…' : 'Publish announcement'}</button></div></div></div>}
    </CampusShell>
  )
}
