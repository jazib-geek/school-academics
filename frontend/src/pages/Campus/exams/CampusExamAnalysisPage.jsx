import { useCallback, useEffect, useMemo, useState } from 'react'
import { BookOpen, Building2, FileBarChart2, LayoutGrid, Loader2, Printer, Search, UserRound } from 'lucide-react'
import Select from 'react-select'
import CampusShell from '../../../components/campus/CampusShell.jsx'
import { getCampusPrintMeta } from '../../../utils/campusProfile'
import { getClasses } from '../../../services/classService'
import { getExamReportClassSubjects } from '../../../services/examReportService'
import {
  getExamMarkSheet,
  getExamTypes,
  getStudentExamAnalysis,
  getSubjectExamAnalysis,
} from '../../../services/examService'
import { getBulkEditStudents } from '../../../services/studentService'
import InterBranchExamReport from './InterBranchExamReport.jsx'

const selectStyles = {
  control: (base, state) => ({
    ...base,
    minHeight: 42,
    borderColor: state.isFocused ? '#6366f1' : '#e2e8f0',
    boxShadow: state.isFocused ? '0 0 0 1px #6366f1' : 'none',
    '&:hover': { borderColor: '#6366f1' },
  }),
  menu: (base) => ({ ...base, zIndex: 40 }),
}

const TABS = [
  {
    id: 'student',
    label: 'Student wise',
    description: 'Subjects as rows, exam types as columns',
    icon: UserRound,
  },
  {
    id: 'subject',
    label: 'Subject wise',
    description: 'Class students as rows, exam types as columns',
    icon: BookOpen,
  },
  {
    id: 'overall',
    label: 'Overall',
    description: 'Subjects as rows, class percentage for each exam type',
    icon: LayoutGrid,
  },
  {
    id: 'interbranch',
    label: 'Inter-branch',
    description: 'Top students across up to five campuses',
    icon: Building2,
  },
]

const PRINT_STYLES = `
  .exam-sheet-pct-sign { font-size: 0.72em; font-weight: inherit; }
  @page { size: A4 landscape; margin: 5mm; }
  @media print {
    * {
      font-family: Arial, Helvetica, sans-serif !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body, #root { background: #fff !important; margin: 0 !important; padding: 0 !important; }
    .print-page-root, .print-main-wrap, .print-content-wrap { background: #fff !important; }
    .no-print { display: none !important; }
    .print-main-wrap { min-height: auto !important; }
    .print-content-wrap { padding: 0 !important; margin: 0 !important; max-width: none !important; }
    body.printing-exam-analysis .print-main-wrap > aside { display: none !important; }
    .print-area {
      box-shadow: none !important;
      border: none !important;
      border-radius: 0 !important;
      margin: 0 !important;
      overflow: visible !important;
      background: #fff !important;
    }
    .exam-sheet-header {
      border: none !important;
      padding: 0 0 8px !important;
      page-break-after: avoid !important;
    }
    .exam-sheet-header-grid {
      display: grid !important;
      grid-template-columns: 1fr 1fr 1fr !important;
      align-items: start !important;
      gap: 0 !important;
    }
    .exam-mark-sheet-logo-wrap { display: none !important; }
    .exam-sheet-session-line { display: none !important; }
    .exam-sheet-header-left,
    .exam-sheet-header-right,
    .exam-sheet-printed-at {
      font-size: 12px !important;
      font-weight: 400 !important;
      color: #000 !important;
    }
    .exam-sheet-title {
      font-size: 12px !important;
      font-weight: 400 !important;
      color: #000 !important;
      letter-spacing: normal !important;
      text-transform: none !important;
    }
    .exam-sheet-school-name {
      font-size: 20px !important;
      font-weight: 700 !important;
      color: #000 !important;
      text-transform: uppercase !important;
    }
    .exam-sheet-campus-name {
      font-size: 16px !important;
      font-weight: 700 !important;
      color: #000 !important;
    }
    .exam-sheet-header-right { text-align: center !important; font-size: 14px !important; }
    .print-sheet-table {
      width: 100% !important;
      border-collapse: collapse !important;
      border: 1px solid #000 !important;
      table-layout: fixed !important;
      font-size: 10px !important;
      color: #000 !important;
    }
    .print-sheet-table th,
    .print-sheet-table td {
      border: 1px solid #000 !important;
      padding: 2px 3px !important;
      line-height: 1.15 !important;
      color: #000 !important;
      background: #fff !important;
    }
    .print-sheet-table thead th { font-weight: 400 !important; text-align: center !important; }
    .print-sheet-table .sticky { position: static !important; }
    .print-sheet-table tbody tr { page-break-inside: avoid !important; }
    .print-sheet-table .summary-row td { font-weight: 700 !important; }
  }
`

