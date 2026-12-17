import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { MessageSquareWarning } from 'lucide-react'
import api from '../../services/api'

export const complaintChanged = () => window.dispatchEvent(new Event('campus-complaints-changed'))
export const complaintData = (response) => response.data?.data ?? response.data
export const complaintLabel = (value) => String(value || '').replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase())
export const complaintError = (error) => error.response?.data?.message || 'Unable to load complaints. Please retry.'
export const complaintTime = (value) => value ? new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value}+05:00`).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' }) + ' PKT' : ''

export function useComplaintAvailability() {
  const [state, setState] = useState({ enabled: false, unreadCount: 0 })
  const refresh = useCallback(async () => {
    try {
      const availability = complaintData(await api.get('/api/campus/complaints/availability'))
      if (availability?.enabled !== true) { setState({ enabled: false, unreadCount: 0 }); return }
      const summary = complaintData(await api.get('/api/campus/complaints/summary'))
      setState({ ...availability, ...summary, enabled: true })
    } catch { setState({ enabled: false, unreadCount: 0 }) }
  }, [])
  useEffect(() => {
    refresh()
    const timer = window.setInterval(refresh, 20000)
    window.addEventListener('focus', refresh)
    window.addEventListener('campus-complaints-read', refresh)
    window.addEventListener('campus-complaints-changed', refresh)
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); window.removeEventListener('campus-complaints-read', refresh); window.removeEventListener('campus-complaints-changed', refresh) }
  }, [refresh])
  return state
}

export function ComplaintHeaderControl({ state }) {
  const navigate = useNavigate()
  if (!state.enabled) return null
  return <button type="button" onClick={() => navigate('/campus/complaints?unread=1')}
    title={`Complaints: ${state.unreadCount} unread, ${state.openCount || 0} active`}
    aria-label={`Complaints, ${state.unreadCount} unread`}
    className={`relative flex items-center justify-center rounded-lg border p-2 transition sm:px-2.5 sm:py-1.5 ${state.unreadCount > 0 ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}>
    <MessageSquareWarning size={16} strokeWidth={2.25} />
    {state.unreadCount > 0 && <span className="absolute -right-1.5 -top-1.5 grid h-[1.1rem] min-w-[1.1rem] place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white ring-2 ring-white">{state.unreadCount > 99 ? '99+' : state.unreadCount}</span>}
  </button>
}

export function ComplaintSettingsPanel() {
  const [settings, setSettings] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => api.get('/api/campus/complaints/settings').then(r => { setSettings(complaintData(r)); setError('') }).catch(e => setError(complaintError(e)))
  useEffect(() => { load() }, [])
  const toggle = async () => {
    if (settings.enabled && settings.activeCount > 0 && !window.confirm(`There are ${settings.activeCount} active complaints. Disabling hides complaints and their notifications in the app and portal. Records are retained. Continue?`)) return
    setBusy(true)
    try {
      setSettings(complaintData(await api.post('/api/campus/complaints/settings', { enabled: !settings.enabled })))
      setError(''); complaintChanged()
    } catch (e) { setError(complaintError(e)) } finally { setBusy(false) }
  }
  return <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
    <h2 className="text-lg font-semibold">Parent app complaints</h2>
    <p className="text-sm text-slate-600">Allow parents to submit and follow up on text complaints for this campus. This is off by default. Each child may have one active complaint, including a resolution awaiting confirmation.</p>
    {error && <p role="alert" className="text-rose-700">{error} <button onClick={load} className="underline">Retry</button></p>}
    {settings && <><label className="flex items-center gap-3 font-medium"><input type="checkbox" checked={settings.enabled} disabled={busy} onChange={toggle} className="h-5 w-5 accent-indigo-600" />Show Complaints in parents app and campus portal</label>
    <p className="text-sm text-slate-500">{settings.activeCount} active complaints. Disabling preserves the complete history; re-enabling restores access.</p>
    <p className="text-sm text-slate-500">Grant staff “View Parent Complaints” and “Manage Parent Complaints” in user rights. Portal alerts appear live while the portal is connected.</p></>}
  </section>
}
