import { useEffect, useMemo, useRef, useState } from 'react'
import { Clock3, History, Loader2, PhoneCall, Plus, Printer, Quote, RefreshCw, X } from 'lucide-react'
import { toast } from 'sonner'
import { sortClassesByCustomOrder } from '../../../services/classSort.js'
import CampusShell from '../../../components/campus/CampusShell.jsx'
import CampusReportPrintHeader from '../../../components/campus/CampusReportPrintHeader.jsx'
import { CAMPUS_REPORT_PRINT_STYLES } from '../../../utils/campusReportPrint.js'
import { REMINDERS_CHANGED_EVENT } from '../../../hooks/useReminderAlarms.jsx'
import { getFeeFollowupHistory, getFeeFollowupStudents, saveFeeFollowup } from '../../../services/feeFollowupService.js'
import { FOLLOWUP_OUTCOMES, groupFeeFollowups, matchesFollowupFilter, pakistanToday, studentBalance } from './feeFollowupUtils.js'
import './feeFollowupPrint.css'

const money = (n) => Number(n || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 })
const dateLabel = (value) => value ? new Date(`${value}T12:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
const inputClass = 'w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800'
const errorMessage = (err) => err?.response?.data?.message || 'Unable to complete the request. Please try again.'
const cleanClassLabel = (value) => String(value ?? '').replace(/[\s\-–—]+$/u, '').trim() || 'Unassigned'

const pillClass = 'inline-flex max-w-full items-center rounded-full px-2.5 py-1 text-[11px] font-semibold leading-4'
const groupContact = (group) => group.familyId ? group.lastFamilyFollowup : group.members[0].lastStudentFollowup

function ContactStatus({ entry }) {
  const tone = !entry ? 'bg-slate-100 text-slate-600' : entry.outcome === 'Resolved' ? 'bg-emerald-50 text-emerald-700' : ['No answer', 'Financial difficulty', 'Disputed balance'].includes(entry.outcome) ? 'bg-amber-50 text-amber-800' : 'bg-indigo-50 text-indigo-700'
  return <span className={`${pillClass} ${tone}`}>{entry ? entry.outcome : 'No contact yet'}</span>
}

function LastContact({ entry, today, featured = false }) {
  if (!entry) return <div className="space-y-2"><ContactStatus /><p className="text-sm text-slate-500">No followup recorded yet. Record a family followup after contacting the parent.</p></div>
  const author = entry.createdByName || 'Staff'
  const initials = author.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
  return <div className={featured ? 'flex flex-1 flex-col gap-3 text-xs' : 'space-y-3 text-xs'}>
    <div className="flex flex-wrap items-center gap-2"><ContactStatus entry={entry} /><span className={`${pillClass} bg-white text-slate-600 ring-1 ring-inset ring-slate-200`}>Last recorded · {dateLabel(entry.contactDate)}</span>{!featured && <span className="text-slate-500">By {author}</span>}</div>
    {featured ? <figure aria-label="Recorded followup note" className="m-0 flex min-h-44 flex-1 flex-col rounded-xl border border-slate-200 border-l-4 border-l-indigo-300 bg-white p-4 shadow-sm print:shadow-none">
      <div className="mb-3 flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-slate-400"><Quote size={15} aria-hidden="true" className="text-indigo-300" />Contact note</div>
      <blockquote className="m-0 flex-1 whitespace-pre-wrap break-words text-[15px] font-medium leading-7 text-slate-800">{entry.notes}</blockquote>
      <figcaption className="mt-5 flex items-start gap-2.5 border-t border-slate-100 pt-3">
        <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-indigo-50 text-[11px] font-bold text-indigo-600">{initials}</span>
        <div className="min-w-0"><div className="break-words text-xs text-slate-500">Recorded by <span className="font-semibold text-slate-700">{author}</span></div>
          {entry.createdAtUtc && <div className="mt-1 flex items-start gap-1 text-[11px] leading-4 text-slate-400"><Clock3 size={12} aria-hidden="true" className="mt-0.5 shrink-0" /><time dateTime={`${entry.createdAtUtc.replace(/Z$/, '')}Z`}>{new Date(`${entry.createdAtUtc.replace(/Z$/, '')}Z`).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' })} PKT</time></div>}
        </div>
      </figcaption>
    </figure> : <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">{entry.notes}</p>}
    {entry.commitmentDate && <div className={`${pillClass} ${entry.commitmentDate < today ? 'bg-rose-50 text-rose-700' : entry.commitmentDate === today ? 'bg-amber-50 text-amber-800' : 'bg-blue-50 text-blue-700'}`}>
      {entry.commitmentDate < today ? 'Overdue' : entry.commitmentDate === today ? 'Due today' : 'Committed'}: {dateLabel(entry.commitmentDate)}{entry.committedAmount != null ? ` · Rs ${money(entry.committedAmount)}` : ''}
    </div>}
  </div>
}

function FollowupDialog({ group, initialStudentId, onClose, onSaved, today }) {
  const scope = initialStudentId ? String(initialStudentId) : 'family'
  const [contactDate, setContactDate] = useState(today)
  const [outcome, setOutcome] = useState('Contacted')
  const [notes, setNotes] = useState('')
  const [commitmentDate, setCommitmentDate] = useState('')
  const [amount, setAmount] = useState('')
  const [history, setHistory] = useState([])
  const [loadingHistory, setLoadingHistory] = useState(true)
  const [historyError, setHistoryError] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const requestRef = useRef(null)
  const dialogRef = useRef(null)
  const notesRef = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    getFeeFollowupHistory(group.familyId ? { familyId: group.familyId } : { studentId: group.members[0].studentId }, controller.signal)
      .then(setHistory)
      .catch((err) => { if (!controller.signal.aborted) setHistoryError(errorMessage(err)) })
      .finally(() => { if (!controller.signal.aborted) setLoadingHistory(false) })
    return () => controller.abort()
  }, [group])

  useEffect(() => {
    notesRef.current?.focus()
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [])

  const handleKeyDown = (e) => {
    if (e.key === 'Escape' && !saving) onClose()
    if (e.key !== 'Tab') return
    const nodes = [...dialogRef.current.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')]
    const first = nodes[0]
    const last = nodes[nodes.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
    if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
  }

  const submit = async (event) => {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError('')
    const payload = {
      familyId: scope === 'family' ? group.familyId : null,
      studentId: scope === 'family' ? null : Number(scope),
      contactDate, outcome, notes: notes.trim(), commitmentDate: commitmentDate || null,
      committedAmount: commitmentDate && amount ? Number(amount) : null,
    }
    // Reuse the ID after a lost response; changed form values constitute a new contact.
    const signature = JSON.stringify(payload)
    if (requestRef.current?.signature !== signature) requestRef.current = { signature, id: crypto.randomUUID() }
    try {
      const saved = await saveFeeFollowup({ ...payload, requestId: requestRef.current.id })
      window.dispatchEvent(new CustomEvent(REMINDERS_CHANGED_EVENT))
      toast.success(saved.reminderId ? 'Followup saved and reminder scheduled.' : 'Followup saved.')
      onSaved(saved)
    } catch (err) { setError(errorMessage(err)) }
    finally { setSaving(false) }
  }

  return <div className="no-print fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-3">
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="fee-followup-dialog-title" onKeyDown={handleKeyDown} className="max-h-[94vh] w-full max-w-5xl overflow-y-auto rounded-2xl bg-white shadow-xl">
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <div><h2 id="fee-followup-dialog-title" className="text-lg font-bold text-slate-800">Record fee followup</h2><p className="text-sm text-slate-500">{group.fatherName || 'Family'} · {group.familyId ? `Family #${group.familyId}` : `Student #${group.members[0].studentId}`}</p></div>
        <button type="button" aria-label="Close followup" disabled={saving} onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100"><X size={20} /></button>
      </div>
      <div className="grid gap-4 p-4 md:grid-cols-2">
        <form onSubmit={submit} className="space-y-2.5">
          <fieldset disabled={saving} className="space-y-2.5">
            <div className="rounded-lg bg-indigo-50 px-3 py-2 text-xs font-medium text-indigo-800">{group.familyId ? `Whole family · ${group.members.length} ${group.members.length === 1 ? 'student' : 'students'}` : group.members[0].fullName}</div>
            <label className="block text-xs font-medium">Contact date<input type="date" required max={today} className={`${inputClass} mt-1`} value={contactDate} onChange={(e) => setContactDate(e.target.value)} /></label>
            <label className="block text-xs font-medium">Outcome<select className={`${inputClass} mt-1`} value={outcome} onChange={(e) => { setOutcome(e.target.value); if (e.target.value === 'Resolved') { setCommitmentDate(''); setAmount('') } }}>
              {FOLLOWUP_OUTCOMES.map((value) => <option key={value}>{value}</option>)}
            </select></label>
            <label className="block text-xs font-medium">Followup notes<textarea ref={notesRef} required maxLength={2000} rows={3} className={`${inputClass} mt-1`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Who was contacted, what was discussed, and the next action…" /></label>
            {outcome !== 'Resolved' && <div className="rounded-xl bg-blue-50 p-3">
              <label className="block text-xs font-medium">Commitment / next followup date<input type="date" min={today} required={outcome === 'Payment promised'} className={`${inputClass} mt-1`} value={commitmentDate} onChange={(e) => { setCommitmentDate(e.target.value); if (!e.target.value) setAmount('') }} /></label>
              {commitmentDate && <label className="mt-3 block text-xs font-medium">Promised amount (optional)<input type="number" min="0.01" max="999999999" step="0.01" className={`${inputClass} mt-1`} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Rs" /></label>}
              <p className="mt-2 text-xs text-blue-800">A date creates a personal reminder at 9:00 AM Pakistan time (immediately if that time has passed today).</p>
            </div>}
            <p className="text-xs text-slate-500">Saving keeps the contact history and completes earlier pending reminders for this {group.familyId ? 'family' : 'account'}. Resolved is a contact outcome; it does not change the fee ledger.</p>
            {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
            <button type="submit" className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--campus-primary)] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving && <Loader2 size={16} className="animate-spin" />}Save followup</button>
          </fieldset>
        </form>
        <section aria-label="Followup history" className="rounded-xl bg-slate-50 p-4">
          <h3 className="mb-3 flex items-center gap-2 font-semibold text-slate-800"><History size={17} />Contact history</h3>
          <p className="mb-3 text-xs text-slate-500">Latest 200 entries, including student contacts for this family.</p>
          {loadingHistory ? <p className="text-sm">Loading history…</p> : historyError ? <p role="alert" className="text-sm text-rose-700">{historyError}</p> : !history.length ? <p className="text-sm text-slate-500">No previous followups.</p> : <ol className="max-h-[60vh] space-y-3 overflow-y-auto">
            {history.map((entry) => <li key={entry.id} className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="mb-2 text-xs font-bold text-slate-800">{entry.studentId ? `${entry.studentName || 'Student'} (#${entry.studentId})` : 'Whole family'}</div>
              <LastContact entry={entry} today={today} />
              <div className="mt-2 text-[11px] text-slate-400">Recorded {new Date(`${entry.createdAtUtc.replace(/Z$/, '')}Z`).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })} PKT</div>
            </li>)}
          </ol>}
        </section>
      </div>
    </div>
  </div>
}