function cellByExamType(cells, examTypeId) {
  return cells?.find((cell) => cell.examTypeId === examTypeId) || null
}

function summaryByExamType(summaries, examTypeId) {
  return summaries?.find((item) => item.examTypeId === examTypeId) || null
}

function formatPercentValue(value) {
  if (value == null || value === '') return '—'
  return (
    <>
      {value}
      <span className="exam-sheet-pct-sign">%</span>
    </>
  )
}

function markCellClass(displayValue, usesGrade) {
  if (displayValue === 'A') return 'font-semibold text-amber-700'
  if (usesGrade) return 'font-semibold text-indigo-700'
  return 'text-slate-800'
}

/** Mark-sheet student percentage: positive marks ÷ all mark-row totals, truncated. Absent still counts in the total. */
function studentSubjectPercentage(cells) {
  let obtained = 0
  let total = 0

  for (const cell of cells || []) {
    if (!cell?.hasMarks) continue
    const totalMarks = Number(cell.totalMarks) || 0
    if (totalMarks <= 0) continue
    total += totalMarks
    const marks = Number(cell.obtainedMarks)
    if (marks > 0) obtained += marks
  }

  if (total <= 0) return null
  return Math.trunc((obtained / total) * 100)
}

/** Mark-sheet subject percentage: mean of non-absent marks ÷ exam total, rounded. */
function examTypeSubjectPercentage(students, examTypeId) {
  let sum = 0
  let count = 0
  let totalMarks = 0

  for (const student of students || []) {
    const cell = cellByExamType(student.cells, examTypeId)
    if (!cell?.hasMarks) continue
    const cellTotal = Number(cell.totalMarks) || 0
    if (cellTotal <= 0) continue
    totalMarks = cellTotal
    if (Number(cell.obtainedMarks) === -1) continue
    sum += Number(cell.obtainedMarks) || 0
    count += 1
  }

  if (totalMarks <= 0) return null
  if (count === 0) return 0
  return Math.round((sum / count / totalMarks) * 100)
}

function buildOverallSheet(examTypes, sheets) {
  const subjects = new Map()
  let className = ''

  examTypes.forEach((examType, index) => {
    const sheet = sheets[index]
    if (!sheet) return
    className = className || sheet.className || ''
    const examTypeId = Number(examType.id)

    for (const subject of sheet.subjects || []) {
      let row = subjects.get(subject.subjectId)
      if (!row) {
        row = {
          subjectId: subject.subjectId,
          subjectName: subject.subjectName,
          shortName: subject.shortName,
          percentages: {},
        }
        subjects.set(subject.subjectId, row)
      }
      const average = (sheet.subjectAverages || []).find((item) => item.subjectId === subject.subjectId)
      row.percentages[examTypeId] = average?.percentage ?? null
    }
  })

  const rows = [...subjects.values()].sort((first, second) =>
    String(first.subjectName || '').localeCompare(String(second.subjectName || '')),
  )
  if (!rows.length) return null

  return {
    className,
    examTypes: examTypes.map((examType) => ({
      examTypeId: Number(examType.id),
      examTypeName: examType.name,
    })),
    subjects: rows,
  }
}

