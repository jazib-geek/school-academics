import { useEffect } from 'react'
import { AlertTriangle, CheckCircle2, Clock3, CloudUpload, Loader2, ShieldCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useDatabaseBackup } from '../../contexts/DatabaseBackupContext'

const timeLabel = (value) => value ? new Date(value).toLocaleString('en-PK', { timeZone: 'Asia/Karachi' }) : 'Not yet backed up'
const shortTime = (value) => new Date(value).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })

function useBackupStatus(refreshKey) {
  const context = useDatabaseBackup()
  const { load, registerPanel } = context
  useEffect(() => registerPanel(), [registerPanel])
  useEffect(() => { load() }, [load, refreshKey])
  return context
}

export function DatabaseBackupSummary({ refreshKey }) {
  const { data, error } = useBackupStatus(refreshKey)
  const backup = data?.backup
  if (!backup?.eligible) return null
  const busy = backup.status === 'Running' || (backup.status === 'Pending' && (backup.enabled || !backup.closingDate))
  const attention = !!error || backup.status === 'Failed'
  const Icon = busy ? Loader2 : attention ? AlertTriangle : backup.lastSucceededAtUtc ? ShieldCheck : Clock3
  const content = <><Icon size={14} className={busy ? 'motion-safe:animate-spin' : ''} /><span>Last backup</span>
    {backup.lastSucceededAtUtc && <span className="font-medium text-slate-700">{shortTime(backup.lastSucceededAtUtc)} <span className="font-normal text-slate-400">PKT</span></span>}
    {!backup.lastSucceededAtUtc && !busy && !attention && <span className="text-slate-400">Not taken yet</span>}
    {busy && <span className="font-medium text-indigo-600">· {backup.status === 'Pending' ? 'Backup queued' : 'Backing up'}</span>}
    {attention && <span className="font-medium text-amber-700">· Needs attention</span>}</>
  const classes = `inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-2.5 py-1.5 text-xs ${attention ? 'bg-amber-50 text-amber-700' : busy ? 'bg-indigo-50 text-indigo-600' : 'bg-slate-50 text-slate-500'}`
  const title = `${backup.lastSucceededAtUtc ? `Last verified backup: ${timeLabel(backup.lastSucceededAtUtc)} (Pakistan time). ` : ''}${data.canManage ? 'Open database backup settings.' : ''}`
  return <div className="no-print mt-2">{data.canManage ? <Link to="/campus/settings/profile?section=backups" title={title} className={`${classes} transition hover:bg-indigo-50 hover:text-indigo-700`}>{content}</Link>
    : <span title={title} className={classes}>{content}</span>}</div>
}

export default function DatabaseBackupPanel({ settings = false, refreshKey }) {
  const { data, error, saving, update } = useBackupStatus(refreshKey)
  if (!data && !error) return null
  const backup = data?.backup
  const busy = ['Pending', 'Running'].includes(backup?.status) && (backup?.enabled || !backup?.closingDate || backup?.status === 'Running')
  return <section className="no-print rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
    <h2 className="flex items-center gap-2 font-semibold text-slate-800"><ShieldCheck size={20} className="text-indigo-600" />Database backup</h2>
    <p className="mt-1 text-sm text-slate-500">Manage automatic backups and save a fresh copy of this campus whenever you need one.</p>
    {backup && !backup.eligible ? <p className="mt-2 text-sm text-slate-500">Automatic database backup is available for approved Azure campuses only. It is off for this campus.</p> : backup && <>
      {settings && data.canManage ? <label className="mt-3 flex items-center gap-3 text-sm text-slate-700">
        <input type="checkbox" checked={backup.enabled} disabled={saving} onChange={(e) => update('settings', { enabled: e.target.checked })} />
        Automatically back up this campus after Day Closing
      </label> : <p className="mt-2 text-sm text-slate-700">Backup after Day Closing: <strong>{backup.enabled ? 'On' : 'Off'}</strong></p>}
      <div className={`mt-5 flex items-start gap-3 rounded-xl border p-4 ${backup.lastSucceededAtUtc ? 'border-emerald-100 bg-emerald-50/60' : 'border-slate-200 bg-slate-50'}`}>
        {backup.lastSucceededAtUtc ? <CheckCircle2 size={22} className="mt-0.5 shrink-0 text-emerald-600" /> : <Clock3 size={22} className="mt-0.5 shrink-0 text-slate-400" />}
        <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Last verified backup</p><p className="mt-1 font-semibold text-slate-800">{timeLabel(backup.lastSucceededAtUtc)}</p><p className="mt-1 text-xs text-slate-500">{backup.lastSucceededAtUtc ? 'Pakistan time · Encrypted and verified in private storage' : 'Your first successful backup will appear here.'}</p></div>
      </div>
      {!backup.workerReady && <p className="mt-2 text-sm text-amber-800">Server backup setup is not active yet. Backup requests will wait until setup is completed.</p>}
      {backup.status && <p className="mt-2 text-sm text-slate-700">{backup.closingDate ? `Closing ${backup.closingDate}` : 'Manual backup'}: <strong>{backup.status}</strong></p>}
      {backup.status === 'Running' && <p className="mt-1 text-sm text-slate-500">This campus may pause briefly while data is exported.</p>}
      {backup.lastError && <p role="alert" className="mt-2 text-sm text-red-700">{backup.lastError}</p>}
      {data.canManage && <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={saving || busy || !backup.workerReady} onClick={() => update('request', {})} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"><CloudUpload size={17} />Back up now</button>
        {backup.status === 'Failed' && <button type="button" disabled={saving || (backup.closingDate && !backup.enabled) || !backup.workerReady} onClick={() => update('retry', {})} className="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-50">Retry backup</button>}
      </div>}
      {data.canManage && <p className="mt-2 text-xs text-slate-500">Back up now works without Day Closing and replaces the previous backup after verification.</p>}
      {settings && <p className="mt-3 text-xs text-slate-500">Only the latest verified encrypted export is kept in private backup storage. Azure recovery backups continue separately.</p>}
    </>}
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
  </section>
}
