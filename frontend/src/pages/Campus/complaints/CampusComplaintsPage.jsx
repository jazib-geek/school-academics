import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowUpRight, Check, CheckCheck, ChevronLeft, ChevronRight, Clock3, Download, Inbox, Layers3, LoaderCircle, LockKeyhole, MessageSquareWarning, Printer, RefreshCw, RotateCcw, Search, Send, UserRound, X } from 'lucide-react'
import CampusShell from '../../../components/campus/CampusShell.jsx'
import api from '../../../services/api'
import { ensureComplaintSession, getComplaintSessionIdentity, isComplaintSessionCurrent, setComplaintAvailability } from '../../../services/campusComplaintSession'
import { hasCampusPermission } from '../../../services/authService'
import { complaintChanged, complaintData, complaintError, complaintLabel, complaintTime } from '../../../components/campus/ComplaintControls.jsx'
import ComplaintStudentProfile from './ComplaintStudentProfile.jsx'
import './complaints-page.css'

const field = 'complaint-field mt-1 h-10 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-700 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-50'
const button = 'complaint-button inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40'
const emptyLookups = { categories: [], statuses: [], classes: [], users: [] }
const tones = {
  submitted: 'bg-sky-50 text-sky-700 ring-sky-200/70',
  in_progress: 'bg-indigo-50 text-indigo-700 ring-indigo-200/70',
  awaiting_parent: 'bg-amber-50 text-amber-700 ring-amber-200/70',
  resolved: 'bg-emerald-50 text-emerald-700 ring-emerald-200/70',
  closed: 'bg-violet-50 text-violet-700 ring-violet-200/70',
}
function StatusPill({ status }) {
  return <span className={'complaint-status inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ' + (tones[status] || tones.closed)}>{['resolved','closed'].includes(status) ? <Check size={12} strokeWidth={3} /> : <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />}{complaintLabel(status)}</span>
}
function ComplaintSpinner({ label, compact = false }) {
  return <div role="status" aria-label={label} className={compact ? 'complaint-spinner-inline' : 'complaint-spinner'}><LoaderCircle size={compact ? 15 : 26} className="animate-spin" aria-hidden="true" /><span className="sr-only">{label}</span></div>
}
function monthRange() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit' }).formatToParts(new Date()).map(part => [part.type, part.value]))
  const prefix = parts.year + '-' + parts.month
  return { from: prefix + '-01', to: prefix + '-' + new Date(Date.UTC(Number(parts.year), Number(parts.month), 0)).getUTCDate() }
}
const initialFilters = () => ({ search: '', status: '', category: '', classId: '', assignedUserId: '', ...monthRange(), unread: false, page: 1 })