export default function CampusExamAnalysisPage() {
  const { campusLabel, schoolName, sessionLabel, logoSrc } = getCampusPrintMeta()

  const [mode, setMode] = useState('student')
  const [sectionId, setSectionId] = useState('')
  const [studentId, setStudentId] = useState('')
  const [subjectId, setSubjectId] = useState('')
  const [examTypeIds, setExamTypeIds] = useState([])
  const [markDrawingAsGrade, setMarkDrawingAsGrade] = useState(true)
  const [markStempAsGrade, setMarkStempAsGrade] = useState(true)

  const [classOptions, setClassOptions] = useState([])
  const [examTypes, setExamTypes] = useState([])
  const [students, setStudents] = useState([])
  const [subjects, setSubjects] = useState([])

  const [studentSheet, setStudentSheet] = useState(null)
  const [subjectSheet, setSubjectSheet] = useState(null)
  const [overallSheet, setOverallSheet] = useState(null)
  const [studentHasLoaded, setStudentHasLoaded] = useState(false)
  const [subjectHasLoaded, setSubjectHasLoaded] = useState(false)
  const [overallHasLoaded, setOverallHasLoaded] = useState(false)
  const [studentError, setStudentError] = useState('')
  const [subjectError, setSubjectError] = useState('')
  const [overallError, setOverallError] = useState('')

  const [isMetaLoading, setIsMetaLoading] = useState(true)
  const [isStudentsLoading, setIsStudentsLoading] = useState(false)
  const [isSubjectsLoading, setIsSubjectsLoading] = useState(false)
  const [isLoading, setIsLoading] = useState(false)

  const isInterBranch = mode === 'interbranch'
  const sheet = mode === 'student' ? studentSheet : mode === 'subject' ? subjectSheet : mode === 'overall' ? overallSheet : null
  const error = mode === 'student' ? studentError : mode === 'subject' ? subjectError : overallError
  const hasLoaded = mode === 'student' ? studentHasLoaded : mode === 'subject' ? subjectHasLoaded : overallHasLoaded

  useEffect(() => {
    let cancelled = false

    const loadMeta = async () => {
      setIsMetaLoading(true)
      try {
        const [classes, types] = await Promise.all([getClasses(), getExamTypes()])
        if (!cancelled) {
          setClassOptions(Array.isArray(classes) ? classes : [])
          setExamTypes(Array.isArray(types) ? types : [])
        }
      } catch {
        if (!cancelled) {
          setStudentError('Unable to load classes or exam types.')
          setSubjectError('Unable to load classes or exam types.')
          setOverallError('Unable to load classes or exam types.')
        }
      } finally {
        if (!cancelled) setIsMetaLoading(false)
      }
    }

    loadMeta()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    const loadClassDependents = async () => {
      setStudents([])
      setSubjects([])
      setStudentId('')
      setSubjectId('')
      setStudentSheet(null)
      setSubjectSheet(null)
      setOverallSheet(null)
      setStudentHasLoaded(false)
      setSubjectHasLoaded(false)
      setOverallHasLoaded(false)

      const parsedSectionId = Number(sectionId)
      if (!parsedSectionId) return

      setIsStudentsLoading(true)
      setIsSubjectsLoading(true)
      try {
        const [studentRows, subjectRows] = await Promise.all([
          getBulkEditStudents(parsedSectionId),
          getExamReportClassSubjects(parsedSectionId),
        ])
        if (!cancelled) {
          setStudents(Array.isArray(studentRows) ? studentRows : [])
          setSubjects(Array.isArray(subjectRows) ? subjectRows : [])
        }
      } catch {
        if (!cancelled) {
          setStudents([])
          setSubjects([])
          const message = 'Unable to load students or subjects for this class.'
          setStudentError(message)
          setSubjectError(message)
        }
      } finally {
        if (!cancelled) {
          setIsStudentsLoading(false)
          setIsSubjectsLoading(false)
        }
      }
    }

    loadClassDependents()
    return () => {
      cancelled = true
    }
  }, [sectionId])

  const classSelectOptions = useMemo(
    () =>
      classOptions.map((item) => ({
        value: String(item.id ?? item.ID),
        label: item.className ?? item.ClassName ?? `Class #${item.id ?? item.ID}`,
      })),
    [classOptions],
  )

  const examTypeSelectOptions = useMemo(
    () =>
      examTypes.map((item) => ({
        value: String(item.id),
        label: item.name || `Exam #${item.id}`,
      })),
    [examTypes],
  )

  const studentSelectOptions = useMemo(
    () =>
      students.map((row) => {
        const regId = row.regId ?? row.Reg_Id
        const name = row.fullName ?? row.FullName ?? 'Student'
        return {
          value: String(regId),
          label: `#${regId} — ${name}`,
        }
      }),
    [students],
  )

  const subjectSelectOptions = useMemo(
    () =>
      subjects.map((row) => ({
        value: String(row.subjectId),
        label: row.subjectName || row.shortName || `Subject #${row.subjectId}`,
      })),
    [subjects],
  )

  const selectedClass = useMemo(
    () => classSelectOptions.find((option) => option.value === sectionId) || null,
    [classSelectOptions, sectionId],
  )

  const selectedStudent = useMemo(
    () => studentSelectOptions.find((option) => option.value === studentId) || null,
    [studentId, studentSelectOptions],
  )

  const selectedSubject = useMemo(
    () => subjectSelectOptions.find((option) => option.value === subjectId) || null,
    [subjectId, subjectSelectOptions],
  )

  const selectedExamTypes = useMemo(
    () => examTypeSelectOptions.filter((option) => examTypeIds.includes(option.value)),
    [examTypeIds, examTypeSelectOptions],
  )

  const printedAt = sheet
    ? new Date().toLocaleString('en-PK', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : ''

  const loadSheet = useCallback(async () => {
    const parsedSectionId = Number(sectionId)
    const parsedExamTypeIds = examTypeIds.map((id) => Number(id)).filter((id) => id > 0)

    if (!parsedSectionId || parsedExamTypeIds.length === 0) {
      const message = 'Select a class and at least one exam type.'
      if (mode === 'student') setStudentError(message)
      else setSubjectError(message)
      return
    }

    if (mode === 'overall') {
      setIsLoading(true)
      setOverallError('')
      setOverallHasLoaded(false)
      try {
        const selectedIds = new Set(parsedExamTypeIds)
        const orderedTypes = examTypes.filter((type) => selectedIds.has(Number(type.id)))
        const sheets = await Promise.all(
          orderedTypes.map(async (type) => {
            try {
              return await getExamMarkSheet({
                sectionId: parsedSectionId,
                examTypeId: Number(type.id),
                sortBy: 'regId',
                includeDrawing: !markDrawingAsGrade,
                includeStemp: !markStempAsGrade,
              })
            } catch (err) {
              if (err?.response?.status === 404) return null
              throw err
            }
          }),
        )
        const data = buildOverallSheet(orderedTypes, sheets)
        setOverallSheet(data)
        setOverallHasLoaded(true)
        if (!data) setOverallError('No exam analysis found for this class and exam types.')
      } catch (err) {
        setOverallSheet(null)
        setOverallHasLoaded(true)
        setOverallError(err?.response?.data?.message || 'Unable to load overall exam analysis.')
      } finally {
        setIsLoading(false)
      }
      return
    }

    if (mode === 'student') {
      const parsedStudentId = Number(studentId)
      if (!parsedStudentId) {
        setStudentError('Select a class, student, and at least one exam type.')
        return
      }

      setIsLoading(true)
      setStudentError('')
      setStudentHasLoaded(false)
      try {
        const data = await getStudentExamAnalysis({
          sectionId: parsedSectionId,
          studentId: parsedStudentId,
          examTypeIds: parsedExamTypeIds,
          includeDrawing: !markDrawingAsGrade,
          includeStemp: !markStempAsGrade,
        })
        setStudentSheet(data || null)
        setStudentHasLoaded(true)
        if (!data) setStudentError('No exam analysis found for this student and exam types.')
      } catch (err) {
        setStudentSheet(null)
        setStudentHasLoaded(true)
        setStudentError(err?.response?.data?.message || 'Unable to load student exam analysis.')
      } finally {
        setIsLoading(false)
      }
      return
    }

    const parsedSubjectId = Number(subjectId)
    if (!parsedSubjectId) {
      setSubjectError('Select a class, subject, and at least one exam type.')
      return
    }

    setIsLoading(true)
    setSubjectError('')
    setSubjectHasLoaded(false)
    try {
      const data = await getSubjectExamAnalysis({
        sectionId: parsedSectionId,
        subjectId: parsedSubjectId,
        examTypeIds: parsedExamTypeIds,
        includeDrawing: !markDrawingAsGrade,
        includeStemp: !markStempAsGrade,
      })
      setSubjectSheet(data || null)
      setSubjectHasLoaded(true)
      if (!data) setSubjectError('No exam analysis found for this subject and exam types.')
    } catch (err) {
      setSubjectSheet(null)
      setSubjectHasLoaded(true)
      setSubjectError(err?.response?.data?.message || 'Unable to load subject exam analysis.')
    } finally {
      setIsLoading(false)
    }
  }, [examTypeIds, examTypes, markDrawingAsGrade, markStempAsGrade, mode, sectionId, studentId, subjectId])

  const onSubmit = (event) => {
    event.preventDefault()
    loadSheet()
  }

  const onPrint = () => {
    document.body.classList.add('printing-exam-analysis')
    window.print()
    window.setTimeout(() => {
      document.body.classList.remove('printing-exam-analysis')
    }, 500)
  }

  return (
    <CampusShell
      headerContext="Exam analysis"
      rootClassName="print-page-root"
      rowClassName="print-main-wrap flex min-h-screen w-full"
      asideClassName="no-print"
      headerClassName="no-print"
    >
      <style>{PRINT_STYLES}</style>
      <div className="print-content-wrap space-y-4 p-4 pt-[4.25rem] md:p-6 md:pt-[4.5rem]">
        <div className="no-print rounded-2xl bg-white shadow-sm">
          <form onSubmit={onSubmit} className="space-y-4 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <div className="grid h-10 w-10 place-items-center rounded-xl bg-[var(--campus-primary)] text-white">
                  <FileBarChart2 size={18} />
                </div>
                <div>
                  <h1 className="text-2xl font-bold text-slate-800">Exam Analysis</h1>
                  <p className="text-sm text-slate-500">
                    Compare marks across selected exam types, student wise, subject wise, overall, or across campuses.
                  </p>
                </div>
              </div>
              {sheet ? (
                <button
                  type="button"
                  onClick={onPrint}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Printer size={14} />
                  Print
                </button>
              ) : null}
            </div>

            <div className="inline-flex max-w-full overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-1">
              {TABS.map((tab) => {
                const Icon = tab.icon
                const active = mode === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    title={tab.description}
                    onClick={() => setMode(tab.id)}
                    className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-semibold transition ${
                      active
                        ? 'bg-[var(--campus-primary)] text-white shadow-sm'
                        : 'text-slate-600 hover:bg-white hover:text-slate-900'
                    }`}
                  >
                    <Icon size={16} />
                    {tab.label}
                  </button>
                )
              })}
            </div>

            {isInterBranch ? null : (
            <>
            <div className="grid gap-3 md:grid-cols-12 md:items-end">
              <label className={mode === 'overall' ? 'md:col-span-5' : 'md:col-span-3'}>
                <span className="mb-1 block text-sm font-medium text-slate-700">Class</span>
                <Select
                  inputId="exam-analysis-class"
                  isLoading={isMetaLoading}
                  isClearable
                  options={classSelectOptions}
                  value={selectedClass}
                  onChange={(option) => setSectionId(option?.value || '')}
                  placeholder="Select class…"
                  styles={selectStyles}
                  menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
                  menuPosition="fixed"
                />
              </label>

              {mode === 'student' ? (
                <label className="md:col-span-3">
                  <span className="mb-1 block text-sm font-medium text-slate-700">Student</span>
                  <Select
                    inputId="exam-analysis-student"
                    isLoading={isStudentsLoading}
                    isClearable
                    isDisabled={!sectionId}
                    options={studentSelectOptions}
                    value={selectedStudent}
                    onChange={(option) => setStudentId(option?.value || '')}
                    placeholder={sectionId ? 'Select student…' : 'Select class first…'}
                    styles={selectStyles}
                    menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
                    menuPosition="fixed"
                  />
                </label>
              ) : mode === 'subject' ? (
                <label className="md:col-span-3">
                  <span className="mb-1 block text-sm font-medium text-slate-700">Subject</span>
                  <Select
                    inputId="exam-analysis-subject"
                    isLoading={isSubjectsLoading}
                    isClearable
                    isDisabled={!sectionId}
                    options={subjectSelectOptions}
                    value={selectedSubject}
                    onChange={(option) => setSubjectId(option?.value || '')}
                    placeholder={sectionId ? 'Select subject…' : 'Select class first…'}
                    styles={selectStyles}
                    menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
                    menuPosition="fixed"
                  />
                </label>
              ) : null}

              <label className={mode === 'overall' ? 'md:col-span-5' : 'md:col-span-3'}>
                <span className="mb-1 block text-sm font-medium text-slate-700">Exam types</span>
                <Select
                  inputId="exam-analysis-exam-types"
                  isLoading={isMetaLoading}
                  isMulti
                  closeMenuOnSelect={false}
                  options={examTypeSelectOptions}
                  value={selectedExamTypes}
                  onChange={(options) => setExamTypeIds((options || []).map((option) => option.value))}
                  placeholder="Select exam types…"
                  styles={selectStyles}
                  menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
                  menuPosition="fixed"
                />
              </label>

              {mode === 'overall' ? null : (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 md:col-span-2">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={markDrawingAsGrade}
                    onChange={(event) => setMarkDrawingAsGrade(event.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[var(--campus-primary)] focus:ring-[var(--campus-primary)]"
                  />
                  Mark Drawing as grade
                </label>
                <label className="mt-1.5 flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={markStempAsGrade}
                    onChange={(event) => setMarkStempAsGrade(event.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[var(--campus-primary)] focus:ring-[var(--campus-primary)]"
                  />
                  Mark Stemp as grade
                </label>
              </div>
              )}

              <button
                type="submit"
                disabled={isLoading || isMetaLoading}
                className={`inline-flex h-10 items-center justify-center gap-2 self-end rounded-lg bg-[var(--campus-primary)] px-4 text-sm font-semibold text-white hover:bg-[#344477] disabled:opacity-60 ${mode === 'overall' ? 'md:col-span-2' : 'md:col-span-1'}`}
              >
                {isLoading ? <Loader2 className="animate-spin" size={16} /> : <Search size={16} />}
                Load
              </button>
            </div>

            {error ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                {error}
              </div>
            ) : null}

            {isLoading ? (
              <div className="flex min-h-[200px] items-center justify-center rounded-xl border border-dashed border-slate-200">
                <div className="flex items-center gap-2 text-sm text-slate-500">
                  <Loader2 size={18} className="animate-spin text-[var(--campus-primary)]" />
                  Loading analysis…
                </div>
              </div>
            ) : null}

            {!isLoading && !sheet ? (
              <div className="rounded-xl border border-dashed border-slate-200 px-6 py-12 text-center text-sm text-slate-500">
                {hasLoaded && !error
                  ? 'No analysis to display.'
                  : mode === 'student'
                    ? 'Select a class, student, and exam types, then load the sheet.'
                    : mode === 'subject'
                      ? 'Select a class, subject, and exam types, then load the sheet.'
                      : 'Select a class and exam types, then load the sheet.'}
              </div>
            ) : null}
            </>
            )}
          </form>
        </div>

        {isInterBranch ? (
          <InterBranchExamReport schoolName={schoolName} logoSrc={logoSrc} onPrint={onPrint} />
        ) : null}

        {!isLoading && mode === 'student' && studentSheet ? (
          <div className="print-area overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="exam-sheet-header border-b border-slate-200 px-5 py-4">
              <div className="exam-sheet-header-grid flex flex-wrap items-start justify-between gap-4">
                <div className="exam-sheet-header-left flex min-w-[200px] items-start gap-3">
                  <div className="exam-mark-sheet-logo-wrap shrink-0">
                    <img src={logoSrc} alt="" className="h-10 w-10 object-contain" />
                  </div>
                  <div>
                    <p className="exam-sheet-title text-xs font-semibold uppercase tracking-wider text-indigo-700">
                      STUDENT EXAM ANALYSIS
                    </p>
                    <p className="exam-sheet-printed-at mt-1 text-xs text-slate-500">{printedAt}</p>
                  </div>
                </div>
                <div className="exam-sheet-header-center text-center">
                  <h2 className="exam-sheet-school-name text-lg font-bold text-slate-900">{schoolName}</h2>
                  <p className="exam-sheet-campus-name text-sm font-bold text-slate-600">{campusLabel}</p>
                  {sessionLabel ? (
                    <p className="exam-sheet-session-line text-sm text-slate-600">Session: {sessionLabel}</p>
                  ) : null}
                </div>
                <div className="exam-sheet-header-right text-right text-sm text-slate-600">
                  <p>
                    Class : <span className="font-semibold text-slate-800">{studentSheet.className}</span>
                  </p>
                  <p className="mt-1">
                    Student :{' '}
                    <span className="font-semibold text-slate-800">
                      #{studentSheet.studentId} {studentSheet.studentName}
                    </span>
                  </p>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="print-sheet-table min-w-full text-[13px] leading-snug">
                <thead>
                  <tr className="bg-indigo-50 text-slate-700">
                    <th className="sticky left-0 z-10 bg-indigo-50 px-3 py-2 text-left font-semibold">Subject</th>
                    {(studentSheet.examTypes || []).map((examType) => (
                      <th
                        key={examType.examTypeId}
                        className="px-2 py-2 text-center font-semibold whitespace-nowrap"
                      >
                        {examType.examTypeName}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(studentSheet.subjects || []).map((subject) => (
                    <tr key={subject.subjectId} className="hover:bg-slate-50/70">
                      <td className="sticky left-0 z-10 bg-white px-3 py-1.5 font-medium text-slate-900 whitespace-nowrap">
                        {subject.subjectName || subject.shortName}
                      </td>
                      {(studentSheet.examTypes || []).map((examType) => {
                        const cell = cellByExamType(subject.cells, examType.examTypeId)
                        return (
                          <td
                            key={`${subject.subjectId}-${examType.examTypeId}`}
                            className={`px-2 py-1.5 text-center ${markCellClass(
                              cell?.displayValue,
                              cell?.usesGradeDisplay,
                            )}`}
                          >
                            {cell?.displayValue ?? '—'}
                          </td>
                        )
                      })}
                    </tr>
                  ))}

                  <tr className="summary-row bg-slate-100 text-slate-800">
                    <td className="sticky left-0 z-10 bg-slate-100 px-3 py-1.5 font-semibold">Total</td>
                    {(studentSheet.examTypes || []).map((examType) => {
                      const summary = summaryByExamType(studentSheet.examSummaries, examType.examTypeId)
                      return (
                        <td key={`total-${examType.examTypeId}`} className="px-2 py-1.5 text-center font-semibold">
                          {summary?.hasResult ? `${summary.totalObtained} / ${summary.totalMarks}` : '—'}
                        </td>
                      )
                    })}
                  </tr>
                  <tr className="summary-row bg-slate-100 text-slate-800">
                    <td className="sticky left-0 z-10 bg-slate-100 px-3 py-1.5 font-semibold">Percentage</td>
                    {(studentSheet.examTypes || []).map((examType) => {
                      const summary = summaryByExamType(studentSheet.examSummaries, examType.examTypeId)
                      return (
                        <td key={`pct-${examType.examTypeId}`} className="px-2 py-1.5 text-center font-semibold">
                          {summary?.hasResult ? formatPercentValue(summary.percentage) : '—'}
                        </td>
                      )
                    })}
                  </tr>
                  <tr className="summary-row bg-slate-100 text-slate-800">
                    <td className="sticky left-0 z-10 bg-slate-100 px-3 py-1.5 font-semibold">Grade</td>
                    {(studentSheet.examTypes || []).map((examType) => {
                      const summary = summaryByExamType(studentSheet.examSummaries, examType.examTypeId)
                      return (
                        <td
                          key={`grade-${examType.examTypeId}`}
                          className="px-2 py-1.5 text-center font-semibold text-indigo-700"
                        >
                          {summary?.hasResult ? summary.grade || '—' : '—'}
                        </td>
                      )
                    })}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {!isLoading && mode === 'subject' && subjectSheet ? (
          <div className="print-area overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="exam-sheet-header border-b border-slate-200 px-5 py-4">
              <div className="exam-sheet-header-grid flex flex-wrap items-start justify-between gap-4">
                <div className="exam-sheet-header-left flex min-w-[200px] items-start gap-3">
                  <div className="exam-mark-sheet-logo-wrap shrink-0">
                    <img src={logoSrc} alt="" className="h-10 w-10 object-contain" />
                  </div>
                  <div>
                    <p className="exam-sheet-title text-xs font-semibold uppercase tracking-wider text-indigo-700">
                      SUBJECT EXAM ANALYSIS : {(subjectSheet.subjectName || '').toUpperCase()}
                    </p>
                    <p className="exam-sheet-printed-at mt-1 text-xs text-slate-500">{printedAt}</p>
                  </div>
                </div>
                <div className="exam-sheet-header-center text-center">
                  <h2 className="exam-sheet-school-name text-lg font-bold text-slate-900">{schoolName}</h2>
                  <p className="exam-sheet-campus-name text-sm font-bold text-slate-600">{campusLabel}</p>
                  {sessionLabel ? (
                    <p className="exam-sheet-session-line text-sm text-slate-600">Session: {sessionLabel}</p>
                  ) : null}
                </div>
                <div className="exam-sheet-header-right text-right text-sm text-slate-600">
                  <p>
                    Class : <span className="font-semibold text-slate-800">{subjectSheet.className}</span>
                  </p>
                  <p className="mt-1">
                    Strength : <span className="font-semibold text-slate-800">{subjectSheet.strength}</span>
                  </p>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="print-sheet-table min-w-full text-[13px] leading-snug">
                <thead>
                  <tr className="bg-indigo-50 text-slate-700">
                    <th className="sticky left-0 z-10 bg-indigo-50 px-3 py-2 text-left font-semibold">#</th>
                    <th className="px-3 py-2 text-left font-semibold whitespace-nowrap">Reg no.</th>
                    <th className="min-w-[11rem] px-3 py-2 text-left font-semibold whitespace-nowrap">
                      Student Name
                    </th>
                    {(subjectSheet.examTypes || []).map((examType) => (
                      <th
                        key={examType.examTypeId}
                        className="px-2 py-2 text-center font-semibold whitespace-nowrap"
                      >
                        {examType.examTypeName}
                      </th>
                    ))}
                    <th className="px-2 py-2 text-center font-semibold whitespace-nowrap">Percentage</th>
                  </tr>
                </thead>
                <tbody>
                  {(subjectSheet.students || []).map((student) => (
                    <tr key={student.regId} className="hover:bg-slate-50/70">
                      <td className="sticky left-0 z-10 bg-white px-3 py-1.5 text-slate-600">{student.serial}</td>
                      <td className="px-3 py-1.5 whitespace-nowrap text-slate-700">{student.regId}</td>
                      <td className="px-3 py-1.5 font-medium text-slate-900">{student.studentName}</td>
                      {(subjectSheet.examTypes || []).map((examType) => {
                        const cell = cellByExamType(student.cells, examType.examTypeId)
                        return (
                          <td
                            key={`${student.regId}-${examType.examTypeId}`}
                            className={`px-2 py-1.5 text-center ${markCellClass(
                              cell?.displayValue,
                              cell?.usesGradeDisplay || subjectSheet.usesGradeDisplay,
                            )}`}
                          >
                            {cell?.displayValue ?? '—'}
                          </td>
                        )
                      })}
                      <td className="px-2 py-1.5 text-center text-slate-700">
                        {formatPercentValue(studentSubjectPercentage(student.cells))}
                      </td>
                    </tr>
                  ))}
                  <tr className="summary-row bg-slate-100 text-slate-800">
                    <td colSpan={3} className="sticky left-0 z-10 bg-slate-100 px-3 py-1.5 font-semibold">
                      Percentage
                    </td>
                    {(subjectSheet.examTypes || []).map((examType) => (
                      <td
                        key={`pct-${examType.examTypeId}`}
                        className="px-2 py-1.5 text-center font-semibold"
                      >
                        {formatPercentValue(
                          examTypeSubjectPercentage(subjectSheet.students, examType.examTypeId),
                        )}
                      </td>
                    ))}
                    <td />
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {!isLoading && mode === 'overall' && overallSheet ? (
          <div className="print-area overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="exam-sheet-header border-b border-slate-200 px-5 py-4">
              <div className="exam-sheet-header-grid flex flex-wrap items-start justify-between gap-4">
                <div className="exam-sheet-header-left flex min-w-[200px] items-start gap-3">
                  <div className="exam-mark-sheet-logo-wrap shrink-0">
                    <img src={logoSrc} alt="" className="h-10 w-10 object-contain" />
                  </div>
                  <div>
                    <p className="exam-sheet-title text-xs font-semibold uppercase tracking-wider text-indigo-700">
                      OVERALL EXAM ANALYSIS
                    </p>
                    <p className="exam-sheet-printed-at mt-1 text-xs text-slate-500">{printedAt}</p>
                  </div>
                </div>
                <div className="exam-sheet-header-center text-center">
                  <h2 className="exam-sheet-school-name text-lg font-bold text-slate-900">{schoolName}</h2>
                  <p className="exam-sheet-campus-name text-sm font-bold text-slate-600">{campusLabel}</p>
                  {sessionLabel ? (
                    <p className="exam-sheet-session-line text-sm text-slate-600">Session: {sessionLabel}</p>
                  ) : null}
                </div>
                <div className="exam-sheet-header-right text-right text-sm text-slate-600">
                  <p>
                    Class : <span className="font-semibold text-slate-800">{overallSheet.className}</span>
                  </p>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="print-sheet-table min-w-full text-[13px] leading-snug">
                <thead>
                  <tr className="bg-indigo-50 text-slate-700">
                    <th className="sticky left-0 z-10 bg-indigo-50 px-3 py-2 text-left font-semibold">Subject</th>
                    {(overallSheet.examTypes || []).map((examType) => (
                      <th
                        key={examType.examTypeId}
                        className="px-2 py-2 text-center font-semibold whitespace-nowrap"
                      >
                        {examType.examTypeName}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(overallSheet.subjects || []).map((subject) => (
                    <tr key={subject.subjectId} className="hover:bg-slate-50/70">
                      <td className="sticky left-0 z-10 bg-white px-3 py-1.5 font-medium text-slate-900 whitespace-nowrap">
                        {subject.subjectName || subject.shortName}
                      </td>
                      {(overallSheet.examTypes || []).map((examType) => (
                        <td
                          key={`${subject.subjectId}-${examType.examTypeId}`}
                          className="px-2 py-1.5 text-center font-semibold text-slate-800"
                        >
                          {formatPercentValue(subject.percentages?.[examType.examTypeId])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>
    </CampusShell>
  )
}
