import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { BookOpenCheck, Loader2, Pencil, Search, X } from 'lucide-react'
import CampusShell from '../../../components/campus/CampusShell'
import { FILTER_INPUT_AUTOCOMPLETE_PROPS } from '../../../utils/filterInputProps'
import { sortClassesByCustomOrder } from '../../../services/classSort'
import { sortSubjectsByCustomOrder } from '../../../services/subjectSort'
import { getClassSubjects, getSubjects, saveClassSubjects } from '../../../services/subjectService'

const getId = (item, ...keys) => {
  for (const key of keys) {
    const value = Number(item?.[key])
    if (Number.isFinite(value) && value > 0) return value
  }
  return 0
}

const getText = (item, ...keys) => {
  for (const key of keys) {
    const value = item?.[key]
    if (value != null && `${value}`.trim() !== '') return `${value}`
  }
  return ''
}

const getSubjectShortName = (item) =>
  getText(item, 'subjectShortName', 'SubjectShortName', 'shortName', 'ShortName') ||
  getText(item, 'subjectName', 'SubjectName')

function ManageSubjectsDialog({ classRow, subjects, saving, onClose, onSave }) {
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [filter, setFilter] = useState('')

  useEffect(() => {
    const next = new Set((classRow?.subjects || []).map((item) => getId(item, 'id', 'ID')))
    setSelectedIds(next)
    setFilter('')
  }, [classRow])

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, saving])

  const subjectItems = useMemo(
    () =>
      sortSubjectsByCustomOrder(
        subjects.map((item) => ({
          id: getId(item, 'id', 'ID'),
          subjectName: getText(item, 'subjectName', 'SubjectName'),
          shortName: getSubjectShortName(item),
        })),
        'subjectName',
      ).filter((item) => item.id > 0 && item.subjectName),
    [subjects],
  )

  const visibleSubjects = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    if (!needle) return subjectItems
    return subjectItems.filter(
      (item) =>
        item.subjectName.toLowerCase().includes(needle) || item.shortName.toLowerCase().includes(needle),
    )
  }, [filter, subjectItems])

  if (!classRow) return null

  const className = getText(classRow, 'className', 'ClassName') || 'Class'

  const toggle = (subjectId) => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(subjectId)) next.delete(subjectId)
      else next.add(subjectId)
      return next
    })
  }

  const submit = (event) => {
    event.preventDefault()
    onSave(classRow, [...selectedIds])
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/45 px-4 py-6">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-lg bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-slate-900">{className}</h2>
            <p className="mt-1 text-sm text-slate-500">
              {selectedIds.size} subject{selectedIds.size === 1 ? '' : 's'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-50"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
            <p className="text-sm font-semibold text-slate-900">Subjects</p>
            <div className="flex items-center gap-3">
              <div className="relative w-56 max-w-[60vw]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  name="filterClassSubjectPicker"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  placeholder="Search subject"
                  className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-2 text-xs outline-none transition focus:border-[var(--campus-primary)] focus:ring-4 focus:ring-[#405189]/10"
                  {...FILTER_INPUT_AUTOCOMPLETE_PROPS}
                />
              </div>
              <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                {selectedIds.size} selected
              </span>
            </div>
          </div>

          <div className="max-h-[56vh] overflow-y-auto p-4">
            {visibleSubjects.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-500">
                No subjects found.
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {visibleSubjects.map((subject) => {
                  const selected = selectedIds.has(subject.id)
                  return (
                    <button
                      key={subject.id}
                      type="button"
                      title={subject.subjectName}
                      onClick={() => toggle(subject.id)}
                      className={`rounded-full border px-4 py-2 text-sm font-semibold transition ${
                        selected
                          ? 'border-emerald-300 bg-emerald-100 text-emerald-800 shadow-sm'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-200 hover:bg-indigo-50'
                      }`}
                    >
                      {subject.shortName || subject.subjectName}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-slate-200 px-5 py-4 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--campus-primary)] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#344476] disabled:opacity-70"
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Pencil size={16} />}
              Save changes
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default function CampusSubjectsByClassPage() {
  const [rows, setRows] = useState([])
  const [subjects, setSubjects] = useState([])
  const [search, setSearch] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [selectedClass, setSelectedClass] = useState(null)
  const [isSaving, setIsSaving] = useState(false)

  const loadData = async () => {
    const [classRows, subjectRows] = await Promise.all([getClassSubjects(), getSubjects()])
    setRows(Array.isArray(classRows) ? classRows : [])
    setSubjects(Array.isArray(subjectRows) ? subjectRows : [])
  }

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      setIsLoading(true)
      try {
        const [classRows, subjectRows] = await Promise.all([getClassSubjects(), getSubjects()])
        if (cancelled) return
        setRows(Array.isArray(classRows) ? classRows : [])
        setSubjects(Array.isArray(subjectRows) ? subjectRows : [])
      } catch (error) {
        if (!cancelled) toast.error(error?.response?.data?.message || 'Could not load subjects.')
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    run()
    return () => {
      cancelled = true
    }
  }, [])

  const classRows = useMemo(() => {
    const sorted = sortClassesByCustomOrder(rows, 'className').map((row) => ({
      ...row,
      subjects: sortSubjectsByCustomOrder(row.subjects || row.Subjects || [], 'subjectName'),
    }))
    const needle = search.trim().toLowerCase()
    if (!needle) return sorted
    return sorted.filter((row) => {
      const className = getText(row, 'className', 'ClassName').toLowerCase()
      if (className.includes(needle)) return true
      return (row.subjects || []).some((subject) =>
        getText(subject, 'subjectName', 'SubjectName').toLowerCase().includes(needle),
      )
    })
  }, [rows, search])

  const save = async (classRow, subjectIds) => {
    const classId = getId(classRow, 'classId', 'ClassId', 'id', 'ID')
    const toastId = `class-subjects-${classId}`
    setIsSaving(true)
    toast.loading('Saving subjects...', { id: toastId })
    try {
      await saveClassSubjects(classId, subjectIds)
      await loadData()
      setSelectedClass(null)
      toast.success('Subjects saved.', { id: toastId })
    } catch (error) {
      toast.error(error?.response?.data?.message || 'Could not save subjects.', { id: toastId })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <CampusShell headerContext="Subjects by Class">
      <div className="min-h-screen bg-slate-100 p-4 pt-[4.25rem] md:p-6 md:pt-[4.5rem]">
        <div className="mx-auto max-w-7xl space-y-4">
          <section className="rounded-2xl bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--campus-primary)] text-white">
                  <BookOpenCheck size={18} />
                </div>
                <div>
                  <h1 className="text-2xl font-bold text-slate-800">Subjects by Class</h1>
                  <p className="text-sm text-slate-500">Choose the subjects taught in each class.</p>
                </div>
              </div>
              <div className="relative w-full sm:w-80">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  name="filterSubjectsByClass"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search class or subject"
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-800 outline-none transition focus:border-[var(--campus-primary)] focus:ring-2 focus:ring-indigo-100"
                  {...FILTER_INPUT_AUTOCOMPLETE_PROPS}
                />
              </div>
            </div>
          </section>

          <section className="overflow-hidden rounded-2xl bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-[13px] leading-snug">
                <thead>
                  <tr>
                    <th className="w-[22%] px-3 py-2 font-medium">Class Name</th>
                    <th className="px-3 py-2 font-medium">Subjects</th>
                    <th className="w-32 px-3 py-2 text-right font-medium">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {isLoading ? (
                    <tr>
                      <td colSpan={3} className="px-3 py-8 text-center text-slate-500">
                        <span className="inline-flex items-center gap-2">
                          <Loader2 size={16} className="animate-spin text-[var(--campus-primary)]" />
                          Loading classes...
                        </span>
                      </td>
                    </tr>
                  ) : classRows.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-3 py-8 text-center text-slate-500">
                        No classes found.
                      </td>
                    </tr>
                  ) : (
                    classRows.map((row) => {
                      const classId = getId(row, 'classId', 'ClassId', 'id', 'ID')
                      const className = getText(row, 'className', 'ClassName') || `Class ${classId}`
                      const assigned = row.subjects || []
                      return (
                        <tr key={classId} className="hover:bg-slate-50">
                          <td className="px-3 py-1.5 font-semibold text-slate-900">{className}</td>
                          <td className="px-3 py-1.5">
                            {assigned.length === 0 ? (
                              <span className="inline-flex rounded-md bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700">
                                No subjects defined
                              </span>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {assigned.map((subject) => {
                                  const subjectId = getId(subject, 'id', 'ID')
                                  const name = getText(subject, 'subjectName', 'SubjectName')
                                  return (
                                    <span
                                      key={subjectId || name}
                                      className="inline-flex rounded-md bg-cyan-50 px-2 py-0.5 text-xs font-medium text-cyan-800"
                                    >
                                      {name}
                                    </span>
                                  )
                                })}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() => setSelectedClass(row)}
                              className="inline-flex items-center gap-2 rounded-lg border border-indigo-100 px-3 py-2 text-xs font-semibold text-[var(--campus-primary)] transition hover:bg-indigo-50"
                              aria-label={`Manage subjects for ${className}`}
                            >
                              <Pencil size={14} />
                              Manage
                            </button>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>

      {selectedClass ? (
        <ManageSubjectsDialog
          classRow={selectedClass}
          subjects={subjects}
          saving={isSaving}
          onClose={() => {
            if (!isSaving) setSelectedClass(null)
          }}
          onSave={save}
        />
      ) : null}
    </CampusShell>
  )
}
