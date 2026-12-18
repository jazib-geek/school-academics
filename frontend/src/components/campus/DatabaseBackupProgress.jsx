import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, CheckCircle2, CloudUpload, Database, Loader2, Lock, Maximize2, ShieldCheck } from 'lucide-react'

const steps = [
  { label: 'Prepare backup', detail: 'Waiting for the server to start safely', icon: Database },
  { label: 'Export campus data', detail: 'Creating a complete database export', icon: Database },
  { label: 'Encrypt the backup', detail: 'Protecting your data before upload', icon: Lock },
  { label: 'Upload and verify', detail: 'Checking the new file before replacing the previous backup', icon: CloudUpload },
]

export default function DatabaseBackupProgress({ progress, minimized = false, onMinimize, onExpand, onClose, onRetry, canRetry }) {
  const dialog = useRef(null)
  const previousBounds = useRef(null)
  const [elapsed, setElapsed] = useState(0)
  const busy = ['requesting', 'Pending', 'Running'].includes(progress.status)
  const success = progress.status === 'Succeeded'
  const delayed = busy && elapsed >= 90
  const current = progress.status === 'Pending' || progress.status === 'requesting' ? 0
    : ({ export: 1, encryption: 2, 'upload verification': 3 }[progress.stage] ?? 0)

  useEffect(() => {
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - progress.startedAt) / 1000)))
    tick()
    if (!busy) return
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [progress.startedAt, busy])

  useEffect(() => {
    if (minimized) return
    const previousFocus = document.activeElement
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog.current?.focus()
    const trap = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); return }
      if (event.key !== 'Tab') return
      const buttons = [...(dialog.current?.querySelectorAll('button:not(:disabled)') || [])]
      if (!buttons.length) { event.preventDefault(); dialog.current?.focus(); return }
      const first = buttons[0], last = buttons[buttons.length - 1]
      if (event.shiftKey && (!buttons.includes(document.activeElement) || document.activeElement === first)) {
        event.preventDefault(); last.focus()
      } else if (!event.shiftKey && (!buttons.includes(document.activeElement) || document.activeElement === last)) {
        event.preventDefault(); first.focus()
      }
    }
    document.addEventListener('keydown', trap, true)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', trap, true)
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [minimized])

  const switchMode = (callback) => {
    previousBounds.current = dialog.current?.getBoundingClientRect()
    callback?.()
  }

  useLayoutEffect(() => {
    const card = dialog.current
    if (!card) return
    const next = card.getBoundingClientRect()
    const previous = previousBounds.current
    previousBounds.current = next
    if (!previous || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const animation = card.animate([
      { transformOrigin: 'top left', transform: `translate(${previous.left - next.left}px, ${previous.top - next.top}px) scale(${previous.width / next.width}, ${previous.height / next.height})`, opacity: 0.8 },
      { transformOrigin: 'top left', transform: 'none', opacity: 1 },
    ], { duration: 460, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
    return () => animation.cancel()
  }, [minimized])

  if (minimized) return createPortal(<div ref={dialog} role="region" aria-label="Campus database backup"
    className={`no-print fixed right-4 top-20 z-[10000] w-[min(24rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border bg-white shadow-xl shadow-slate-900/15 sm:top-4 ${busy ? 'border-indigo-200' : success ? 'border-emerald-200' : 'border-amber-200'}`}>
    <div className="flex items-start gap-3 p-4">
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${busy ? 'bg-indigo-50 text-indigo-600' : success ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600'}`}>
        {busy ? <Loader2 size={22} className="motion-safe:animate-spin" /> : success ? <CheckCircle2 size={22} /> : <AlertTriangle size={22} />}
      </div>
      <div className="min-w-0 flex-1" aria-live="polite" aria-atomic="true">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{progress.campus?.toUpperCase()} · Database backup</p>
        <h2 className="mt-1 text-sm font-semibold text-slate-900">{busy ? 'Backing up your data' : success ? 'Backup completed' : 'Backup needs attention'}</h2>
        <p className={`mt-1 text-xs leading-5 ${progress.connectionError && busy ? 'text-amber-700' : 'text-slate-500'}`}>
          {busy ? progress.connectionError ? 'Connection interrupted. Reconnecting…' : steps[current].label
            : success ? 'Latest backup saved and verified.' : progress.message || 'Backup could not finish. Please retry.'}
        </p>
      </div>
      <button type="button" onClick={() => switchMode(onExpand)} aria-label="Expand backup details" title="Expand backup details" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><Maximize2 size={15} /></button>
    </div>
    <div className="flex items-center justify-between gap-2 px-4 pb-3 text-xs text-slate-400">
      <span>{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')} elapsed</span>
      {busy ? <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-indigo-500 motion-safe:animate-pulse" />You can keep working</span>
        : <div className="flex gap-3">{!success && canRetry && <button type="button" onClick={onRetry} className="font-semibold text-indigo-600 hover:text-indigo-800">Retry backup</button>}<button type="button" onClick={onClose} className="font-semibold text-slate-600 hover:text-slate-900">{success ? 'Done' : 'Close'}</button></div>}
    </div>
    <div className={`h-1 ${success ? 'bg-emerald-400' : busy ? 'bg-indigo-100' : 'bg-amber-300'}`}>{busy && <div className="h-full w-full origin-left bg-indigo-500 motion-safe:animate-pulse" />}</div>
  </div>, document.body)

  return createPortal(<div className="no-print fixed inset-0 z-[10000] flex items-center justify-center overflow-y-auto bg-slate-950/60 p-4 backdrop-blur-sm">
    <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="backup-progress-title" aria-describedby="backup-progress-description" tabIndex={-1}
      className="my-auto w-full max-w-lg overflow-hidden rounded-3xl bg-white shadow-2xl outline-none">
      <div className={`px-7 pb-6 pt-8 text-center ${success ? 'bg-emerald-50' : busy ? 'bg-indigo-50' : 'bg-amber-50'}`}>
        <div className={`relative mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-2xl ${success ? 'bg-emerald-100 text-emerald-600' : busy ? 'bg-indigo-100 text-indigo-600' : 'bg-amber-100 text-amber-600'}`}>
          {busy ? <><span className="absolute inset-0 rounded-2xl border-2 border-indigo-300 motion-safe:animate-ping motion-reduce:hidden" /><ShieldCheck size={36} /><Loader2 size={22} className="absolute -bottom-2 -right-2 rounded-full bg-white motion-safe:animate-spin" /></>
            : success ? <CheckCircle2 size={40} /> : <AlertTriangle size={40} />}
        </div>
        <h2 id="backup-progress-title" className="text-2xl font-bold text-slate-900">{busy ? 'Backing up campus data' : success ? 'Backup completed' : 'Backup needs attention'}</h2>
        <p id="backup-progress-description" className="mt-2 text-sm leading-6 text-slate-600">
          {busy ? 'Please wait while we securely save your latest data. This usually takes about a minute.'
            : success ? 'Your latest encrypted backup is saved and verified. It has replaced the previous backup.'
              : progress.message || 'The backup could not be completed. You can retry without closing the day again.'}
        </p>
      </div>
      <div className="space-y-4 px-7 py-6" aria-live="polite" aria-atomic="true">
        {steps.map(({ label, detail, icon: Icon }, index) => {
          const done = success || index < current
          const active = busy && index === current
          return <div key={label} className={`flex items-center gap-3 rounded-xl p-3 ${active ? 'bg-indigo-50 ring-1 ring-indigo-100' : ''}`}>
            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${done ? 'bg-emerald-100 text-emerald-600' : active ? 'bg-indigo-100 text-indigo-600' : 'bg-slate-100 text-slate-400'}`}>
              {done ? <CheckCircle2 size={20} /> : active ? <Loader2 size={20} className="motion-safe:animate-spin" /> : <Icon size={20} />}
            </div>
            <div><p className={`text-sm font-semibold ${active ? 'text-indigo-900' : 'text-slate-700'}`}>{label}{active && <span className="sr-only"> — in progress</span>}{done && <span className="sr-only"> — completed</span>}</p>
              {(active || success) && <p className="mt-0.5 text-xs leading-5 text-slate-500">{detail}</p>}</div>
          </div>
        })}
        {busy && <div className="pt-1 text-center text-xs text-slate-500"><span role="timer">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</span> elapsed · Please keep this page open</div>}
        {progress.connectionError && busy && <p role="status" className="text-center text-sm text-amber-700">Connection interrupted. Checking backup status again…</p>}
        {delayed && <p className="text-center text-sm text-slate-600">This is taking longer than usual. You may continue in the background and check the status here.</p>}
        {(!busy || delayed) && <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
          {!busy && !success && canRetry && <button type="button" onClick={onRetry} className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700">Retry backup</button>}
          <button type="button" onClick={busy ? () => switchMode(onMinimize) : onClose} className={`rounded-xl px-5 py-2.5 text-sm font-semibold ${success ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>{busy ? 'Continue in background' : success ? 'Done' : 'Close'}</button>
        </div>}
      </div>
    </div>
  </div>, document.body)
}
