import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  FileDown,
  Info,
  SlidersHorizontal,
  ListChecks,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  Trophy,
} from 'lucide-react'
import Select from 'react-select'
import { getAppCampusOptions, getCampusLabel } from '../../../constants/branding'
import { sortClassesByCustomOrder } from '../../../services/classSort'
import {
  getInterBranchCampuses,
  getInterBranchClasses,
  getInterBranchExamTypes,
  getInterBranchSectionResults,
  getInterBranchStudents,
} from '../../../services/interBranchExamService'
import { downloadInterBranchExamPdf } from '../../../utils/interBranchExamPdf'

const MAX_CAMPUSES = 5
const MAX_EXAM_TYPES = 5
const DEFAULT_TOP_N = 3

const STEPS = [
  { id: 'campuses', label: 'Campuses' },
  { id: 'examTypes', label: 'Exam types' },
  { id: 'students', label: 'Students' },
  { id: 'report', label: 'Report' },
]

const selectStyles = {
  control: (base, state) => ({
    ...base,
    minHeight: 42,
    borderColor: state.isFocused ? '#6366f1' : '#e2e8f0',
    boxShadow: state.isFocused ? '0 0 0 1px #6366f1' : 'none',
    '&:hover': { borderColor: '#6366f1' },
  }),
  menu: (base) => ({ ...base, zIndex: 40 }),
  menuPortal: (base) => ({ ...base, zIndex: 60 }),
}

const NAV_PRIMARY =
  'inline-flex h-9 items-center gap-2 rounded-lg bg-[var(--campus-primary)] px-4 text-sm font-semibold text-white hover:bg-[#344477] disabled:opacity-60'
const NAV_SECONDARY =
  'inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60'

const menuPortalTarget = typeof document !== 'undefined' ? document.body : null

const defaultSortDir = (key) => (key === 'name' || key === 'campus' ? 'asc' : 'desc')

const normalizeName = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase()

const campusKeyEquals = (first, second) => normalizeName(first) === normalizeName(second)

function buildExamTypeGroups(campuses, campusTypes) {
  const groups = new Map()

  campuses.forEach((campus, campusIndex) => {
    const types = campusTypes.find((item) => campusKeyEquals(item.campus, campus))?.examTypes || []
    types.forEach((type, typeIndex) => {
      const key = normalizeName(type.name)
      if (!key) return
      let group = groups.get(key)
      if (!group) {
        group = { key, order: campusIndex * 1000 + typeIndex, perCampus: {} }
        groups.set(key, group)
      }
      if (!group.perCampus[campus]) group.perCampus[campus] = { id: Number(type.id), name: type.name }
    })
  })

  return [...groups.values()]
    .sort((first, second) => first.order - second.order)
    .map((group) => {
      const present = campuses.filter((campus) => group.perCampus[campus])
      const names = new Set(present.map((campus) => group.perCampus[campus].name))
      const status = present.length < campuses.length ? 'missing' : names.size === 1 ? 'exact' : 'close'
      return {
        ...group,
        status,
        displayName: group.perCampus[present[0]]?.name || group.key,
        missingCampuses: campuses.filter((campus) => !group.perCampus[campus]),
      }
    })
}

function pickStudentIds(entry, data) {
  if (entry.mode === 'manual') return entry.studentIds
  const ids = new Set()
  for (const exam of data?.exams || []) {
    for (const student of exam.students || []) {
      if (student.position > 0 && student.position <= entry.topN && student.percentage > 0) ids.add(student.regId)
    }
  }
  return [...ids]
}

function averagePercentage(values) {
  const present = values.filter((value) => value != null)
  if (!present.length) return null
  return Math.round(present.reduce((sum, value) => sum + value, 0) / present.length)
}

function PercentValue({ value }) {
  if (value == null) return '—'
  return (
    <>
      {value}
      <span className="exam-sheet-pct-sign">%</span>
    </>
  )
}

