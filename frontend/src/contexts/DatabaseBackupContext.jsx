import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import api from '../services/api'
import DatabaseBackupProgress from '../components/campus/DatabaseBackupProgress'

const BackupContext = createContext(null)
const base = '/api/campus/database-backup'

export function DatabaseBackupProvider({ children }) {
  const location = useLocation()
  const token = localStorage.getItem('token') || ''
  const campus = localStorage.getItem('campus') || ''
  const identity = token && campus && !/^\/(login|employee|academics|parents)(\/|$)/.test(location.pathname) ? `${campus}|${token}` : ''
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [progress, setProgress] = useState(null)
  const [minimized, setMinimized] = useState(false)
  const [panels, setPanels] = useState(0)
  const dismissedJob = useRef(null)
  const requestVersion = useRef(0)
  const loading = useRef(false)
  const denied = useRef(false)
  const session = useRef(null)

  useEffect(() => {
    if (session.current === identity) return
    session.current = identity
    requestVersion.current++
    denied.current = false
    dismissedJob.current = null
    setData(null); setError(''); setProgress(null); setMinimized(false); setSaving(false)
  }, [identity])

  const acceptSnapshot = useCallback((snapshot, fromRequest = false) => {
    setData(snapshot)
    const backup = snapshot.backup
    const busy = backup.workerReady && (backup.status === 'Running' || (backup.status === 'Pending' && (backup.enabled || !backup.closingDate)))
    setProgress((previous) => {
      if (busy && backup.jobId !== dismissedJob.current) return {
        campus: snapshot.campus, jobId: backup.jobId,
        startedAt: previous?.jobId === backup.jobId ? previous.startedAt : Date.now(),
        status: backup.status, stage: backup.stage,
      }
      if (previous && (previous.jobId === backup.jobId || fromRequest) && ['Succeeded', 'Failed'].includes(backup.status))
        return { ...previous, jobId: backup.jobId, status: backup.status, stage: backup.stage, message: backup.lastError, connectionError: false }
      return previous
    })
  }, [])

  const load = useCallback(async () => {
    if (!identity || denied.current || loading.current) return
    loading.current = true
    const version = ++requestVersion.current
    const requestedCampus = localStorage.getItem('campus') || ''
    try {
      const response = await api.get(base)
      if (version !== requestVersion.current || session.current !== identity || requestedCampus !== (localStorage.getItem('campus') || '')) return
      acceptSnapshot(response.data.data); setError('')
    } catch (e) {
      if (version !== requestVersion.current || session.current !== identity) return
      if ([401, 403].includes(e.response?.status)) {
        denied.current = true; setData(null); setProgress(null)
        setError(e.response.status === 403 ? 'You do not have permission to view database backup settings.' : '')
        return
      }
      setError('Backup status is unavailable. Checking again shortly.')
      setProgress((previous) => previous ? { ...previous, connectionError: true } : previous)
    } finally { loading.current = false }
  }, [identity, acceptSnapshot])

  const hasProgress = !!progress
  useEffect(() => {
    load()
    if (!identity || (!panels && !hasProgress)) return
    const timer = setInterval(load, 2500)
    return () => clearInterval(timer)
  }, [load, identity, panels, hasProgress])

  const registerPanel = useCallback(() => {
    setPanels((count) => count + 1)
    return () => setPanels((count) => Math.max(0, count - 1))
  }, [])

  const update = async (path, body) => {
    if (!identity || data?.campus !== (localStorage.getItem('campus') || '')) { await load(); return }
    const requestedSession = identity
    setSaving(true)
    const starting = path === 'request' || path === 'retry'
    if (starting) {
      dismissedJob.current = null; setMinimized(false)
      setProgress({ campus: data.campus, jobId: null, startedAt: Date.now(), status: 'requesting' })
    }
    try {
      const response = await api.post(`${base}/${path}`, body)
      if (session.current !== requestedSession || data.campus !== (localStorage.getItem('campus') || '')) return
      requestVersion.current++
      acceptSnapshot({ ...data, backup: response.data.data }, starting); setError('')
    } catch (e) {
      if (session.current !== requestedSession) return
      const message = e.response?.data?.message || 'Could not update backup settings. Check the status before trying again.'
      setError(message)
      if (starting) setProgress((previous) => ({ ...previous, status: 'Failed', message }))
    } finally { if (session.current === requestedSession) setSaving(false) }
  }

  const close = () => {
    if (['requesting', 'Pending', 'Running'].includes(progress?.status)) return
    dismissedJob.current = progress?.jobId; setProgress(null); setMinimized(false)
  }
  const backup = data?.backup
  return <BackupContext.Provider value={{ data, error, saving, load, update, registerPanel }}>
    {children}
    {progress && <DatabaseBackupProgress progress={progress} minimized={minimized} onMinimize={() => setMinimized(true)} onExpand={() => setMinimized(false)} onClose={close}
      canRetry={data?.canManage && backup?.workerReady && !saving}
      onRetry={() => update(backup?.status === 'Failed' && (!backup.closingDate || backup.enabled) ? 'retry' : 'request', {})} />}
  </BackupContext.Provider>
}

export function useDatabaseBackup() {
  const context = useContext(BackupContext)
  if (!context) throw new Error('DatabaseBackupPanel requires DatabaseBackupProvider.')
  return context
}
