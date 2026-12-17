import api from './api'

export const COMPLAINT_SESSION_KEY = 'campusComplaintSession'
export const COMPLAINT_SESSION_EVENT = 'campus-complaint-session-changed'
const identity = () => ({ token: localStorage.getItem('token'), campus: localStorage.getItem('campus'), username: localStorage.getItem('username') })
const sameIdentity = (a, b) => a.token === b.token && a.campus === b.campus && a.username === b.username
const canView = () => {
  if (localStorage.getItem('campusIsSuperAdmin') === '1') return true
  try { return JSON.parse(localStorage.getItem('campusPermissions') || '[]').some(code => ['view_parent_complaints','manage_parent_complaints'].includes(String(code).toLowerCase())) } catch { return false }
}
const notify = () => window.dispatchEvent(new Event(COMPLAINT_SESSION_EVENT))
let pending = null
let sessionVersion = 0

export function getComplaintSession() {
  const current = identity()
  if (!current.token || !canView()) return null
  try {
    const saved = JSON.parse(localStorage.getItem(COMPLAINT_SESSION_KEY) || 'null')
    return saved && saved.campus === current.campus && saved.username === current.username && typeof saved.enabled === 'boolean' ? saved : null
  } catch { return null }
}

export function clearComplaintSession() {
  sessionVersion++
  pending = null
  localStorage.removeItem(COMPLAINT_SESSION_KEY)
  notify()
}

export function setComplaintAvailability(value) {
  const current = identity()
  if (!current.token) return
  const previous = getComplaintSession()
  const enabled = value.enabled === true && canView()
  const saved = { unreadCount: 0, openCount: 0, ...previous, campus: current.campus, username: current.username,
    enabled, canManage: value.canManage ?? previous?.canManage ?? false,
    ...(!enabled ? { unreadCount: 0, openCount: 0 } : {}) }
  localStorage.setItem(COMPLAINT_SESSION_KEY, JSON.stringify(saved))
  notify()
}

export function setComplaintSummary(value) {
  const saved = getComplaintSession()
  if (!saved?.enabled) return
  localStorage.setItem(COMPLAINT_SESSION_KEY, JSON.stringify({ ...saved, unreadCount: value.unreadCount || 0, openCount: value.openCount || 0 }))
  notify()
}

// Login, campus switch and impersonation preload this before navigation.
// An existing pre-update session gets one bootstrap fetch, shared across mounts.
export function ensureComplaintSession() {
  const current = identity()
  const version = sessionVersion
  const saved = getComplaintSession()
  if (!current.token || !canView()) return Promise.resolve(null)
  if (saved) return Promise.resolve(saved)
  if (pending && sameIdentity(pending.identity, current)) return pending.promise
  const promise = (async () => {
    let availability = { enabled: false, canManage: false }
    try {
      const response = await api.get('/api/campus/complaints/availability', { timeout: 5000 })
      availability = response.data?.data ?? response.data
    } catch { /* Optional feature failure must not reject an otherwise valid login. */ }
    if (version !== sessionVersion || !sameIdentity(identity(), current)) return null
    const updated = getComplaintSession()
    if (updated) return updated
    setComplaintAvailability(availability)
    return getComplaintSession()
  })().finally(() => { if (pending?.promise === promise) pending = null })
  pending = { identity: current, promise }
  return promise
}

export const isComplaintSessionCurrent = (current) => sameIdentity(identity(), current)
export const getComplaintSessionIdentity = identity