export default function InterBranchExamReport({ schoolName, logoSrc, onPrint }) {
  const [step, setStep] = useState('campuses')

  const [availableCampuses, setAvailableCampuses] = useState([])
  const [campusesLoading, setCampusesLoading] = useState(true)
  const [campusesError, setCampusesError] = useState('')
  const [selectedCampuses, setSelectedCampuses] = useState(() => {
    const current = localStorage.getItem('campus') || ''
    return current ? [current] : []
  })

  const [campusTypes, setCampusTypes] = useState([])
  const [typesLoading, setTypesLoading] = useState(false)
  const [typesError, setTypesError] = useState('')
  const [selectedTypeKeys, setSelectedTypeKeys] = useState([])
  const [closeConsent, setCloseConsent] = useState(() => new Set())

  const [entries, setEntries] = useState([])
  const [currentCampus, setCurrentCampus] = useState('')
  const [classesByCampus, setClassesByCampus] = useState({})
  const [studentsBySection, setStudentsBySection] = useState({})
  const [formSectionId, setFormSectionId] = useState('')
  const [formMode, setFormMode] = useState('manual')
  const [formTopN, setFormTopN] = useState(DEFAULT_TOP_N)
  const [formStudentIds, setFormStudentIds] = useState([])
  const [formSearch, setFormSearch] = useState('')
  const [formError, setFormError] = useState('')
  const [lookupLoading, setLookupLoading] = useState(false)

  const [markDrawingAsGrade, setMarkDrawingAsGrade] = useState(true)
  const [markStempAsGrade, setMarkStempAsGrade] = useState(true)
  const [results, setResults] = useState({})
  const [reportSearch, setReportSearch] = useState('')
  const [reportCampus, setReportCampus] = useState('')
  const [reportMinOverall, setReportMinOverall] = useState('')
  const [reportSort, setReportSort] = useState({ key: 'overall', dir: 'desc' })
  const [showReportFilters, setShowReportFilters] = useState(false)
  const [pdfBusy, setPdfBusy] = useState(false)
  const requestedRef = useRef(new Set())

  const flagsKey = `${!markDrawingAsGrade}|${!markStempAsGrade}`

  useEffect(() => {
    let cancelled = false
    getInterBranchCampuses()
      .then((keys) => {
        if (cancelled) return
        const options = getAppCampusOptions().filter((option) => keys.some((key) => campusKeyEquals(key, option.value)))
        setAvailableCampuses(options)
        setSelectedCampuses((prev) =>
          prev
            .map((campus) => options.find((option) => campusKeyEquals(option.value, campus))?.value)
            .filter(Boolean),
        )
      })
      .catch((err) => {
        if (!cancelled) setCampusesError(err?.response?.status === 403 ? 'You do not have access to this report.' : 'Unable to load campuses.')
      })
      .finally(() => {
        if (!cancelled) setCampusesLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const groups = useMemo(() => buildExamTypeGroups(selectedCampuses, campusTypes), [campusTypes, selectedCampuses])
  const selectedGroups = useMemo(
    () => groups.filter((group) => selectedTypeKeys.includes(group.key) && group.status !== 'missing'),
    [groups, selectedTypeKeys],
  )
  const unavailableCampuses = campusTypes.filter((item) => item.available === false).map((item) => item.campus)

  const loadExamTypes = async () => {
    setTypesLoading(true)
    setTypesError('')
    try {
      setCampusTypes(await getInterBranchExamTypes(selectedCampuses))
    } catch (err) {
      setCampusTypes([])
      setTypesError(err?.response?.data?.message || 'Unable to load exam types.')
    } finally {
      setTypesLoading(false)
    }
  }

  const resetEntries = () => {
    setEntries([])
    setResults({})
    requestedRef.current = new Set()
  }

  const toggleCampus = (campus) => {
    setSelectedCampuses((prev) => {
      if (prev.includes(campus)) return prev.filter((item) => item !== campus)
      if (prev.length >= MAX_CAMPUSES) return prev
      return [...prev, campus]
    })
    setCampusTypes([])
    setSelectedTypeKeys([])
    setCloseConsent(new Set())
    resetEntries()
  }

  const goToExamTypes = () => {
    setStep('examTypes')
    loadExamTypes()
  }

  const toggleExamType = (group) => {
    setSelectedTypeKeys((prev) => {
      if (prev.includes(group.key)) return prev.filter((key) => key !== group.key)
      if (prev.length >= MAX_EXAM_TYPES) return prev
      return [...prev, group.key]
    })
    resetEntries()
  }

  const toggleConsent = (group) => {
    const next = new Set(closeConsent)
    if (next.has(group.key)) {
      next.delete(group.key)
      if (selectedTypeKeys.includes(group.key)) {
        setSelectedTypeKeys(selectedTypeKeys.filter((key) => key !== group.key))
        resetEntries()
      }
    } else {
      next.add(group.key)
    }
    setCloseConsent(next)
  }

  const loadCampusForm = (campus, entryList = entries) => {
    const entry = entryList.find((item) => item.campus === campus)
    setCurrentCampus(campus)
    setFormSectionId(entry ? String(entry.sectionId) : '')
    setFormMode(entry?.mode || 'manual')
    setFormTopN(entry?.topN || DEFAULT_TOP_N)
    setFormStudentIds(entry?.mode === 'manual' ? entry.studentIds.map(String) : [])
    setFormSearch('')
    setFormError('')
  }

  const goToStudents = () => {
    setStep('students')
    const next = selectedCampuses.find((campus) => !entries.some((entry) => entry.campus === campus)) || selectedCampuses[0]
    loadCampusForm(next)
  }

  useEffect(() => {
    if (step !== 'students' || !currentCampus || classesByCampus[currentCampus]) return
    let cancelled = false
    setLookupLoading(true)
    getInterBranchClasses(currentCampus)
      .then((rows) => {
        if (!cancelled) setClassesByCampus((prev) => ({ ...prev, [currentCampus]: sortClassesByCustomOrder(rows) }))
      })
      .catch(() => {
        if (!cancelled) setFormError('Unable to load classes for this campus.')
      })
      .finally(() => {
        if (!cancelled) setLookupLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [classesByCampus, currentCampus, step])

  const sectionKey = `${currentCampus}|${formSectionId}`
  useEffect(() => {
    if (step !== 'students' || !formSectionId || studentsBySection[sectionKey]) return
    let cancelled = false
    setLookupLoading(true)
    getInterBranchStudents(currentCampus, Number(formSectionId))
      .then((rows) => {
        if (!cancelled) setStudentsBySection((prev) => ({ ...prev, [sectionKey]: rows }))
      })
      .catch(() => {
        if (!cancelled) setFormError('Unable to load students for this class.')
      })
      .finally(() => {
        if (!cancelled) setLookupLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [currentCampus, formSectionId, sectionKey, step, studentsBySection])

  useEffect(() => {
    const targets = entries.map((entry) => ({
      campus: entry.campus,
      sectionId: entry.sectionId,
      examTypeIds: entry.examTypeIds,
    }))
    if (step === 'students' && currentCampus && formSectionId) {
      targets.push({
        campus: currentCampus,
        sectionId: Number(formSectionId),
        examTypeIds: selectedGroups.map((group) => group.perCampus[currentCampus]?.id).filter(Boolean),
      })
    }
    targets.forEach((entry) => {
      const key = `${entry.campus}|${entry.sectionId}|${flagsKey}`
      if (requestedRef.current.has(key)) return
      requestedRef.current.add(key)
      setResults((prev) => ({ ...prev, [key]: { status: 'loading' } }))
      getInterBranchSectionResults({
        campus: entry.campus,
        sectionId: entry.sectionId,
        examTypeIds: entry.examTypeIds,
        includeDrawing: !markDrawingAsGrade,
        includeStemp: !markStempAsGrade,
      })
        .then((data) => setResults((prev) => ({ ...prev, [key]: { status: 'done', data } })))
        .catch(() => {
          requestedRef.current.delete(key)
          setResults((prev) => ({ ...prev, [key]: { status: 'error' } }))
        })
    })
  }, [currentCampus, entries, flagsKey, formSectionId, markDrawingAsGrade, markStempAsGrade, selectedGroups, step])

  const classOptions = useMemo(
    () =>
      (classesByCampus[currentCampus] || []).map((item) => ({
        value: String(item.id),
        label: item.className || `Class #${item.id}`,
      })),
    [classesByCampus, currentCampus],
  )

  const formResult = results[`${sectionKey}|${flagsKey}`]

  const studentOptions = useMemo(() => {
    const byId = new Map()
    for (const row of studentsBySection[sectionKey] || []) {
      byId.set(row.regId, { regId: row.regId, name: row.studentName || 'Student', percentages: {} })
    }
    for (const exam of formResult?.data?.exams || []) {
      for (const student of exam.students || []) {
        const row = byId.get(student.regId) || { regId: student.regId, name: student.studentName || 'Student', percentages: {} }
        row.percentages[exam.examTypeId] = student.percentage
        byId.set(student.regId, row)
      }
    }
    return [...byId.values()]
      .sort((first, second) => first.regId - second.regId)
      .map((row) => ({ ...row, value: String(row.regId) }))
  }, [formResult, sectionKey, studentsBySection])

  const filteredStudentOptions = useMemo(() => {
    const query = normalizeName(formSearch)
    if (!query) return studentOptions
    return studentOptions.filter(
      (option) => normalizeName(option.name).includes(query) || option.value.includes(query),
    )
  }, [formSearch, studentOptions])

  const topPreview = useMemo(() => {
    const topN = Math.trunc(Number(formTopN))
    if (formResult?.status !== 'done' || !topN || topN < 1) return []
    const ids = new Set(pickStudentIds({ mode: 'top', topN }, formResult.data))
    return studentOptions
      .filter((option) => ids.has(option.regId))
      .map((option) => ({
        ...option,
        overall: averagePercentage(
          selectedGroups.map((group) => option.percentages[group.perCampus[currentCampus]?.id] ?? null),
        ),
      }))
      .sort((first, second) => (second.overall ?? -1) - (first.overall ?? -1))
  }, [currentCampus, formResult, formTopN, selectedGroups, studentOptions])

  const toggleFormStudent = (value) => {
    setFormStudentIds((prev) => (prev.includes(value) ? prev.filter((id) => id !== value) : [...prev, value]))
    setFormError('')
  }

  const isFormDirty = () => {
    const entry = entries.find((item) => item.campus === currentCampus)
    if (!entry) return Boolean(formSectionId)
    if (String(entry.sectionId) !== formSectionId || entry.mode !== formMode) return true
    if (formMode === 'top') return entry.topN !== Math.trunc(Number(formTopN))
    const saved = entry.studentIds.map(String)
    return saved.length !== formStudentIds.length || saved.some((id) => !formStudentIds.includes(id))
  }

  const buildEntry = () => {
    if (!formSectionId) return { error: 'Select a class.' }
    const topN = Math.trunc(Number(formTopN))
    if (formMode === 'top' && (!topN || topN < 1 || topN > 50)) return { error: 'Enter a number from 1 to 50.' }
    if (formMode === 'manual' && formStudentIds.length === 0) return { error: 'Tick at least one student.' }

    const studentNames = {}
    studentOptions
      .filter((option) => formStudentIds.includes(option.value))
      .forEach((option) => {
        studentNames[Number(option.value)] = option.name
      })

    const entry = {
      campus: currentCampus,
      sectionId: Number(formSectionId),
      className: classOptions.find((option) => option.value === formSectionId)?.label || '',
      examTypeIds: selectedGroups.map((group) => group.perCampus[currentCampus].id),
      mode: formMode,
      topN,
      studentIds: formMode === 'manual' ? formStudentIds.map(Number) : [],
      studentNames,
    }

    const nextEntries = [...entries.filter((item) => item.campus !== currentCampus), entry].sort(
      (first, second) => selectedCampuses.indexOf(first.campus) - selectedCampuses.indexOf(second.campus),
    )
    return { entries: nextEntries }
  }

  const saveCampus = () => {
    const built = buildEntry()
    if (built.error) {
      setFormError(built.error)
      return
    }
    setEntries(built.entries)

    const nextCampus = selectedCampuses.find((campus) => !built.entries.some((item) => item.campus === campus))
    if (nextCampus) loadCampusForm(nextCampus, built.entries)
    else setFormError('')
  }

  const settleCurrentCampus = () => {
    if (!isFormDirty()) return entries
    const built = buildEntry()
    if (!built.error) {
      setEntries(built.entries)
      return built.entries
    }
    const label = getCampusLabel(currentCampus)
    const leave = window.confirm(`${label} is not finished yet: ${built.error}\n\nLeave without saving your changes?`)
    if (!leave) {
      setFormError(built.error)
      return null
    }
    return entries
  }

  const switchCampus = (campus) => {
    if (campus === currentCampus) return
    const nextEntries = settleCurrentCampus()
    if (nextEntries) loadCampusForm(campus, nextEntries)
  }

  const backToExamTypes = () => {
    if (settleCurrentCampus()) setStep('examTypes')
  }

  const finishReport = () => {
    const nextEntries = settleCurrentCampus()
    if (nextEntries) setStep('report')
  }

  const removeEntry = (campus) => {
    setEntries((prev) => prev.filter((entry) => entry.campus !== campus))
    if (campus === currentCampus) loadCampusForm(campus, entries.filter((entry) => entry.campus !== campus))
  }

  const reportResults = useMemo(
    () =>
      entries.map((entry) => ({
        entry,
        result: results[`${entry.campus}|${entry.sectionId}|${flagsKey}`],
      })),
    [entries, flagsKey, results],
  )
  const reportLoading = reportResults.some((item) => !item.result || item.result.status === 'loading')
  const reportFailed = reportResults.filter((item) => item.result?.status === 'error')
  const hasDrawing = reportResults.some((item) => item.result?.data?.hasDrawing)
  const hasStemp = reportResults.some((item) => item.result?.data?.hasStemp)

  const reportRows = useMemo(() => {
    const rows = []
    reportResults.forEach(({ entry, result }) => {
      if (result?.status !== 'done' || !result.data) return
      const examByTypeId = new Map((result.data.exams || []).map((exam) => [exam.examTypeId, exam]))
      pickStudentIds(entry, result.data).forEach((regId) => {
        let studentName = entry.studentNames?.[regId] || ''
        const percentages = selectedGroups.map((group) => {
          const exam = examByTypeId.get(group.perCampus[entry.campus]?.id)
          const row = exam?.students?.find((student) => student.regId === regId)
          if (row?.studentName) studentName = row.studentName
          return row ? row.percentage : null
        })
        rows.push({
          key: `${entry.campus}-${regId}`,
          campus: entry.campus,
          className: result.data.className || entry.className,
          regId,
          studentName: studentName || `Student ${regId}`,
          percentages,
          overall: averagePercentage(percentages),
        })
      })
    })
    return rows.sort(
      (first, second) =>
        (second.overall ?? -1) - (first.overall ?? -1) || first.studentName.localeCompare(second.studentName),
    )
  }, [reportResults, selectedGroups])

  const reportFiltered = Boolean(reportSearch.trim() || reportCampus || reportMinOverall)

  const visibleRows = useMemo(() => {
    const query = normalizeName(reportSearch)
    const minOverall = Number(reportMinOverall) || 0
    const examIndex = reportSort.key.startsWith('exam:')
      ? selectedGroups.findIndex((group) => `exam:${group.key}` === reportSort.key)
      : -1
    const sortValue = (row) => {
      if (reportSort.key === 'name') return row.studentName.toLowerCase()
      if (reportSort.key === 'campus') return getCampusLabel(row.campus).toLowerCase()
      if (examIndex >= 0) return row.percentages[examIndex]
      return row.overall
    }
    const direction = reportSort.dir === 'asc' ? 1 : -1

    return reportRows
      .filter((row) => !reportCampus || row.campus === reportCampus)
      .filter((row) => !minOverall || (row.overall ?? -1) >= minOverall)
      .filter((row) => !query || normalizeName(row.studentName).includes(query) || String(row.regId).includes(query))
      .sort((first, second) => {
        const a = sortValue(first)
        const b = sortValue(second)
        if (a == null && b == null) return 0
        if (a == null) return 1
        if (b == null) return -1
        if (a < b) return -direction
        if (a > b) return direction
        return (second.overall ?? -1) - (first.overall ?? -1)
      })
  }, [reportCampus, reportMinOverall, reportRows, reportSearch, reportSort, selectedGroups])

  const toggleReportSort = (key) =>
    setReportSort((prev) =>
      prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: defaultSortDir(key) },
    )

  const sortIndicator = (key) =>
    reportSort.key === key ? (reportSort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : null

  const stepIndex = STEPS.findIndex((item) => item.id === step)
  const allSaved = selectedCampuses.length > 0 && selectedCampuses.every((campus) => entries.some((entry) => entry.campus === campus))
  const currentEntry = entries.find((entry) => entry.campus === currentCampus) || null
  const formDirty = step === 'students' && isFormDirty()
  const nextUnsavedCampus = selectedCampuses.find(
    (campus) => campus !== currentCampus && !entries.some((entry) => entry.campus === campus),
  )
  const exactGroups = groups.filter((group) => group.status === 'exact')
  const closeGroups = groups.filter((group) => group.status === 'close')
  const missingGroups = groups.filter((group) => group.status === 'missing')
  const printedAt = new Date().toLocaleString('en-PK', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

  const renderExamTypeOption = (group, needsConsent) => {
    const checked = selectedTypeKeys.includes(group.key)
    const disabled = (needsConsent && !closeConsent.has(group.key)) || (!checked && selectedTypeKeys.length >= MAX_EXAM_TYPES)
    return (
      <label
        key={group.key}
        className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
          checked ? 'border-indigo-300 bg-indigo-50' : 'border-slate-200 bg-white'
        } ${disabled ? 'opacity-60' : 'cursor-pointer hover:border-indigo-300'}`}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={() => toggleExamType(group)}
          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[var(--campus-primary)] focus:ring-[var(--campus-primary)]"
        />
        <span className="font-semibold text-slate-800">{group.displayName}</span>
      </label>
    )
  }

  const stepCountLabel =
    step === 'campuses'
      ? `${selectedCampuses.length} of ${MAX_CAMPUSES} selected`
      : step === 'examTypes'
        ? `${selectedGroups.length} of ${MAX_EXAM_TYPES} selected`
        : step === 'students'
          ? `${entries.length} of ${selectedCampuses.length} campuses added`
          : step === 'report' && !reportLoading
            ? `${visibleRows.length} students`
            : ''

  const exportPdf = async () => {
    setPdfBusy(true)
    try {
      await downloadInterBranchExamPdf({
        schoolName,
        logoSrc,
        campusLabels: entries.map((entry) => getCampusLabel(entry.campus)),
        examColumns: selectedGroups.map((group) => group.displayName),
        rows: visibleRows.map((row) => ({ ...row, campusLabel: getCampusLabel(row.campus) })),
        printedAt,
      })
    } catch {
      window.alert('Could not create the PDF. Please try again.')
    } finally {
      setPdfBusy(false)
    }
  }

  const renderNav = (mobile) => {
    const primary = mobile ? `${NAV_PRIMARY} h-11 flex-1 justify-center` : NAV_PRIMARY
    const secondary = mobile ? `${NAV_SECONDARY} h-11 flex-1 justify-center` : NAV_SECONDARY
    const back = (onClick) => (
      <button type="button" onClick={onClick} className={mobile ? `${NAV_SECONDARY} h-11 w-11 shrink-0 justify-center px-0` : NAV_SECONDARY} aria-label="Back">
        <ArrowLeft size={15} />
        {mobile ? null : 'Back'}
      </button>
    )

    if (step === 'campuses') {
      return (
        <button type="button" disabled={selectedCampuses.length === 0} onClick={goToExamTypes} className={primary}>
          Next <ArrowRight size={15} />
        </button>
      )
    }

    if (step === 'examTypes') {
      return (
        <>
          {back(() => setStep('campuses'))}
          <button
            type="button"
            disabled={selectedGroups.length === 0 || typesLoading || unavailableCampuses.length > 0}
            onClick={goToStudents}
            className={primary}
          >
            Next <ArrowRight size={15} />
          </button>
        </>
      )
    }

    if (step === 'students') {
      return (
        <>
          {back(backToExamTypes)}
          {currentEntry ? (
            <button
              type="button"
              onClick={() => removeEntry(currentCampus)}
              aria-label="Remove campus"
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-white text-sm font-semibold text-rose-600 hover:bg-rose-50 ${
                mobile ? 'h-11 w-11 shrink-0' : 'h-9 px-3'
              }`}
            >
              <Trash2 size={14} />
              {mobile ? null : 'Remove'}
            </button>
          ) : null}
          <button type="button" onClick={saveCampus} disabled={!formSectionId} className={allSaved ? secondary : primary}>
            {nextUnsavedCampus ? (
              <>
                {mobile ? 'Save & next' : 'Save & next campus'} <ArrowRight size={15} />
              </>
            ) : (
              <>
                <Check size={15} /> {currentEntry ? (mobile ? 'Update' : 'Update campus') : mobile ? 'Save' : 'Save campus'}
              </>
            )}
          </button>
          {allSaved ? (
            <button
              type="button"
              onClick={finishReport}
              className={`inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700 ${
                mobile ? 'h-11 flex-1' : 'h-9'
              }`}
            >
              {mobile ? 'Finish' : 'Finish report'} <ArrowRight size={15} />
            </button>
          ) : null}
        </>
      )
    }

    const reportDisabled = reportLoading || visibleRows.length === 0
    return (
      <>
        {back(() => setStep('students'))}
        {mobile ? null : (
          <button type="button" disabled={reportDisabled} onClick={onPrint} className={secondary}>
            <Printer size={14} /> Print
          </button>
        )}
        <button type="button" disabled={reportDisabled || pdfBusy} onClick={exportPdf} className={primary}>
          {pdfBusy ? <Loader2 size={15} className="animate-spin" /> : <FileDown size={15} />} Download PDF
        </button>
      </>
    )
  }

  return (
    <div className="space-y-4 pb-24 md:pb-0">
      <div className="no-print fixed inset-x-0 bottom-0 z-30 flex items-center gap-2 border-t border-slate-200 bg-white/95 px-3 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(15,23,42,0.08)] backdrop-blur md:hidden">
        {renderNav(true)}
      </div>
      <div className="no-print rounded-2xl bg-white p-3 shadow-sm md:p-4">
        <div className="sticky top-16 z-20 -mx-3 -mt-3 mb-3 flex flex-wrap items-center justify-between gap-3 rounded-t-2xl border-b border-slate-100 bg-white/95 px-3 py-2.5 backdrop-blur md:-mx-4 md:-mt-4 md:mb-4 md:px-4">
        <ol className="hidden flex-wrap items-center gap-2 text-xs font-semibold md:flex">
          {STEPS.map((item, index) => (
            <li key={item.id} className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 ${
                  index === stepIndex
                    ? 'bg-[var(--campus-primary)] text-white'
                    : index < stepIndex
                      ? 'bg-indigo-50 text-indigo-700'
                      : 'bg-slate-100 text-slate-500'
                }`}
              >
                {index < stepIndex ? <Check size={12} /> : <span>{index + 1}</span>}
                {item.label}
              </span>
              {index < STEPS.length - 1 ? <span className="h-px w-4 bg-slate-200" /> : null}
            </li>
          ))}
        </ol>
        <div className="w-full md:hidden">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800">
              Step {stepIndex + 1} of {STEPS.length} · {STEPS[stepIndex]?.label}
            </span>
            <span className="text-slate-500">{stepCountLabel}</span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-[var(--campus-primary)] transition-all"
              style={{ width: `${((stepIndex + 1) / STEPS.length) * 100}%` }}
            />
          </div>
        </div>
        <div className="hidden flex-wrap items-center gap-2 md:flex">
          {stepCountLabel ? <span className="text-xs text-slate-500">{stepCountLabel}</span> : null}
          {renderNav(false)}
        </div>
        </div>

        <div className="mb-4 flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">
          <Info size={14} className="mt-0.5 shrink-0" />
          Your choices stay on this page until the report is ready. Refreshing or leaving the page will clear them.
        </div>

        {step === 'campuses' ? (
          <div className="space-y-3">
            <div>
              <h2 className="text-base font-bold text-slate-800">Choose campuses</h2>
              <p className="text-sm text-slate-500">Pick up to {MAX_CAMPUSES} campuses to compare.</p>
            </div>
            {campusesLoading ? (
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <Loader2 size={16} className="animate-spin" /> Loading campuses…
              </div>
            ) : campusesError ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{campusesError}</div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {availableCampuses.map((option) => {
                  const active = selectedCampuses.includes(option.value)
                  const disabled = !active && selectedCampuses.length >= MAX_CAMPUSES
                  return (
                    <button
                      key={option.value}
                      type="button"
                      disabled={disabled}
                      onClick={() => toggleCampus(option.value)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold transition ${
                        active
                          ? 'border-[var(--campus-primary)] bg-[var(--campus-primary)] text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300'
                      } disabled:cursor-not-allowed disabled:opacity-50`}
                    >
                      {active ? <Check size={14} /> : null}
                      {option.label}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        ) : null}

        {step === 'examTypes' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-800">Choose exam types</h2>
                <p className="text-sm text-slate-500">
                  Only exams found in every selected campus can be compared. Pick up to {MAX_EXAM_TYPES}.
                </p>
              </div>
              <button
                type="button"
                onClick={loadExamTypes}
                disabled={typesLoading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <RefreshCw size={14} className={typesLoading ? 'animate-spin' : ''} /> Recheck
              </button>
            </div>

            {typesError ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{typesError}</div>
            ) : null}
            {unavailableCampuses.length ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                Could not reach {unavailableCampuses.map(getCampusLabel).join(', ')}. Press Recheck or go back and remove it.
              </div>
            ) : null}

            {typesLoading ? (
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <Loader2 size={16} className="animate-spin" /> Loading exam types…
              </div>
            ) : (
              <>
                <section>
                  <h3 className="mb-2 text-sm font-semibold text-slate-700">Available in all campuses</h3>
                  {exactGroups.length ? (
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                      {exactGroups.map((group) => renderExamTypeOption(group, false))}
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500">No exam has the same name in every selected campus.</p>
                  )}
                </section>

                {closeGroups.length ? (
                  <section className="rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                    <h3 className="text-sm font-semibold text-amber-800">Almost the same name</h3>
                    <p className="mb-2 text-xs text-amber-700">
                      These names differ only in capital letters or spaces. Confirm that they are the same exam to use them.
                    </p>
                    <div className="space-y-2">
                      {closeGroups.map((group) => (
                        <div key={group.key} className="rounded-lg border border-amber-200 bg-white p-2">
                          <div className="mb-2 flex flex-wrap gap-1.5 text-xs text-slate-600">
                            {selectedCampuses.map((campus) => (
                              <span key={campus} className="rounded bg-slate-100 px-2 py-0.5">
                                {getCampusLabel(campus)}: <strong>“{group.perCampus[campus]?.name}”</strong>
                              </span>
                            ))}
                          </div>
                          <div className="flex flex-wrap items-center gap-3">
                            <label className="flex items-center gap-2 text-xs font-medium text-amber-800">
                              <input
                                type="checkbox"
                                checked={closeConsent.has(group.key)}
                                onChange={() => toggleConsent(group)}
                                className="h-4 w-4 rounded border-amber-300 text-amber-600"
                              />
                              Yes, these are the same exam
                            </label>
                            {closeConsent.has(group.key) ? renderExamTypeOption(group, true) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                ) : null}

                {missingGroups.length ? (
                  <section className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
                      <AlertTriangle size={14} className="text-amber-600" /> Not in every campus
                    </h3>
                    <p className="mb-2 text-xs text-slate-500">
                      To include one of these, give it the same name in each campus&apos;s Exam Types, then press Recheck.
                    </p>
                    <div className="overflow-x-auto">
                      <table className="min-w-full text-[13px] leading-snug">
                        <thead>
                          <tr className="bg-white text-slate-600">
                            <th className="px-3 py-2 text-left font-semibold">Exam</th>
                            {selectedCampuses.map((campus) => (
                              <th key={campus} className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                                {getCampusLabel(campus)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {missingGroups.map((group) => (
                            <tr key={group.key} className="border-t border-slate-200">
                              <td className="px-3 py-1.5 font-medium text-slate-800">{group.displayName}</td>
                              {selectedCampuses.map((campus) => (
                                <td key={campus} className="px-3 py-1.5">
                                  {group.perCampus[campus] ? (
                                    <span className="text-slate-700">{group.perCampus[campus].name}</span>
                                  ) : (
                                    <span className="text-rose-600">Not found</span>
                                  )}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                ) : null}
              </>
            )}

          </div>
        ) : null}

        {step === 'students' ? (
          <div className="space-y-4">
            <div className="-mx-3 flex snap-x gap-2 overflow-x-auto px-3 pb-1 md:mx-0 md:flex-wrap md:overflow-visible md:px-0 md:pb-0">
              {selectedCampuses.map((campus, index) => {
                const entry = entries.find((item) => item.campus === campus)
                const active = campus === currentCampus
                return (
                  <button
                    key={campus}
                    type="button"
                    onClick={() => switchCampus(campus)}
                    className={`flex min-w-[11rem] shrink-0 snap-start items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition ${
                      active
                        ? 'border-[var(--campus-primary)] bg-indigo-50 shadow-sm'
                        : 'border-slate-200 bg-white hover:border-indigo-300'
                    }`}
                  >
                    <span
                      className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${
                        entry ? 'bg-emerald-600 text-white' : active ? 'bg-[var(--campus-primary)] text-white' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {entry ? <Check size={14} /> : index + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-slate-800">{getCampusLabel(campus)}</span>
                      <span className="block truncate text-xs text-slate-500">
                        {entry
                          ? `${entry.className} · ${entry.mode === 'top' ? `Top ${entry.topN}` : `${entry.studentIds.length} chosen`}`
                          : 'Not added yet'}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="space-y-4 rounded-xl border border-slate-200 p-3 md:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-800">{getCampusLabel(currentCampus)}</h2>
                {formDirty ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">
                    Unsaved changes
                  </span>
                ) : currentEntry ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                    <Check size={12} /> Added
                  </span>
                ) : null}
              </div>

              <label className="block max-w-md">
                <span className="mb-1 block text-sm font-semibold text-slate-700">1. Choose class</span>
                <Select
                  inputId="inter-branch-class"
                  isLoading={lookupLoading && !classesByCampus[currentCampus]}
                  options={classOptions}
                  value={classOptions.find((option) => option.value === formSectionId) || null}
                  onChange={(option) => {
                    setFormSectionId(option?.value || '')
                    setFormStudentIds([])
                    setFormError('')
                  }}
                  placeholder="Select class…"
                  styles={selectStyles}
                  menuPortalTarget={menuPortalTarget}
                  menuPosition="fixed"
                />
              </label>

              {formSectionId ? (
                <div className="space-y-2">
                  <span className="block text-sm font-semibold text-slate-700">2. How do you want to add students?</span>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {[
                      { id: 'manual', label: 'Choose students', hint: 'Search and tick the students you want', icon: ListChecks },
                      { id: 'top', label: 'Top scorers', hint: 'Take the top positions from each exam', icon: Trophy },
                    ].map((option) => {
                      const Icon = option.icon
                      const active = formMode === option.id
                      return (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => {
                            setFormMode(option.id)
                            setFormError('')
                          }}
                          className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                            active
                              ? 'border-[var(--campus-primary)] bg-indigo-50 ring-1 ring-[var(--campus-primary)]'
                              : 'border-slate-200 bg-white hover:border-indigo-300'
                          }`}
                        >
                          <span
                            className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${
                              active ? 'bg-[var(--campus-primary)] text-white' : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            <Icon size={18} />
                          </span>
                          <span>
                            <span className="block text-sm font-semibold text-slate-800">{option.label}</span>
                            <span className="block text-xs text-slate-500">{option.hint}</span>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : null}

              {formSectionId && formMode === 'top' ? (
                <div className="space-y-3">
                  <div>
                    <span className="mb-1.5 block text-sm font-semibold text-slate-700">3. How many top positions?</span>
                    <div className="flex flex-wrap items-center gap-2">
                      {[1, 3, 5, 10].map((value) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setFormTopN(value)}
                          className={`h-9 min-w-[3rem] rounded-lg border px-3 text-sm font-semibold transition ${
                            Number(formTopN) === value
                              ? 'border-[var(--campus-primary)] bg-[var(--campus-primary)] text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300'
                          }`}
                        >
                          Top {value}
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1}
                        max={50}
                        value={formTopN}
                        onChange={(event) => setFormTopN(event.target.value)}
                        aria-label="Top positions"
                        className="h-9 w-20 rounded-lg border border-slate-200 px-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50/60">
                    <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-2">
                      <span className="text-sm font-semibold text-slate-700">
                        {formResult?.status === 'done'
                          ? `${topPreview.length} student${topPreview.length === 1 ? '' : 's'} will be included`
                          : 'Students who will be included'}
                      </span>
                      <span className="text-xs text-slate-500">Students sharing a position are all included</span>
                    </div>
                    {formResult?.status === 'done' ? (
                      topPreview.length ? (
                        <div className="max-h-72 overflow-y-auto">
                          <table className="min-w-full text-[13px] leading-snug">
                            <thead className="sticky top-0 bg-white text-slate-600">
                              <tr>
                                <th className="px-3 py-2 text-left font-semibold">Reg no.</th>
                                <th className="px-3 py-2 text-left font-semibold">Student</th>
                                {selectedGroups.map((group) => (
                                  <th key={group.key} className="px-2 py-2 text-center font-semibold whitespace-nowrap">
                                    {group.displayName}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {topPreview.map((option) => (
                                <tr key={option.value} className="border-t border-slate-100 bg-white">
                                  <td className="px-3 py-1.5 text-slate-600">{option.regId}</td>
                                  <td className="px-3 py-1.5 font-medium text-slate-800">{option.name}</td>
                                  {selectedGroups.map((group) => (
                                    <td key={group.key} className="px-2 py-1.5 text-center text-slate-700">
                                      <PercentValue value={option.percentages[group.perCampus[currentCampus]?.id] ?? null} />
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="px-3 py-6 text-center text-sm text-slate-500">No marks found for this class in the selected exams.</p>
                      )
                    ) : formResult?.status === 'error' ? (
                      <p className="px-3 py-6 text-center text-sm text-rose-600">Could not load results for this class.</p>
                    ) : (
                      <p className="flex items-center justify-center gap-2 px-3 py-6 text-sm text-slate-500">
                        <Loader2 size={16} className="animate-spin" /> Loading results…
                      </p>
                    )}
                  </div>
                </div>
              ) : null}

              {formSectionId && formMode === 'manual' ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="block text-sm font-semibold text-slate-700">3. Tick the students to include</span>
                    {formResult?.status === 'loading' ? (
                      <span className="flex items-center gap-1.5 text-xs text-slate-500">
                        <Loader2 size={13} className="animate-spin" /> Loading marks…
                      </span>
                    ) : formResult?.status === 'error' ? (
                      <span className="text-xs text-rose-600">Could not load marks for this class.</span>
                    ) : formResult?.status === 'done' && !(formResult.data?.exams || []).some((exam) => exam.students?.length) ? (
                      <span className="text-xs text-amber-700">No marks found for this class in the selected exams.</span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-[14rem] flex-1">
                      <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="search"
                        value={formSearch}
                        onChange={(event) => setFormSearch(event.target.value)}
                        placeholder="Search by name or reg no…"
                        className="h-10 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      />
                    </div>
                    <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
                      {formStudentIds.length} chosen
                    </span>
                    {formStudentIds.length ? (
                      <button
                        type="button"
                        onClick={() => setFormStudentIds([])}
                        className="text-xs font-semibold text-slate-500 hover:text-rose-600"
                      >
                        Clear
                      </button>
                    ) : null}
                  </div>

                  <div className="max-h-[60vh] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 md:max-h-80">
                    {!studentsBySection[sectionKey] ? (
                      <p className="flex items-center justify-center gap-2 px-3 py-6 text-sm text-slate-500">
                        <Loader2 size={16} className="animate-spin" /> Loading students…
                      </p>
                    ) : filteredStudentOptions.length === 0 ? (
                      <p className="px-3 py-6 text-center text-sm text-slate-500">No students match your search.</p>
                    ) : (
                      filteredStudentOptions.map((option) => {
                        const checked = formStudentIds.includes(option.value)
                        return (
                          <label
                            key={option.value}
                            className={`flex cursor-pointer items-center gap-3 border-b border-slate-100 px-3 py-2.5 last:border-b-0 sm:py-2 ${
                              checked ? 'bg-indigo-50/70' : 'bg-white hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleFormStudent(option.value)}
                              className="h-4 w-4 rounded border-slate-300 text-[var(--campus-primary)] focus:ring-[var(--campus-primary)]"
                            />
                            <span className="w-14 shrink-0 text-xs text-slate-500">#{option.regId}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium text-slate-800">{option.name}</span>
                              {selectedGroups.length ? (
                                <span className="mt-0.5 block truncate text-[11px] text-slate-500 sm:hidden">
                                  {selectedGroups
                                    .map((group) => {
                                      const value = option.percentages[group.perCampus[currentCampus]?.id]
                                      return value == null ? '—' : `${value}%`
                                    })
                                    .join(' · ')}
                                </span>
                              ) : null}
                            </span>
                            <span className="hidden flex-wrap justify-end gap-1 sm:flex">
                              {selectedGroups.map((group) => {
                                const value = option.percentages[group.perCampus[currentCampus]?.id]
                                return (
                                  <span
                                    key={group.key}
                                    title={group.displayName}
                                    className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600"
                                  >
                                    {group.displayName}: {value == null ? '—' : `${value}%`}
                                  </span>
                                )
                              })}
                            </span>
                          </label>
                        )
                      })
                    )}
                  </div>
                </div>
              ) : null}

              {formError ? (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{formError}</div>
              ) : null}
            </div>

            {allSaved ? (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                <Check size={16} /> All campuses are added. You can still change any campus before finishing.
              </div>
            ) : null}

          </div>
        ) : null}

        {step === 'report' ? (
          <>
          <button
            type="button"
            onClick={() => setShowReportFilters((prev) => !prev)}
            className={`${NAV_SECONDARY} h-11 w-full justify-center md:hidden`}
          >
            <SlidersHorizontal size={15} /> Filters &amp; sort
            {reportFiltered ? <span className="h-2 w-2 rounded-full bg-[var(--campus-primary)]" /> : null}
          </button>
          <div
            className={`${showReportFilters ? 'mt-3 grid' : 'hidden'} grid-cols-2 items-end gap-3 md:mt-0 md:flex md:flex-wrap`}
          >
            <label className="col-span-2 md:min-w-[13rem] md:flex-1">
              <span className="mb-1 block text-xs font-semibold text-slate-600">Search</span>
              <span className="relative block">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={reportSearch}
                  onChange={(event) => setReportSearch(event.target.value)}
                  placeholder="Name or reg no…"
                  className="h-10 w-full rounded-lg border border-slate-200 pl-9 pr-3 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </span>
            </label>
            <label className="min-w-0 md:min-w-[12rem]">
              <span className="mb-1 block text-xs font-semibold text-slate-600">Campus</span>
              <select
                value={reportCampus}
                onChange={(event) => setReportCampus(event.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              >
                <option value="">All campuses</option>
                {entries.map((entry) => (
                  <option key={entry.campus} value={entry.campus}>
                    {getCampusLabel(entry.campus)}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 md:min-w-[10rem]">
              <span className="mb-1 block text-xs font-semibold text-slate-600">Minimum overall</span>
              <select
                value={reportMinOverall}
                onChange={(event) => setReportMinOverall(event.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              >
                <option value="">Any</option>
                {[90, 80, 70, 60, 50].map((value) => (
                  <option key={value} value={value}>
                    {value}% and above
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 md:min-w-[13rem]">
              <span className="mb-1 block text-xs font-semibold text-slate-600">Sort by</span>
              <select
                value={reportSort.key}
                onChange={(event) => setReportSort({ key: event.target.value, dir: defaultSortDir(event.target.value) })}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              >
                <option value="overall">Overall</option>
                {selectedGroups.map((group) => (
                  <option key={group.key} value={`exam:${group.key}`}>
                    {group.displayName}
                  </option>
                ))}
                <option value="name">Student name</option>
                <option value="campus">Campus</option>
              </select>
            </label>
            <button
              type="button"
              onClick={() => setReportSort((prev) => ({ ...prev, dir: prev.dir === 'asc' ? 'desc' : 'asc' }))}
              className={`${NAV_SECONDARY} h-10 justify-center`}
              title="Change order"
            >
              {reportSort.dir === 'asc' ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
              {reportSort.dir === 'asc' ? 'Low to high' : 'High to low'}
            </button>
            {reportFiltered ? (
              <button
                type="button"
                onClick={() => {
                  setReportSearch('')
                  setReportCampus('')
                  setReportMinOverall('')
                }}
                className="h-10 text-xs font-semibold text-slate-500 hover:text-rose-600"
              >
                Clear filters
              </button>
            ) : null}
            <div className="col-span-2 flex flex-wrap items-center gap-3 md:ml-auto">
              {hasDrawing || hasStemp ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  {hasDrawing ? (
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={markDrawingAsGrade}
                        onChange={(event) => setMarkDrawingAsGrade(event.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-[var(--campus-primary)] focus:ring-[var(--campus-primary)]"
                      />
                      Mark Drawing as grade
                    </label>
                  ) : null}
                  {hasStemp ? (
                    <label className={`${hasDrawing ? 'mt-1.5 ' : ''}flex items-center gap-2 text-xs font-medium text-slate-700`}>
                      <input
                        type="checkbox"
                        checked={markStempAsGrade}
                        onChange={(event) => setMarkStempAsGrade(event.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-[var(--campus-primary)] focus:ring-[var(--campus-primary)]"
                      />
                      Mark Stemp as grade
                    </label>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
          </>
        ) : null}
      </div>

      {step === 'report' ? (
        reportLoading ? (
          <div className="no-print flex min-h-[200px] items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-white">
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 size={18} className="animate-spin text-[var(--campus-primary)]" />
              Preparing report…
            </div>
          </div>
        ) : (
          <>
            {reportFailed.length ? (
              <div className="no-print rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                Could not load results for {reportFailed.map((item) => getCampusLabel(item.entry.campus)).join(', ')}. Go back
                to Students and save that campus again.
              </div>
            ) : null}
            {visibleRows.length === 0 ? (
              <div className="no-print rounded-2xl border border-dashed border-slate-200 bg-white px-6 py-12 text-center text-sm text-slate-500">
                {reportRows.length ? 'No students match these filters.' : 'No results found for the selected classes and exams.'}
              </div>
            ) : (
              <div className="print-area overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="exam-sheet-header border-b border-slate-200 px-3 py-3 md:px-5 md:py-4">
                  <div className="exam-sheet-header-grid flex flex-wrap items-start justify-center gap-4 md:justify-between">
                    <div className="exam-sheet-header-left hidden min-w-[200px] items-start gap-3 md:flex print:flex">
                      <div className="exam-mark-sheet-logo-wrap shrink-0">
                        <img src={logoSrc} alt="" className="h-10 w-10 object-contain" />
                      </div>
                      <div>
                        <p className="exam-sheet-title text-xs font-semibold uppercase tracking-wider text-indigo-700">
                          INTER-BRANCH TOP STUDENTS
                        </p>
                        <p className="exam-sheet-printed-at mt-1 text-xs text-slate-500">{printedAt}</p>
                      </div>
                    </div>
                    <div className="exam-sheet-header-center text-center">
                      <h2 className="exam-sheet-school-name text-lg font-bold text-slate-900">{schoolName}</h2>
                      <p className="exam-sheet-campus-name text-sm font-bold text-slate-600">
                        {entries.map((entry) => getCampusLabel(entry.campus)).join(' · ')}
                      </p>
                    </div>
                    <div className="exam-sheet-header-right hidden text-right text-sm text-slate-600 md:block print:block">
                      <p>
                        Campuses : <span className="font-semibold text-slate-800">{entries.length}</span>
                      </p>
                      <p className="mt-1">
                        Students : <span className="font-semibold text-slate-800">{visibleRows.length}</span>
                      </p>
                    </div>
                  </div>
                </div>

                <ol className="divide-y divide-slate-100 md:hidden print:hidden">
                  {visibleRows.map((row, index) => (
                    <li key={row.key} className="flex gap-3 px-3 py-3">
                      <span
                        className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-bold ${
                          index < 3 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-slate-900">{row.studentName}</p>
                            <p className="truncate text-xs text-slate-500">
                              {getCampusLabel(row.campus)} · {row.className} · #{row.regId}
                            </p>
                          </div>
                          <span className="shrink-0 rounded-lg bg-indigo-50 px-2 py-1 text-sm font-bold text-indigo-700">
                            <PercentValue value={row.overall} />
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {selectedGroups.map((group, groupIndex) => (
                            <span key={group.key} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                              {group.displayName}:{' '}
                              <span className="font-semibold text-slate-800">
                                {row.percentages[groupIndex] == null ? '—' : `${row.percentages[groupIndex]}%`}
                              </span>
                            </span>
                          ))}
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>

                <div className="hidden overflow-x-auto md:block print:block">
                  <table className="print-sheet-table min-w-full text-[13px] leading-snug">
                    <thead>
                      <tr className="bg-indigo-50 text-slate-700">
                        <th className="sticky left-0 z-10 bg-indigo-50 px-3 py-2 text-left font-semibold">#</th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">
                          <button type="button" onClick={() => toggleReportSort('campus')} className="inline-flex items-center gap-1">
                            Campus {sortIndicator('campus')}
                          </button>
                        </th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Class</th>
                        <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Reg no.</th>
                        <th className="min-w-[11rem] px-3 py-2 text-left font-semibold whitespace-nowrap">
                          <button type="button" onClick={() => toggleReportSort('name')} className="inline-flex items-center gap-1">
                            Student Name {sortIndicator('name')}
                          </button>
                        </th>
                        {selectedGroups.map((group) => (
                          <th key={group.key} className="px-2 py-2 text-center font-semibold whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => toggleReportSort(`exam:${group.key}`)}
                              className="inline-flex items-center gap-1"
                            >
                              {group.displayName} {sortIndicator(`exam:${group.key}`)}
                            </button>
                          </th>
                        ))}
                        <th className="px-2 py-2 text-center font-semibold whitespace-nowrap">
                          <button type="button" onClick={() => toggleReportSort('overall')} className="inline-flex items-center gap-1">
                            Overall {sortIndicator('overall')}
                          </button>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRows.map((row, index) => (
                        <tr key={row.key} className="hover:bg-slate-50/70">
                          <td className="sticky left-0 z-10 bg-white px-3 py-1.5 text-slate-600">{index + 1}</td>
                          <td className="px-3 py-1.5 whitespace-nowrap text-slate-700">{getCampusLabel(row.campus)}</td>
                          <td className="px-3 py-1.5 whitespace-nowrap text-slate-700">{row.className}</td>
                          <td className="px-3 py-1.5 whitespace-nowrap text-slate-700">{row.regId}</td>
                          <td className="px-3 py-1.5 font-medium text-slate-900">{row.studentName}</td>
                          {row.percentages.map((value, valueIndex) => (
                            <td key={selectedGroups[valueIndex].key} className="px-2 py-1.5 text-center text-slate-800">
                              <PercentValue value={value} />
                            </td>
                          ))}
                          <td className="px-2 py-1.5 text-center font-semibold text-slate-900">
                            <PercentValue value={row.overall} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )
      ) : null}
    </div>
  )
}