export default function CampusComplaintsPage() {
  const [params, setParams] = useSearchParams()
  const selected = Number(params.get('id')) || null
  const [filters, setFilters] = useState(initialFilters)
  const [lookups, setLookups] = useState(emptyLookups)
  const [list, setList] = useState({ total: 0, items: [] })
  const [summary, setSummary] = useState(null)
  const [thread, setDetail] = useState(null)
  const detail = thread?.complaint.id === selected ? thread : null
  const [error, setError] = useState('')
  const [threadError, setThreadError] = useState('')
  const [available, setAvailable] = useState(null)
  const [initialLoading, setInitialLoading] = useState(true)
  const [rosterLoading, setRosterLoading] = useState(false)
  const [threadLoading, setThreadLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [body, setBody] = useState('')
  const [action, setAction] = useState('reply')
  const [assignee, setAssignee] = useState('')
  const [closeTarget, setCloseTarget] = useState(null)
  const [closeReason, setCloseReason] = useState('')
  const [closeError, setCloseError] = useState('')
  const [profileId, setProfileId] = useState(null)
  const closeProfile = useCallback(() => setProfileId(null), [])
  const canViewProfile = hasCampusPermission('rpt_std_profile') || hasCampusPermission('list_std')
  const request = useRef(null)
  const closeRequest = useRef(null)
  const refreshRequest = useRef(0)
  const query = new URLSearchParams(Object.entries(filters).filter(([,v]) => v !== '' && v !== false).map(([k,v]) => [k,String(v)])).toString()
  const refresh = useCallback(async () => {
    const version = ++refreshRequest.current
    const current = getComplaintSessionIdentity()
    setRosterLoading(true)
    try {
      const availability = await ensureComplaintSession() || { enabled: false }
      if (version !== refreshRequest.current || !isComplaintSessionCurrent(current)) return
      setAvailable(availability.enabled === true)
      if (availability.enabled !== true) { setDetail(null); setList({ total: 0, items: [] }); return }
      const [rows, counts, options] = await Promise.all([api.get('/api/campus/complaints?' + query), api.get('/api/campus/complaints/summary'), api.get('/api/campus/complaints/lookups')])
      if (version !== refreshRequest.current || !isComplaintSessionCurrent(current)) return
      setList(complaintData(rows)); setSummary(complaintData(counts)); setLookups(complaintData(options)); setError('')
    } catch(e) {
      if (version !== refreshRequest.current || !isComplaintSessionCurrent(current)) return
      setError(complaintError(e))
      if (e.response?.status === 404 || e.response?.status === 403) {setAvailable(false); setDetail(null); setComplaintAvailability({ enabled: false })}
    } finally {
      if (version === refreshRequest.current) { setRosterLoading(false); setInitialLoading(false) }
    }
  }, [query])
  const [refreshVersion, setRefreshVersion] = useState(0)
  const cancelRefresh = useCallback(() => { refreshRequest.current++ }, [])
  useEffect(() => {
    const timer = setTimeout(refresh, 250)
    return () => { clearTimeout(timer); cancelRefresh() }
  }, [refresh, refreshVersion, cancelRefresh])
  useEffect(() => {
    let pending = false
    const update = () => {
      if (document.visibilityState !== 'visible') { pending = true; return }
      pending = false
      setRefreshVersion(v => v + 1)
    }
    const resume = () => { if (pending && document.visibilityState === 'visible') update() }
    window.addEventListener('campus-complaints-changed', update)
    document.addEventListener('visibilitychange', resume)
    return () => { window.removeEventListener('campus-complaints-changed', update); document.removeEventListener('visibilitychange', resume) }
  }, [])
  useEffect(() => {
    if (!selected || available !== true) return
    let cancelled = false
    setThreadLoading(true); setThreadError('')
    api.get('/api/campus/complaints/' + selected).then(r => {
      if (!cancelled) { setDetail(complaintData(r)); setThreadError('') }
      // Viewing never acknowledges reception work. Only a saved response or closure does.
    }).catch(e => { if (!cancelled) { setDetail(null); setThreadError(complaintError(e)) } })
      .finally(() => { if (!cancelled) setThreadLoading(false) })
    return () => { cancelled = true }
  }, [selected, available, refreshVersion])
  const select = (id) => { if (id === selected) return; setDetail(null); setThreadError(''); setBody(''); setAction('reply'); setAssignee(''); setCloseTarget(null); setCloseReason(''); setCloseError(''); request.current = null; closeRequest.current = null; setParams({ id: String(id) }) }
  const changeFilter = (key, value) => setFilters(f => ({ ...f, [key]: value, page: 1 }))
  const saveUpdate = async (command, identityRef) => {
    if (!detail?.canManage || !detail.complaint.isOpen || busy) return false
    const payload = { ...command, revision: detail.complaint.revision }
    const key = JSON.stringify({ id: selected, ...command })
    if (identityRef.current?.key !== key) identityRef.current = { key, requestId: crypto.randomUUID() }
    setBusy(true)
    try {
      const response = await api.post('/api/campus/complaints/' + selected + '/events', { ...payload, requestId: identityRef.current.requestId })
      setDetail(complaintData(response)); identityRef.current = null; setThreadError(''); complaintChanged()
      return true
    } catch(e) {
      const message = complaintError(e); setThreadError(message)
      if (command.action === 'close') setCloseError(message)
      if (e.response?.status === 409) setRefreshVersion(v => v + 1)
      return false
    } finally { setBusy(false) }
  }
  const send = async event => {
    event.preventDefault()
    if (await saveUpdate({ action, body, assignedUserId: assignee ? Number(assignee) : null }, request)) { setBody(''); setAction('reply') }
  }
  const closeComplaint = async event => {
    event.preventDefault()
    if (!closeReason.trim()) return
    setCloseError('')
    if (await saveUpdate({ action: 'close', body: closeReason.trim(), assignedUserId: null }, closeRequest)) { setCloseTarget(null); setCloseReason('') }
  }
  const download = async () => {
    try {
      const response = await api.get('/api/campus/complaints/export?' + query, { responseType: 'blob' })
      const url = URL.createObjectURL(response.data); const a = document.createElement('a'); a.href = url; a.download = 'complaints.csv'; a.click(); URL.revokeObjectURL(url)
    } catch { setError('Export failed. Please retry or narrow your filters.') }
  }
  const printThread = () => {
    const print = document.getElementById('complaint-print-thread'); const frame = document.createElement('iframe'); frame.style.position='fixed'; frame.style.width='0'; frame.style.height='0'; document.body.appendChild(frame)
    const doc = frame.contentDocument; doc.open(); doc.write('<!doctype html><html><head><title>Complaint thread</title><style>body{font:14px sans-serif;padding:24px}article{border-top:1px solid #ccc;padding:12px 0}p{white-space:pre-wrap}button{display:none}</style></head><body></body></html>'); doc.close(); doc.body.appendChild(print.cloneNode(true)); frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(),1000)
  }
  const c = detail?.complaint
  const timeline = detail ? [...detail.events].sort((a, b) => b.id - a.id) : []
  const choices = c ? [ ['reply','Send reply'], ...(['submitted','awaiting_parent'].includes(c.status) ? [['start','Start / resume work']] : []), ...(['submitted','in_progress'].includes(c.status) ? [['await_parent','Ask parent for information']] : []), ...(c.status !== 'resolved' ? [['resolve','Resolve with a note']] : []), ['assign','Assign staff'] ] : []
  const statusCount = status => summary?.statuses?.find(s => s.status === status)?.count || 0
  const kpis = [
    { label: 'Needs response', count: summary?.unreadCount || 0, icon: MessageSquareWarning, tone: 'complaint-kpi-rose', hint: 'Unread until a response is sent or the complaint is closed' },
    { label: 'Active complaints', count: summary?.openCount || 0, icon: Inbox, tone: 'complaint-kpi-violet', hint: statusCount('submitted') + ' newly submitted' },
    { label: 'Awaiting parent', count: statusCount('awaiting_parent'), icon: Clock3, tone: 'complaint-kpi-amber', hint: 'Waiting for family information' },
    { label: 'Resolved', count: statusCount('resolved'), icon: CheckCheck, tone: 'complaint-kpi-green', hint: 'Awaiting parent confirmation' },
  ]
  const currentMonth = monthRange()
  const isCurrentMonth = filters.from === currentMonth.from && filters.to === currentMonth.to
  return <CampusShell headerContext="Parent Complaints"><main className="complaints-page min-h-screen px-3 pb-6 pt-20 md:px-5">
    <div className="mx-auto max-w-[1600px] space-y-3">
      <header className="complaint-page-header flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4"><span className="complaint-page-icon"><MessageSquareWarning size={28} strokeWidth={1.8} /></span><div><h1 className="text-2xl font-extrabold tracking-tight md:text-3xl">Parent complaints</h1><p className="mt-1 text-sm text-slate-600">One shared thread. Every follow-up in view.</p></div></div>
        {available && <div className="flex gap-2"><button className={button} onClick={() => setRefreshVersion(v => v + 1)}><RefreshCw size={17} />Refresh</button><button className={button} onClick={download}><Download size={17} />Export CSV</button></div>}
      </header>
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-700">{error}</p>}
      {initialLoading && <section className="complaint-panel" aria-busy="true"><ComplaintSpinner label="Loading complaints" /></section>}
      {!initialLoading && available === false && <p className="rounded-xl bg-white p-6">Complaints are disabled for this campus or your account does not have complaint access.</p>}
      {!initialLoading && available === true && <>
        <section aria-label="Complaint overview" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {kpis.map(({ label, count, icon: Icon, tone, hint }) => <div key={label} title={hint} className={'complaint-kpi ' + tone}><span className="complaint-kpi-icon"><Icon size={27} strokeWidth={2.1} /></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center justify-between gap-1"><p className="complaint-kpi-label">{label}</p><span className="complaint-kpi-context">All dates</span></div><p className="complaint-kpi-count">{count}</p></div></div>)}
        </section>
        <section aria-label="Complaint filters" className="complaint-panel complaint-filters p-3">
          <div className="grid grid-cols-2 items-end gap-2 md:grid-cols-4 xl:grid-cols-[minmax(150px,1.6fr)_repeat(4,minmax(75px,1fr))_130px_130px_auto]">
            <label className="col-span-2 md:col-span-1">Search<span className="relative block"><Search size={16} className="absolute left-2.5 top-4 text-slate-500" /><input aria-label="Search complaints" className={field + ' pl-8'} placeholder="Subject, student, reg, family..." value={filters.search} onChange={e => changeFilter('search',e.target.value)} /></span></label>
            {[['status','Status',lookups.statuses.map(s => ({ id:s,name:complaintLabel(s) }))],['category','Category',lookups.categories.map(s => ({ id:s.code,name:s.label }))],['classId','Class',lookups.classes],['assignedUserId','Assignee',[{id:'0',name:'Unassigned'},...lookups.users]]].map(([key,label,options]) => <label key={key} className="text-[10px] font-semibold text-slate-500">{label}<select aria-label={label} className={field} value={filters[key]} onChange={e => changeFilter(key,e.target.value)}><option value="">All</option>{options.map(o => <option value={o.id} key={o.id}>{o.name}</option>)}</select></label>)}
            <label className="text-[10px] font-semibold text-slate-500">Created from<input aria-label="Created from" type="date" className={field} value={filters.from} onChange={e => changeFilter('from',e.target.value)} /></label>
            <label className="text-[10px] font-semibold text-slate-500">Created through<input aria-label="Created through" type="date" className={field} value={filters.to} onChange={e => changeFilter('to',e.target.value)} /></label>
            <label className={'complaint-unread-filter flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-lg border px-2 ' + (filters.unread ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-transparent text-slate-600')}><input type="checkbox" checked={filters.unread} onChange={e => changeFilter('unread',e.target.checked)} />Unread only</label>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500"><span>{isCurrentMonth ? 'This month' : !filters.from && !filters.to ? 'All dates' : 'Custom date range'} · {filters.status ? complaintLabel(filters.status) : 'All statuses'} · {list.total} matching</span><div className="flex gap-4"><button className="inline-flex items-center gap-1.5 font-semibold text-violet-600 hover:underline" onClick={() => setFilters(initialFilters())}><RotateCcw size={13} />Reset filters</button><button className="hover:text-slate-700" onClick={() => setFilters(f => ({ ...f, from: '', to: '', page: 1 }))}>All dates</button></div></div>
        </section>
        <div className="grid items-start gap-3 lg:grid-cols-[minmax(300px,0.8fr)_minmax(0,1.5fr)]">
          <section aria-label="Complaint roster" aria-busy={rosterLoading} className="complaint-panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5"><h2 className="text-sm font-bold text-slate-900">Complaint roster <span className="complaint-count ml-1">{list.total}</span></h2>{rosterLoading ? <ComplaintSpinner label="Loading complaint roster" compact /> : <span className="text-[11px] text-slate-500">Recently updated</span>}</div>
            <div className="max-h-[610px] space-y-1.5 overflow-y-auto p-2">
              {list.items.map(item => <button key={item.id} disabled={busy} onClick={() => select(item.id)} className={'complaint-roster-item block w-full rounded-xl border px-3 py-2.5 text-left transition disabled:opacity-60 ' + (selected === item.id ? 'complaint-roster-selected' : item.unread ? 'border-rose-100 bg-rose-50/40 hover:bg-rose-50' : 'border-slate-100 bg-white hover:border-violet-200 hover:bg-violet-50/30')}>
                <div className="flex items-start justify-between gap-2"><strong className="min-w-0 truncate text-sm text-slate-900"><span className="mr-2 font-semibold text-violet-600">#{item.id}</span>{item.subject}</strong>{item.unread && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-rose-500" aria-label="Unread" />}</div>
                <p className="mt-1.5 truncate text-xs text-slate-600">{item.studentName} <span>· Reg {item.studentId} · {item.className}</span></p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2"><StatusPill status={item.status} /><span className="flex items-center gap-1.5 text-[11px] text-slate-600"><UserRound size={12} className="text-violet-500" />{item.assignee || 'Unassigned'}</span></div>
                <p className="mt-1.5 text-[10px] text-slate-500">{complaintTime(item.updatedAtPkt)}</p>
              </button>)}
              {!list.items.length && (rosterLoading ? <ComplaintSpinner label="Fetching complaint roster" /> : <div className="py-10 text-center"><Inbox size={24} className="mx-auto mb-2 text-slate-300" /><p className="text-xs text-slate-500">No complaints match these filters.</p></div>)}
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-slate-100 p-2"><button className={button} disabled={rosterLoading || filters.page <= 1} onClick={() => setFilters(f => ({...f,page:f.page-1}))}><ChevronLeft size={14} />Previous</button><span className="text-[11px] font-semibold text-slate-700">Page {filters.page} of {Math.max(1, Math.ceil(list.total / 50))}</span><button className={button} disabled={rosterLoading || filters.page * 50 >= list.total} onClick={() => setFilters(f => ({...f,page:f.page+1}))}>Next<ChevronRight size={14} /></button></div>
          </section>
          <section aria-label="Complaint thread" aria-busy={Boolean(selected && threadLoading)} className="complaint-panel complaint-thread min-w-0 space-y-3 p-3 md:p-4">
            {threadError && <div role="alert" className="rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{threadError}{!detail && <button className="ml-2 font-semibold underline" onClick={() => setRefreshVersion(v => v + 1)}>Retry thread</button>}</div>}
            {!detail && selected && !threadError && <ComplaintSpinner label="Loading complaint thread" />}
            {!detail && !selected && <div className="py-14 text-center"><MessageSquareWarning size={26} className="mx-auto mb-2 text-slate-200" /><p className="text-xs text-slate-500">Select a complaint to view its timeline.</p><p className="mt-1 text-[11px] text-slate-400">Opening a thread keeps it unread until you respond.</p></div>}
            {detail && <>
              <div className="flex flex-wrap items-start justify-between gap-3 pb-1"><div className="min-w-0"><div className="mb-2 flex flex-wrap items-center gap-2"><StatusPill status={c.status} /><span className="complaint-category rounded-full px-3 py-1 text-xs font-medium">{lookups.categories.find(x => x.code === c.category)?.label || complaintLabel(c.category)}</span></div><h2 className="break-words text-base font-extrabold tracking-tight text-slate-900"><span className="mr-2 text-slate-400">#{c.id}</span>{c.subject}</h2></div><div className="flex items-center gap-2">{threadLoading && <ComplaintSpinner label="Refreshing complaint thread" compact />}{c.isOpen && detail.canManage && <button type="button" disabled={busy || threadLoading} className={button + ' complaint-close-button'} onClick={() => { if (closeTarget !== c.id) { setCloseReason(''); closeRequest.current = null } setCloseError(''); setCloseTarget(c.id) }}><LockKeyhole size={14} />Close complaint</button>}<button title="Print thread" className={button} onClick={printThread}><Printer size={15} /></button></div></div>
              <div id="complaint-print-thread">
                <h3 className="hidden print:block">Complaint #{c.id}: {c.subject}</h3>
                <div className="complaint-student mb-3 rounded-xl border p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-sm font-bold text-slate-900">{detail.child.fullName} <span className="ml-2 text-xs font-normal text-slate-600">Reg {detail.child.reg_Id}</span></p><p className="mt-1 text-xs text-slate-600">{detail.child.className} · Family {detail.child.family_Code}</p></div><button disabled={!canViewProfile} title={canViewProfile ? 'View student profile without leaving this complaint' : 'Student profile permission required'} className="complaint-profile-button flex items-center gap-1.5 rounded-lg border bg-white px-2.5 py-2 text-xs font-semibold disabled:opacity-40 print:hidden" onClick={() => setProfileId(detail.child.reg_Id)}>Open student record<ArrowUpRight size={14} /></button></div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-200/60 pt-1.5 text-[11px] text-slate-600"><span>{detail.child.fatherName} · {detail.child.contact}</span>{c.incidentDate && <span>Incident: {c.incidentDate}</span>}</div>
                </div>
                <div className="mb-2 flex items-center gap-2"><Layers3 size={14} className="text-violet-600" /><h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-700">Follow-up timeline</h3><span className="complaint-count">{detail.events.length}</span></div>
                <div className="complaint-timeline space-y-2" aria-label="Complaint timeline">{timeline.map(e => <article key={e.id} className={'relative rounded-xl border px-3 py-2.5 ' + (e.actorSide === 'parent' ? 'border-slate-200 bg-white' : 'border-indigo-100 bg-indigo-50/30')}>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500"><div className="flex flex-wrap items-center gap-2"><strong className="text-xs font-bold text-slate-900">{e.actorName}</strong><span className={'rounded-full px-2 py-0.5 text-[10px] font-medium ' + (e.actorSide === 'parent' ? 'bg-sky-100 text-sky-700' : 'bg-violet-100 text-violet-700')}>{e.actorSide === 'parent' ? 'Parent' : 'Campus'}</span></div><time className="text-[10px]">{complaintTime(e.createdAtPkt)}</time></div>
                  <div className="mb-1 mt-1.5 flex flex-wrap items-center gap-2">{['reply', 'assign', 'reopen'].includes(e.kind) && <span className="text-[11px] font-semibold text-slate-500">{complaintLabel(e.kind)}</span>}<StatusPill status={e.status} /></div><p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-800">{e.body}</p>
                </article>)}</div>
              </div>
              {!c.isOpen && <p className="rounded-lg bg-slate-100 p-3 text-xs text-slate-500">Closed. This thread is read-only.</p>}
              {c.isOpen && detail.canManage && <form onSubmit={send} className="complaint-composer space-y-3 border-t border-slate-100 pt-4">
                <label className="block text-[11px] font-semibold text-slate-500">Action<select aria-label="Complaint action" value={action} disabled={busy} onChange={e => setAction(e.target.value)} className={field}>{choices.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                {action === 'assign' ? <label className="block text-[11px] font-semibold text-slate-500">Assign to<select className={field} aria-label="Assign to" value={assignee} disabled={busy} onChange={e => setAssignee(e.target.value)}><option value="">Unassigned</option>{lookups.users.map(u => <option value={u.id} key={u.id}>{u.name}</option>)}</select></label> : <label className="block text-[11px] font-semibold text-slate-500">Message / reason<textarea className={field + ' h-auto py-2 text-xs font-normal'} aria-label="Message or reason" maxLength={2000} rows={3} required={['reply','resolve','close','await_parent'].includes(action)} value={body} disabled={busy} onChange={e => setBody(e.target.value)} placeholder="Write a response visible to the parent..." /></label>}
                <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[10px] text-slate-400">{action === 'assign' ? 'Assignment keeps unanswered complaints unread.' : body.length + '/2000 · Shared with the parent'}</span><button disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"><Send size={13} />{busy ? 'Sending...' : 'Save update'}</button></div>
              </form>}
            </>}
          </section>
        </div>
      </>}
    </div>
    {profileId && <ComplaintStudentProfile key={profileId} studentId={profileId} onClose={closeProfile} />}
    {closeTarget === c?.id && c?.isOpen && detail.canManage && <div className="fixed inset-0 z-[90] grid place-items-center bg-slate-950/45 p-4 backdrop-blur-sm">
      <form role="dialog" aria-modal="true" aria-labelledby="complaint-close-title" onSubmit={closeComplaint} className="w-full max-w-md space-y-3 rounded-2xl border border-rose-100 bg-white p-5 shadow-xl" onKeyDown={event => {
        if (event.key === 'Escape' && !busy) { event.preventDefault(); setCloseTarget(null) }
        if (event.key === 'Tab') {
          const fields = Array.from(event.currentTarget.querySelectorAll('button:not(:disabled),textarea:not(:disabled)'))
          const target = event.shiftKey ? fields.at(-1) : fields[0]
          if ((event.shiftKey && document.activeElement === fields[0]) || (!event.shiftKey && document.activeElement === fields.at(-1))) { event.preventDefault(); target?.focus() }
        }
      }}>
        <div className="flex items-center justify-between gap-3"><h2 id="complaint-close-title" className="text-sm font-bold text-slate-900">Close complaint #{c.id}</h2><button type="button" aria-label="Dismiss close dialog" disabled={busy} className={button} onClick={() => setCloseTarget(null)}><X size={14} /></button></div>
        <p className="text-xs leading-relaxed text-slate-500">Add a closure reason for the parent. Closing makes this thread read-only and allows a new complaint for this child.</p>
        <label className="block text-xs font-semibold text-slate-600">Closure reason<textarea autoFocus aria-label="Closure reason" required maxLength={2000} rows={4} disabled={busy} value={closeReason} onChange={event => setCloseReason(event.target.value)} className={field + ' complaint-closure-reason py-2'} /></label>
        <p className="text-[10px] text-slate-400">{closeReason.length}/2000 · Shared with the parent</p>
        {closeError && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{closeError}</p>}
        <div className="flex justify-end gap-2"><button type="button" className={button} disabled={busy} onClick={() => setCloseTarget(null)}>Cancel</button><button type="submit" disabled={busy || !closeReason.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">{busy ? <LoaderCircle size={13} className="animate-spin" /> : <LockKeyhole size={13} />}{busy ? 'Closing...' : 'Confirm closure'}</button></div>
      </form>
    </div>}
  </main></CampusShell>
}
