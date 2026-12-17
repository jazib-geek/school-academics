import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Download, MessageSquareWarning, Printer, RefreshCw } from 'lucide-react'
import CampusShell from '../../../components/campus/CampusShell.jsx'
import api from '../../../services/api'
import { complaintChanged, complaintData, complaintError, complaintLabel, complaintTime } from '../../../components/campus/ComplaintControls.jsx'

const field = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm w-full'
const button = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50'
const emptyLookups = { categories: [], statuses: [], classes: [], users: [] }
export default function CampusComplaintsPage() {
  const [params, setParams] = useSearchParams()
  const selected = Number(params.get('id')) || null
  const [filters, setFilters] = useState({ search: '', status: '', category: '', classId: '', assignedUserId: '', from: '', to: '', unread: params.get('unread') === '1', page: 1 })
  const [lookups, setLookups] = useState(emptyLookups)
  const [list, setList] = useState({ total: 0, items: [] })
  const [summary, setSummary] = useState(null)
  const [detail, setDetail] = useState(null)
  const [error, setError] = useState('')
  const [threadError, setThreadError] = useState('')
  const [available, setAvailable] = useState(null)
  const [busy, setBusy] = useState(false)
  const [body, setBody] = useState('')
  const [action, setAction] = useState('reply')
  const [assignee, setAssignee] = useState('')
  const request = useRef(null)
  const query = new URLSearchParams(Object.entries(filters).filter(([,v]) => v !== '' && v !== false).map(([k,v]) => [k,String(v)])).toString()
  const refresh = useCallback(async () => {
    try {
      const availability = complaintData(await api.get('/api/campus/complaints/availability'))
      setAvailable(availability.enabled === true)
      if (availability.enabled !== true) { setDetail(null); setList({ total: 0, items: [] }); return }
      const [rows, counts, options] = await Promise.all([api.get(`/api/campus/complaints?${query}`), api.get('/api/campus/complaints/summary'), api.get('/api/campus/complaints/lookups')])
      setList(complaintData(rows)); setSummary(complaintData(counts)); setLookups(complaintData(options)); setError('')
    } catch(e) { setError(complaintError(e)); if (e.response?.status === 404 || e.response?.status === 403) {setAvailable(false); setDetail(null)} }
  }, [query])
  const [refreshVersion, setRefreshVersion] = useState(0)
  useEffect(() => { const timer = setTimeout(refresh, 250); return () => clearTimeout(timer) }, [refresh, refreshVersion])
  useEffect(() => {
    const update = () => setRefreshVersion(v => v + 1)
    const timer = setInterval(update, 20000)
    window.addEventListener('campus-complaints-changed', update); window.addEventListener('focus', update)
    return () => { clearInterval(timer); window.removeEventListener('campus-complaints-changed', update); window.removeEventListener('focus', update) }
  }, [])
  useEffect(() => {
    if (!selected || available !== true) { setDetail(null); return }
    let cancelled = false
    api.get(`/api/campus/complaints/${selected}`).then(r => {
      if (cancelled) return
      const data = complaintData(r); setDetail(data); setThreadError('')
      // Mark this rendered snapshot only. An update arriving during this call remains unread.
      requestAnimationFrame(() => {
        if (!cancelled && document.visibilityState === 'visible') api.post(`/api/campus/complaints/${selected}/read`, { throughEventId: data.complaint.lastEventId })
          .then(() => {
            window.dispatchEvent(new Event('campus-complaints-read'))
            api.get('/api/campus/complaints/summary').then(r => { if (!cancelled) setSummary(complaintData(r)) }).catch(() => {})
            setList(current => ({ ...current, items: current.items.map(item => item.id === selected && item.revision <= data.complaint.revision ? { ...item, unread: false } : item) }))
          }).catch(() => {})
      })
    }).catch(e => { if (!cancelled) { setDetail(null); setThreadError(complaintError(e)) } })
    return () => { cancelled = true }
  }, [selected, available, refreshVersion])
  const select = (id) => { setDetail(null); setBody(''); setAction('reply'); request.current = null; setParams({ id: String(id) }) }
  const changeFilter = (key, value) => setFilters(f => ({ ...f, [key]: value, page: 1 }))
  const send = async (event) => {
    event.preventDefault(); if (!detail || busy) return
    const payload = { action, body, revision: detail.complaint.revision, assignedUserId: assignee ? Number(assignee) : null }
    const key = JSON.stringify({ id: selected, action, body, assignedUserId: payload.assignedUserId })
    if (request.current?.key !== key) request.current = { key, requestId: crypto.randomUUID() }
    setBusy(true)
    try {
      await api.post(`/api/campus/complaints/${selected}/events`, { ...payload, requestId: request.current.requestId })
      setBody(''); setAction('reply'); request.current = null; setThreadError(''); complaintChanged()
    } catch(e) { setThreadError(complaintError(e)); if (e.response?.status === 409) setRefreshVersion(v => v + 1) } finally { setBusy(false) }
  }
  const download = async () => {
    try {
      const response = await api.get(`/api/campus/complaints/export?${query}`, { responseType: 'blob' })
      const url = URL.createObjectURL(response.data); const a = document.createElement('a'); a.href = url; a.download = 'complaints.csv'; a.click(); URL.revokeObjectURL(url)
    } catch { setError('Export failed. Please retry or narrow your filters.') }
  }
  const c = detail?.complaint
  const choices = c ? [ ['reply','Send reply'], ...(['submitted','awaiting_parent'].includes(c.status) ? [['start','Start / resume work']] : []), ...(['submitted','in_progress'].includes(c.status) ? [['await_parent','Ask parent for information']] : []), ...(c.status !== 'resolved' ? [['resolve','Resolve with a note']] : []), ['assign','Assign staff'], ['close','Close with a reason'] ] : []
  return <CampusShell headerContext="Parent Complaints"><main className="min-h-screen bg-slate-100 p-4 pt-20 md:p-6 md:pt-20">
    <div className="mx-auto max-w-7xl space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-5 shadow-sm">
        <div className="flex items-center gap-3"><MessageSquareWarning className="text-rose-600" /><div><h1 className="text-xl font-bold text-slate-800">Parent complaints</h1><p className="text-sm text-slate-500">Receive, follow up and track resolution with families.</p></div></div>
        {available && <div className="flex gap-2"><button className={button} onClick={() => setRefreshVersion(v => v + 1)}><RefreshCw size={16} className="inline mr-1" />Refresh</button><button className={button} onClick={download}><Download size={16} className="inline mr-1" />Export CSV</button></div>}
      </header>
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-700">{error}</p>}
      {available === null && !error && <p className="p-5">Loading complaints...</p>}
      {available === false && <p className="rounded-xl bg-white p-6">Complaints are disabled for this campus or your account does not have complaint access.</p>}
      {available === true && <>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[['Active',summary?.openCount || 0],['Unread',summary?.unreadCount || 0],['Awaiting parent',summary?.statuses?.find(s => s.status === 'awaiting_parent')?.count || 0],['Resolved / awaiting confirmation',summary?.statuses?.find(s => s.status === 'resolved')?.count || 0]].map(([label,count]) => <div key={label} className="rounded-xl bg-white p-4"><div className="text-2xl font-bold">{count}</div><div className="text-sm text-slate-500">{label}</div></div>)}
        </div>
        <section aria-label="Complaint filters" className="grid gap-3 rounded-xl bg-white p-4 md:grid-cols-3 xl:grid-cols-4">
          <label className="text-xs text-slate-600">Search<input aria-label="Search complaints" className={field} placeholder="# / subject / student / reg / family" value={filters.search} onChange={e => changeFilter('search',e.target.value)} /></label>
          {[['status','Status',lookups.statuses.map(s => ({ id:s,name:complaintLabel(s) }))],['category','Category',lookups.categories.map(s => ({ id:s.code,name:s.label }))],['classId','Class',lookups.classes],['assignedUserId','Assignee',[{id:'0',name:'Unassigned'},...lookups.users]]].map(([key,label,options]) => <label key={key} className="text-xs text-slate-600">{label}<select aria-label={label} className={field} value={filters[key]} onChange={e => changeFilter(key,e.target.value)}><option value="">All</option>{options.map(o => <option value={o.id} key={o.id}>{o.name}</option>)}</select></label>)}
          <label className="text-xs text-slate-600">Created from<input type="date" className={field} value={filters.from} onChange={e => changeFilter('from',e.target.value)} /></label>
          <label className="text-xs text-slate-600">Created through<input type="date" className={field} value={filters.to} onChange={e => changeFilter('to',e.target.value)} /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={filters.unread} onChange={e => changeFilter('unread',e.target.checked)} />Unread only</label>
        </section>
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(280px,0.85fr)_minmax(0,1.4fr)]">
          <section className="rounded-xl bg-white p-4"><h2 className="mb-3 font-semibold">Complaints ({list.total})</h2><div className="space-y-2">
            {list.items.map(item => <button key={item.id} onClick={() => select(item.id)} className={`block w-full rounded-xl border p-3 text-left ${selected === item.id ? 'border-indigo-400 bg-indigo-50' : item.unread ? 'border-rose-100 bg-rose-50/60' : 'border-slate-200'}`}>
              <div className="flex justify-between gap-2"><strong className="text-sm">#{item.id} {item.subject}</strong>{item.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-rose-500" aria-label="Unread" />}</div>
              <p className="text-sm text-slate-600">{item.studentName} · Reg {item.studentId} · {item.className}</p><p className="text-xs text-slate-500">{complaintLabel(item.status)} · {item.assignee || 'Unassigned'}</p><p className="mt-1 text-xs text-slate-400">{complaintTime(item.updatedAtPkt)}</p>
            </button>)}
            {!list.items.length && <p className="py-8 text-center text-sm text-slate-500">No complaints match these filters.</p>}
          </div><div className="mt-4 flex items-center justify-between gap-2"><button className={button} disabled={filters.page <= 1} onClick={() => setFilters(f => ({...f,page:f.page-1}))}>Previous</button><span className="text-sm">Page {filters.page}</span><button className={button} disabled={filters.page * 50 >= list.total} onClick={() => setFilters(f => ({...f,page:f.page+1}))}>Next</button></div></section>
          <section className="rounded-xl bg-white p-5 space-y-4">
            {threadError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{threadError}</p>}
            {!detail && <p className="py-16 text-center text-slate-500">{selected ? 'Loading thread...' : 'Select a complaint to view its timeline.'}</p>}
            {detail && <>
              <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-bold">#{c.id} {c.subject}</h2><p className="text-sm text-slate-500">{lookups.categories.find(x => x.code === c.category)?.label || complaintLabel(c.category)} · {complaintLabel(c.status)}</p></div><button title="Print thread" className={button} onClick={() => {
                const print = document.getElementById('complaint-print-thread'); const frame = document.createElement('iframe'); frame.style.position='fixed'; frame.style.width='0'; frame.style.height='0'; document.body.appendChild(frame)
                const doc = frame.contentDocument; doc.open(); doc.write('<!doctype html><html><head><title>Complaint thread</title><style>body{font:14px sans-serif;padding:24px}article{border-top:1px solid #ccc;padding:12px 0}p{white-space:pre-wrap}</style></head><body></body></html>'); doc.close(); doc.body.appendChild(print.cloneNode(true)); frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(),1000)
              }}><Printer size={16} /></button></div>
              <div id="complaint-print-thread"><h3 className="font-semibold">Complaint #{c.id}: {c.subject}</h3><div className="my-3 rounded-lg bg-slate-50 p-3 text-sm"><p>{detail.child.fullName} · Reg {detail.child.reg_Id} · {detail.child.className}</p><p>Family {detail.child.family_Code} · {detail.child.fatherName} · {detail.child.contact}</p><p>{complaintLabel(c.status)}{c.incidentDate ? ` · Incident: ${c.incidentDate}` : ''}</p><Link className="text-indigo-600 underline print:hidden" to={`/campus/students?profile=${detail.child.reg_Id}`}>Open student record</Link></div>
                <div className="space-y-3" aria-label="Complaint timeline">{detail.events.map(e => <article key={e.id} className={`rounded-xl border p-3 ${e.actorSide === 'parent' ? 'border-slate-200 bg-white' : 'border-indigo-100 bg-indigo-50/50'}`}><div className="flex flex-wrap justify-between gap-1 text-xs text-slate-500"><strong>{e.actorName} ({e.actorSide})</strong><time>{complaintTime(e.createdAtPkt)}</time></div><p className="my-1 text-xs font-semibold text-indigo-700">{complaintLabel(e.kind)} · {complaintLabel(e.status)}</p><p className="whitespace-pre-wrap break-words text-sm text-slate-800">{e.body}</p></article>)}</div>
              </div>
              {!c.isOpen && <p className="rounded-lg bg-slate-100 p-3 text-sm">Closed. This thread is read-only.</p>}
              {c.isOpen && detail.canManage && <form onSubmit={send} className="space-y-3 border-t border-slate-100 pt-4">
                <label className="block text-sm">Action<select aria-label="Complaint action" value={action} disabled={busy} onChange={e => setAction(e.target.value)} className={field}>{choices.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                {action === 'assign' ? <label className="block text-sm">Assign to<select className={field} value={assignee} disabled={busy} onChange={e => setAssignee(e.target.value)}><option value="">Unassigned</option>{lookups.users.map(u => <option value={u.id} key={u.id}>{u.name}</option>)}</select></label> : <label className="block text-sm">Message / reason<textarea className={field} aria-label="Message or reason" maxLength={2000} rows={4} required={['reply','resolve','close','await_parent'].includes(action)} value={body} disabled={busy} onChange={e => setBody(e.target.value)} placeholder="Visible to the parent in this complaint's timeline." /><span className="text-xs text-slate-400">{body.length}/2000 · Shared with the parent</span></label>}
                <button disabled={busy} className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Sending...' : 'Save update'}</button>
              </form>}
            </>}
          </section>
        </div>
      </>}
    </div>
  </main></CampusShell>
}