export default function CampusFeeFollowupPage() {
  const today = pakistanToday()
  const [feeType, setFeeType] = useState('tuition')
  const [period, setPeriod] = useState('month')
  const [month, setMonth] = useState(today.slice(5, 7))
  const [year, setYear] = useState(today.slice(0, 4))
  const [selectedKey, setSelectedKey] = useState(null)
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [search, setSearch] = useState('')
  const [className, setClassName] = useState('')
  const [filter, setFilter] = useState('all')
  const [dialog, setDialog] = useState(null)
  const openerRef = useRef(null)
  const detailRef = useRef(null)
  const allTime = feeType === 'funds' || period === 'all'
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  const periodLabel = feeType === 'funds' ? 'Funds · All time' : allTime ? 'Tuition · All time' : `Tuition · ${months[Number(month) - 1]} ${year}`

  useEffect(() => {
    const controller = new AbortController()
    getFeeFollowupStudents({ allTime, month: Number(month), year: Number(year) }, controller.signal)
      .then((data) => { if (!controller.signal.aborted) { setRows(data.map((row) => ({ ...row, className: cleanClassLabel(row.className) }))); setError(''); setLoading(false) } })
      .catch((err) => { if (!controller.signal.aborted) { setRows([]); setError(errorMessage(err)); setLoading(false) } })
    return () => controller.abort()
  }, [reload, allTime, month, year])

  const groups = useMemo(() => groupFeeFollowups(rows, feeType), [rows, feeType])
  const classes = useMemo(() => sortClassesByCustomOrder([...new Set(rows.map((s) => s.className))].map((className) => ({ className }))).map((row) => row.className), [rows])
  const filtered = useMemo(() => groups.filter((group) => {
    if (group.balance <= 0) return false
    if (!matchesFollowupFilter(group, filter, today)) return false
    if (className && !group.members.some((s) => s.className === className)) return false
    const text = search.trim().toLowerCase()
    return !text || [group.familyId, group.fatherName, group.fatherMobile, group.motherPhone, ...group.members.flatMap((s) => [s.studentId, s.fullName, s.className])].some((v) => String(v ?? '').toLowerCase().includes(text))
  }), [groups, filter, today, className, search])
  const selected = filtered.find((group) => group.key === selectedKey) || filtered[0]
  const visible = selected ? [selected] : []
  const dueCount = filtered.filter((g) => matchesFollowupFilter(g, 'due', today)).length
  const setFilterValue = (setter) => (e) => { setter(e.target.value) }
  const changePeriod = (setter) => (e) => { setter(e.target.value); setLoading(true); setSelectedKey(null) }
  const changeFeeType = (value) => {
    if (value === feeType) return
    setFeeType(value)
    if ((value === 'funds' || period === 'all') !== allTime) setLoading(true)
    setSelectedKey(null)
  }
  const openDialog = (event, group) => { openerRef.current = event.currentTarget; setDialog({ group, studentId: !group.familyId ? group.members[0].studentId : null }) }
  const closeDialog = () => { setDialog(null); requestAnimationFrame(() => openerRef.current?.focus()) }
  const applySaved = (saved) => {
    setRows((previous) => previous.map((s) => saved.studentId ? (s.studentId === saved.studentId ? { ...s, lastStudentFollowup: saved } : s) : (s.familyId === saved.familyId ? { ...s, lastFamilyFollowup: saved } : s)))
    closeDialog()
  }

  return <div className="fee-followup-page print-page-root min-h-screen bg-slate-100 text-slate-700">
    <style>{CAMPUS_REPORT_PRINT_STYLES}</style>
    <CampusShell rowClassName="print-main-wrap flex min-h-screen w-full" asideClassName="no-print" headerClassName="no-print">
      <main className="print-content-wrap min-w-0 w-full space-y-2.5 p-3 pt-[4.25rem] md:p-4 md:pt-[4.5rem]">
        <div className="no-print rounded-xl bg-white p-3 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2"><div className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--campus-primary)] text-white"><PhoneCall size={16} /></div><div><h1 className="text-lg font-bold text-slate-800">Fee Followup</h1></div></div>
            <div className="flex gap-2"><button type="button" disabled={loading} onClick={() => { setLoading(true); setReload((v) => v + 1) }} className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs disabled:opacity-50"><RefreshCw size={16} />Refresh</button><button type="button" disabled={loading || !selected} onClick={() => window.print()} className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs disabled:opacity-50"><Printer size={16} />Print family</button></div>
          </div>
          <div className="mt-2.5 flex flex-wrap items-end gap-x-3 gap-y-2">
            <fieldset><legend className="mb-1 text-xs font-semibold text-slate-500">Balance type</legend><div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              {[['tuition', 'Tuition fee only'], ['funds', 'Funds']].map(([value, label]) => <button key={value} type="button" aria-pressed={feeType === value} onClick={() => changeFeeType(value)} className={'rounded-md px-3 py-1.5 text-xs font-semibold transition ' + (feeType === value ? 'bg-[var(--campus-primary)] text-white shadow-sm' : 'text-slate-500 hover:bg-slate-50')}>{label}</button>)}
            </div></fieldset>
            {feeType === 'tuition' ? <>
              <label className="text-xs font-medium">Tuition period<select aria-label="Tuition period" value={period} onChange={changePeriod(setPeriod)} className={inputClass + ' mt-1'}><option value="month">Month / Year</option><option value="all">All time balance</option></select></label>
              {period === 'month' && <><label className="text-xs font-medium">Month<select aria-label="Month" value={month} onChange={changePeriod(setMonth)} className={inputClass + ' mt-1'}>{months.map((label, index) => <option key={label} value={String(index + 1).padStart(2, '0')}>{label}</option>)}</select></label><label className="text-xs font-medium">Year<select aria-label="Year" value={year} onChange={changePeriod(setYear)} className={inputClass + ' mt-1'}>{Array.from({ length: Number(today.slice(0, 4)) - 1998 }, (_, i) => String(Number(today.slice(0, 4)) + 1 - i)).map((value) => <option key={value}>{value}</option>)}</select></label></>}
            </> : <p className="pb-1 text-xs text-slate-500">All-time outstanding funds</p>}
          </div>
          <div className="mt-2.5 grid gap-2 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <label className="text-xs font-medium">Search<input className={`${inputClass} mt-1`} value={search} onChange={setFilterValue(setSearch)} placeholder="Family, student, registration, phone…" /></label>
            <label className="text-xs font-medium">Class<select aria-label="Class (keeps siblings together)" className={`${inputClass} mt-1`} value={className} onChange={setFilterValue(setClassName)}><option value="">All classes</option>{classes.map((name) => <option key={name}>{name}</option>)}</select></label>
            <label className="text-xs font-medium">Followup status<select className={`${inputClass} mt-1`} value={filter} onChange={setFilterValue(setFilter)}><option value="all">All followups</option><option value="never">Never contacted</option><option value="due">Due today & overdue</option><option value="overdue">Overdue commitments</option><option value="upcoming">Upcoming commitments</option></select></label>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-end gap-x-4 gap-y-1">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500" aria-live="polite">
              <span><strong>{loading ? '…' : filtered.length}</strong> families</span>
              <span>Outstanding: <strong className="text-blue-800">{loading ? '…' : 'Rs ' + money(filtered.reduce((sum, g) => sum + Math.max(0, g.balance), 0))}</strong></span>
              <span><strong className="text-amber-700">{loading ? '…' : dueCount}</strong> commitments due / overdue</span>
            </div>
          </div>
        </div>
        <div className="print-only hidden"><CampusReportPrintHeader title="Fee Followup" subtitle={periodLabel + " · " + dateLabel(today)} /></div>
        {error && <div role="alert" className="no-print rounded-xl bg-rose-50 p-4 text-sm text-rose-700">{error}</div>}
        {loading ? <div className="flex items-center justify-center gap-2 p-12"><Loader2 size={18} className="animate-spin" />Loading fee accounts…</div> : !filtered.length ? <div className="rounded-xl bg-white p-12 text-center text-slate-500">No accounts match these filters.</div> : (
          <div className="grid min-w-0 gap-2.5 lg:grid-cols-[minmax(0,3fr)_minmax(0,7fr)] print:block">
            <aside aria-label="Families" className="no-print min-w-0 self-start overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:sticky lg:top-20">
              <div className="flex items-center justify-between border-b bg-slate-50 px-3 py-2 text-xs"><h2 className="font-semibold text-slate-800">Families</h2><span className="text-xs text-slate-500">{filtered.length} accounts</span></div>
              <div className="max-h-[320px] overflow-y-auto lg:max-h-[65vh]">
                {filtered.map((family) => <button key={family.key} type="button" title={family.members.map((s) => s.fullName).join(', ')} aria-label={'Select family ' + (family.fatherName || family.members[0].fullName)} aria-current={selected?.key === family.key ? 'true' : undefined} onClick={() => { setSelectedKey(family.key); if (window.innerWidth < 1024) requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })) }} className={'block w-full border-b border-l-4 px-3 py-2 text-left text-xs transition last:border-b-0 ' + (selected?.key === family.key ? 'border-l-[var(--campus-primary)] bg-indigo-50' : 'border-l-transparent hover:bg-slate-50')}>
                  <div className="flex items-start justify-between gap-2"><span className="break-words font-semibold text-slate-800">{family.fatherName || family.members[0].fullName}</span><span className="shrink-0 text-xs font-bold text-[var(--campus-primary)]">Rs {money(family.balance)}</span></div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{family.familyId ? 'Family #' + family.familyId : 'Student #' + family.members[0].studentId} · {family.members.length} {family.members.length === 1 ? 'student' : 'students'}</div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5"><ContactStatus entry={groupContact(family)} />{groupContact(family) && <span className="text-[11px] text-slate-500">{dateLabel(groupContact(family).contactDate)}</span>}{matchesFollowupFilter(family, 'due', today) && <span className={`${pillClass} bg-amber-50 text-amber-800`}>Commitment due / overdue</span>}</div>
                </button>)}
              </div>
            </aside>
            <div className="min-w-0">{visible.map((group) => {
          return <section ref={detailRef} aria-label="Selected family outstanding" key={group.key} className="fee-followup-details @container scroll-mt-20 min-w-0 break-inside-avoid overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b bg-slate-50 p-3 text-sm">
              <div><h2 className="font-bold text-slate-800">{group.fatherName || group.members[0].fullName} <span className="text-xs font-normal text-slate-500">{group.familyId ? `Family #${group.familyId}` : `Student #${group.members[0].studentId}`}</span></h2>
                <div className="mt-1 flex flex-wrap gap-3 text-xs">{group.fatherMobile && <a className="text-blue-700" href={`tel:${group.fatherMobile}`}>Father: {group.fatherMobile}</a>}{group.motherPhone && <a className="text-blue-700" href={`tel:${group.motherPhone}`}>Mother: {group.motherPhone}</a>}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2"><div className="text-right"><div className="text-xs text-slate-500">{periodLabel}</div><div className="text-base font-bold text-slate-900">Rs {money(group.balance)}</div></div><button type="button" onClick={(e) => openDialog(e, group)} className="no-print flex items-center gap-2 rounded-lg bg-[var(--campus-primary)] px-2.5 py-1.5 text-xs font-semibold text-white"><Plus size={16} />{group.familyId ? 'Family followup' : 'Followup'}</button></div>
            </div>
            <div className="grid min-w-0 @min-[640px]:grid-cols-2 print:block">
            <div className="min-w-0 p-3"><section aria-label={group.familyId ? 'Latest family followup' : 'Latest account followup'} className="flex h-full flex-col rounded-xl border border-indigo-100 bg-indigo-50/40 p-4">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800"><PhoneCall size={16} className="shrink-0 text-indigo-500" />{group.familyId ? 'Latest family followup' : 'Latest account followup'}</h3>
              <LastContact entry={groupContact(group)} today={today} featured />
            </section></div>
            <section aria-label="Family students" className="min-w-0 border-t border-slate-100 @min-[640px]:border-l @min-[640px]:border-t-0 print:border-0">
            <div className="flex items-center justify-between gap-2 px-4 py-3"><h3 className="text-sm font-bold text-slate-800">Students in this {group.familyId ? 'family' : 'account'}</h3><span className={`${pillClass} shrink-0 bg-slate-100 text-slate-600`}>{group.members.length} {group.members.length === 1 ? 'student' : 'students'}</span></div>
            <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-2">Student</th><th className="px-3 py-2">Class</th><th className="px-4 py-2 text-right">{feeType === 'funds' ? 'Funds outstanding' : 'Tuition outstanding'}</th></tr></thead><tbody>
              {sortClassesByCustomOrder(group.members).map((s) => <tr key={s.studentId} className="border-t border-slate-100 align-middle even:bg-slate-50/60"><td className="px-4 py-3"><div className="break-words text-sm font-semibold text-slate-800">{s.fullName}</div><div className="mt-1 text-[11px] text-slate-500">#{s.studentId}</div></td><td className="px-3 py-3"><span className={`${pillClass} bg-slate-100 text-slate-600`}>{s.className || 'Unassigned'}</span></td><td className="whitespace-nowrap px-4 py-3 text-right text-sm font-semibold tabular-nums text-slate-800">Rs {money(studentBalance(s, feeType))}</td></tr>)}
            </tbody></table></div>
            </section></div>
          </section>
        })}</div></div>)}
      </main>
    </CampusShell>
    {dialog && <FollowupDialog group={dialog.group} initialStudentId={dialog.studentId} onClose={closeDialog} onSaved={applySaved} today={today} />}
  </div>
}
