import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ClipboardList,
  LayoutTemplate,
  FileOutput,
  FilePlus,
  FolderOpen,
  Loader2,
  Pencil,
  Plus,
  Printer,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import 'katex/dist/katex.min.css'
import 'katex/contrib/mhchem'
import Select from 'react-select'
import AcademicFormulaInsertToolbar from '../../../components/academics/AcademicFormulaInsertToolbar.jsx'
import AcademicQuestionMathField from '../../../components/academics/AcademicQuestionMathField.jsx'
import {
  looksLikeChemistryText,
  looksLikeScientificProseText,
  normalizePastedChemistryText,
  normalizePastedScientificProseText,
} from '../../../components/academics/academicQuestionLatexUtils.js'
import { Link, useSearchParams } from 'react-router-dom'
import QuestionStemImage from '../../../components/academics/QuestionStemImage.jsx'
import ExamPaperMathText from './examPaperMathText.jsx'
import ExamPaperRichTextField, {
  ExamPaperRichView,
  examPaperRichHtmlToPlain,
} from './examPaperRichTextField.jsx'
import {
  buildPrintSpacingStyle,
  DEFAULT_EXAM_SECTION_FONT_PX,
  EXAM_SECTION_FONT_SIZE_OPTIONS,
  hasAnySectionFontTweak,
  hasPrintSpacingTweaks,
  resolveSectionFontSizePx,
  sectionHasCustomFontSize,
} from './examPaperRichTextUtils.js'
import { useAcademicInstituteSettings } from '../../../contexts/AcademicInstituteSettingsContext'
import {
  getAcademicChapters,
  getAcademicClasses,
  getAcademicSubjects,
} from '../../../services/academicCatalogService'
import { getAcademicExamTitles } from '../../../services/academicExamTitleService'
import {
  createAcademicExamPaperFromSelection,
  deleteAcademicExamPaper,
  getExamQuestionPool,
  getAcademicExamPaperById,
  getAcademicExamPapers,
  getExamQuestionAvailability,
  randomizeAcademicExamPaperFromChapters,
  updateAcademicExamPaperFromSelection,
  updateAcademicExamPaperPrintAdjustments,
} from '../../../services/academicExamMakerServiceWithSafety'
import { toast } from 'sonner'
import {
  emptyPrintTweaksState,
  printAdjustmentsFromApi,
  printAdjustmentsToApi,
} from './examPaperPrintAdjustments.js'
import { INTEGER_INPUT_ATTRS, readIntegerInput } from '../../../utils/numericInput.js'
import { useExamMakerAutoSave } from '../../../hooks/useExamMakerAutoSave'
import { useExamMakerUnsavedGuard } from '../../../hooks/useExamMakerUnsavedGuard'
import {
  applyQuestionOrderChange,
  resequenceQuestionOrders,
} from './examMakerQuestionOrder'
import { buildEditorSnapshot } from './examMakerWorkspaceSnapshot'
import { normalizePaperName, paperNamesMatch } from './examMakerPaperName'
import {
  buildSectionConfigWithOptional,
  clampOptionalAttemptCount,
  clearSectionOptionalConfig,
  computePreviewTotalMarks,
  defaultSectionHeading,
  defaultSectionInstruction,
  formatExamDurationLabel,
  formatExamTitleForPrint,
  formatIndividualMarks,
  formatLaqQuestionLabel,
  formatPaperNameForDisplay,
  formatSectionRomanLabel,
  formatSubQuestionLabel,
  inferSectionDisplayMode,
  inferSectionMarksDisplay,
  normalizeSubQuestionNumbering,
  parseLaqParts,
  resolveSectionBannerLabel,
  resolveSectionHeadingDisplay,
  resolveSectionMarksPresentation,
  sectionSupportsOptionalQuestions,
} from './examPaperPrintHelpers'
import {
  catalogQuestionTypesForExam,
  defaultCatalogFilterType,
  defaultMarksForQuestionType,
  defaultSectionKeyForQuestionType,
  DEFAULT_OBJECTIVE_HEADER_NOTE,
  EXAM_TYPE,
  formatExamTypeDisplay,
  formatExamTypeShort,
  isDefaultObjectiveHeaderNote,
  isObjectiveExamType,
  isQuestionTypeAllowedForExam,
  isSubjectiveExamType,
  normalizeExamTypeOption,
  QUESTION_TYPE,
} from './examMakerExamTypes'
import LanguageExamPaperBlock from './LanguageExamPaperBlock.jsx'
import {
  countExamItems,
  defaultMarksForLanguageBlock,
  isLanguageKindAllowedForExam,
  isObjectiveLanguageKind,
  isLanguageProfile,
  kindsForProfile,
  languageBodyPrintLines,
  parseBody,
  resolveLanguageBlockMarks,
  structureLabel,
  summarizeBody,
} from '../questions/languageQuestionStructures'

function instituteLogoToSrc(logo) {
  if (!logo || typeof logo !== 'string') return ''
  const trimmed = logo.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('data:')) return trimmed
  return `data:image/png;base64,${trimmed}`
}

const createSectionConfig = (
  sectionKey,
  sectionName,
  headingText,
  instructionText,
  marksDisplayText,
  optionalQuestionsEnabled = false,
  optionalQuestionsAttemptCount = null,
) => ({
  sectionKey,
  sectionName,
  headingText,
  instructionText,
  marksDisplayText,
  optionalQuestionsEnabled: Boolean(optionalQuestionsEnabled),
  optionalQuestionsAttemptCount:
    optionalQuestionsAttemptCount == null ? null : Number(optionalQuestionsAttemptCount),
})

const SECTION_KEY_REGEX = /^Q(\d+)$/i
const CATALOG_TYPE_OPTIONS = [
  { value: QUESTION_TYPE.MCQ, label: 'MCQ' },
  { value: QUESTION_TYPE.SAQ, label: 'SAQ' },
  { value: QUESTION_TYPE.LAQ, label: 'LAQ' },
  { value: QUESTION_TYPE.NUMERICAL, label: 'Numerical' },
]
const getSectionNumber = (sectionKey) => {
  const match = `${sectionKey || ''}`.trim().match(SECTION_KEY_REGEX)
  return match ? Number(match[1]) : null
}
const getSectionPreviewRows = (sectionKey, selectedWithDetails) =>
  selectedWithDetails
    .filter((item) => (item.section || 'Q1') === sectionKey)
    .map((item) => ({
      marks: Number(item.marks || 0),
      type: item.question?.type,
    }))

const PRINT_SPACING_MIN_STEP = -4
const PRINT_SPACING_MAX_STEP = 6

const hasMathLikePasteContent = (value) => Boolean(value?.trim())

function PopupLoader({ open, text }) {
  if (!open) return null

  return (
    <div
      role="presentation"
      className="print-hidden fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/35 p-4 backdrop-blur-sm"
    >
      <div
        role="status"
        aria-live="polite"
        className="flex w-full max-w-xs flex-col items-center gap-3 rounded-2xl bg-white px-6 py-7 text-center shadow-2xl ring-1 ring-slate-200"
      >
        <Loader2 size={34} className="animate-spin text-indigo-600" />
        <p className="text-base font-semibold text-slate-900">{text}</p>
      </div>
    </div>
  )
}

const DOCX_NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"'

const escapeXml = (value) =>
  `${value ?? ''}`
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

const stripHtml = (value) => `${value ?? ''}`.replace(/<[^>]*>/g, '').trim()

const docxTextRun = (text, { bold = false, size = null, underline = false } = {}) => {
  const safeText = escapeXml(text)
  const runProps =
    bold || size || underline
      ? `<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>${bold ? '<w:b/>' : ''}${underline ? '<w:u w:val="single"/>' : ''}${size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : ''}</w:rPr>`
      : '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/></w:rPr>'
  return `<w:r>${runProps}<w:t xml:space="preserve">${safeText}</w:t></w:r>`
}

const docxParagraph = (runs = [], { align = '', spacingAfter = 80, rtl = false } = {}) => {
  const jc = align ? `<w:jc w:val="${align}"/>` : ''
  return `<w:p><w:pPr>${jc}${rtl ? '<w:bidi/>' : ''}<w:spacing w:after="${spacingAfter}"/></w:pPr>${runs.join('')}</w:p>`
}

const docxQuestionLine = (label, text, marks = '') =>
  docxParagraph([
    docxTextRun(`${label} `, { bold: true }),
    docxTextRun(text),
    marks ? docxTextRun(`     ${marks}`) : '',
  ])

const docxImageRun = () => `
  <w:r>
    <w:drawing>
      <wp:inline distT="0" distB="0" distL="0" distR="0">
        <wp:extent cx="914400" cy="914400"/>
        <wp:effectExtent l="0" t="0" r="0" b="0"/>
        <wp:docPr id="1" name="School logo"/>
        <wp:cNvGraphicFramePr/>
        <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
            <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
              <pic:nvPicPr><pic:cNvPr id="0" name="School logo"/><pic:cNvPicPr/></pic:nvPicPr>
              <pic:blipFill><a:blip r:embed="rIdLogo"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
              <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
            </pic:pic>
          </a:graphicData>
        </a:graphic>
      </wp:inline>
    </w:drawing>
  </w:r>`

const docxTitleHeader = ({ schoolName, examTitle, hasLogo }) => `
  <w:tbl>
    <w:tblPr><w:tblW w:w="10000" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders></w:tblPr>
    <w:tr>
      <w:tc><w:tcPr><w:tcW w:w="3300" w:type="dxa"/></w:tcPr>
        ${hasLogo ? docxParagraph([docxImageRun()], { align: 'right', spacingAfter: 0 }) : ''}
      </w:tc>
      <w:tc><w:tcPr><w:tcW w:w="4700" w:type="dxa"/></w:tcPr>
        ${docxParagraph([docxTextRun(schoolName, { bold: true, size: 32, underline: true })], { align: 'center', spacingAfter: 20 })}
        ${docxParagraph([docxTextRun(examTitle, { bold: true, size: 20 })], { align: 'center', spacingAfter: 160 })}
      </w:tc>
      <w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>${docxParagraph([docxTextRun('')], { spacingAfter: 0 })}</w:tc>
    </w:tr>
  </w:tbl>`

const docxSectionHeadingTable = ({ prefix, body, marksText }) => `
  <w:tbl>
    <w:tblPr><w:tblW w:w="10000" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders></w:tblPr>
    <w:tr>
      <w:tc><w:tcPr><w:tcW w:w="8200" w:type="dxa"/></w:tcPr>
        ${docxParagraph([
          docxTextRun(prefix, { bold: true }),
          body ? docxTextRun(` ${body}`, { bold: true }) : '',
        ], { spacingAfter: 80 })}
      </w:tc>
      <w:tc><w:tcPr><w:tcW w:w="1800" w:type="dxa"/></w:tcPr>
        ${docxParagraph([docxTextRun(marksText || '', { bold: true })], { align: 'right', spacingAfter: 80 })}
      </w:tc>
    </w:tr>
  </w:tbl>`

const docxMetaTable = ({ subject, className, marks, time }) => `
  <w:tbl>
    <w:tblPr><w:tblW w:w="10000" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders></w:tblPr>
    <w:tr>
      <w:tc><w:tcPr><w:tcW w:w="5000" w:type="dxa"/></w:tcPr>
        ${docxParagraph([docxTextRun('Subject: ', { bold: true }), docxTextRun(subject)])}
        ${docxParagraph([docxTextRun('Class: ', { bold: true }), docxTextRun(className)])}
      </w:tc>
      <w:tc><w:tcPr><w:tcW w:w="5000" w:type="dxa"/></w:tcPr>
        ${docxParagraph([docxTextRun('Marks: ', { bold: true }), docxTextRun(marks)], { align: 'right' })}
        ${docxParagraph([docxTextRun('Time: ', { bold: true }), docxTextRun(time)], { align: 'right' })}
      </w:tc>
    </w:tr>
  </w:tbl>`

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

const crc32 = (bytes) => {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

const writeUint16 = (view, offset, value) => {
  view.setUint16(offset, value, true)
  return offset + 2
}

const writeUint32 = (view, offset, value) => {
  view.setUint32(offset, value >>> 0, true)
  return offset + 4
}

const createStoredZipBlob = (files) => {
  const encoder = new TextEncoder()
  const prepared = files.map((file) => ({
    nameBytes: encoder.encode(file.name),
    dataBytes: file.contentBytes || encoder.encode(file.content),
    crc: 0,
    offset: 0,
  }))

  prepared.forEach((file) => {
    file.crc = crc32(file.dataBytes)
  })

  const localSize = prepared.reduce((sum, file) => sum + 30 + file.nameBytes.length + file.dataBytes.length, 0)
  const centralSize = prepared.reduce((sum, file) => sum + 46 + file.nameBytes.length, 0)
  const totalSize = localSize + centralSize + 22
  const buffer = new ArrayBuffer(totalSize)
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  let offset = 0

  prepared.forEach((file) => {
    file.offset = offset
    offset = writeUint32(view, offset, 0x04034b50)
    offset = writeUint16(view, offset, 20)
    offset = writeUint16(view, offset, 0x0800)
    offset = writeUint16(view, offset, 0)
    offset = writeUint16(view, offset, 0)
    offset = writeUint16(view, offset, 0)
    offset = writeUint32(view, offset, file.crc)
    offset = writeUint32(view, offset, file.dataBytes.length)
    offset = writeUint32(view, offset, file.dataBytes.length)
    offset = writeUint16(view, offset, file.nameBytes.length)
    offset = writeUint16(view, offset, 0)
    bytes.set(file.nameBytes, offset)
    offset += file.nameBytes.length
    bytes.set(file.dataBytes, offset)
    offset += file.dataBytes.length
  })

  const centralOffset = offset
  prepared.forEach((file) => {
    offset = writeUint32(view, offset, 0x02014b50)
    offset = writeUint16(view, offset, 20)
    offset = writeUint16(view, offset, 20)
    offset = writeUint16(view, offset, 0x0800)
    offset = writeUint16(view, offset, 0)
    offset = writeUint16(view, offset, 0)
    offset = writeUint16(view, offset, 0)
    offset = writeUint32(view, offset, file.crc)
    offset = writeUint32(view, offset, file.dataBytes.length)
    offset = writeUint32(view, offset, file.dataBytes.length)
    offset = writeUint16(view, offset, file.nameBytes.length)
    offset = writeUint16(view, offset, 0)
    offset = writeUint16(view, offset, 0)
    offset = writeUint16(view, offset, 0)
    offset = writeUint16(view, offset, 0)
    offset = writeUint32(view, offset, 0)
    offset = writeUint32(view, offset, file.offset)
    bytes.set(file.nameBytes, offset)
    offset += file.nameBytes.length
  })

  offset = writeUint32(view, offset, 0x06054b50)
  offset = writeUint16(view, offset, 0)
  offset = writeUint16(view, offset, 0)
  offset = writeUint16(view, offset, prepared.length)
  offset = writeUint16(view, offset, prepared.length)
  offset = writeUint32(view, offset, centralSize)
  offset = writeUint32(view, offset, centralOffset)
  writeUint16(view, offset, 0)

  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  })
}

const imageDataUrlToDocxImage = (src) => {
  const match = `${src || ''}`.match(/^data:image\/(png|jpe?g);base64,(.+)$/i)
  if (!match) return null
  const extension = match[1].toLowerCase().startsWith('jp') ? 'jpg' : 'png'
  const binary = atob(match[2])
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return { extension, bytes }
}

const createDocxBlob = (documentBodyXml, logoSrc = '') => {
  const logo = imageDataUrlToDocxImage(logoSrc)
  const files = [
    {
      name: '[Content_Types].xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${logo ? `<Default Extension="${logo.extension}" ContentType="image/${logo.extension === 'jpg' ? 'jpeg' : 'png'}"/>` : ''}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      content:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    },
    {
      name: 'word/document.xml',
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${DOCX_NS}><w:body>${documentBodyXml}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="720" w:right="600" w:bottom="720" w:left="600" w:header="360" w:footer="360" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    },
  ]

  if (logo) {
    files.push({
      name: 'word/_rels/document.xml.rels',
      content:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.${logo.extension}"/></Relationships>`,
    })
    files.push({
      name: `word/media/logo.${logo.extension}`,
      contentBytes: logo.bytes,
    })
  }

  return createStoredZipBlob(files)
}

const downloadBlob = (blob, fileName) => {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function AcademicExamMakerMinimalPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const { instituteSettings } = useAcademicInstituteSettings()
  const instituteLogoSrc = useMemo(
    () => instituteLogoToSrc(instituteSettings?.instituteLogo),
    [instituteSettings?.instituteLogo],
  )
  const [classes, setClasses] = useState([])
  const [subjects, setSubjects] = useState([])
  const [examTitles, setExamTitles] = useState([])
  const [generatedPapers, setGeneratedPapers] = useState([])
  const [selectedPaper, setSelectedPaper] = useState(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isGeneratingFromSelection, setIsGeneratingFromSelection] = useState(false)
  const [isPoolLoading, setIsPoolLoading] = useState(false)
  const [isPreviewOpen, setIsPreviewOpen] = useState(false)
  const [previewEditMode, setPreviewEditMode] = useState(false)
  const [printTweaks, setPrintTweaks] = useState(emptyPrintTweaksState)
  const [isSavingPrintLayout, setIsSavingPrintLayout] = useState(false)
  const [printEditTarget, setPrintEditTarget] = useState(null)
  const [printEditDraft, setPrintEditDraft] = useState('')
  const [printMathFieldSession, setPrintMathFieldSession] = useState(0)
  const printMathFieldRef = useRef(null)
  const [isCatalogModalOpen, setIsCatalogModalOpen] = useState(false)
  const [isAutoMakerOpen, setIsAutoMakerOpen] = useState(false)
  const [isAutoWarningOpen, setIsAutoWarningOpen] = useState(false)
  const [sectionConfigEditorKey, setSectionConfigEditorKey] = useState('')
  const [isRandomizingPaper, setIsRandomizingPaper] = useState(false)
  const [isAutoAvailabilityLoading, setIsAutoAvailabilityLoading] = useState(false)
  const [isPaperSetupOpen, setIsPaperSetupOpen] = useState(false)
  const [chapters, setChapters] = useState([])
  const [isChaptersLoading, setIsChaptersLoading] = useState(false)
  const [catalogChapterId, setCatalogChapterId] = useState('')
  const [autoChapterPlan, setAutoChapterPlan] = useState({})
  const [autoQuestionAvailability, setAutoQuestionAvailability] = useState({})
  const [autoMakerAlert, setAutoMakerAlert] = useState('')
  /** After "New Exam": no auto-preload on dropdowns until user confirms setup in the modal */
  const [suppressPaperPreload, setSuppressPaperPreload] = useState(false)
  const [isGeneratedPapersOpen, setIsGeneratedPapersOpen] = useState(false)
  const [generatedPapersSearch, setGeneratedPapersSearch] = useState('')
  const [generatedPapersSubject, setGeneratedPapersSubject] = useState('')
  const [paperPendingDelete, setPaperPendingDelete] = useState(null)
  const [deletingPaperId, setDeletingPaperId] = useState(null)
  const [pendingDestructiveAction, setPendingDestructiveAction] = useState(null)
  const [isSavingBeforeLeave, setIsSavingBeforeLeave] = useState(false)
  const [popupLoaderText, setPopupLoaderText] = useState('')
  const [questionPool, setQuestionPool] = useState([])
  const [selectedQuestions, setSelectedQuestions] = useState([])
  const [sectionConfigs, setSectionConfigs] = useState([])
  const [poolFilters, setPoolFilters] = useState({
    type: defaultCatalogFilterType(EXAM_TYPE.OBJECTIVE),
    category: 'all',
    structureKind: 'all',
    search: '',
  })
  const [debouncedPoolSearch, setDebouncedPoolSearch] = useState('')
  const [error, setError] = useState('')
  const [form, setForm] = useState({
    classId: '',
    subjectId: '',
    schoolName: 'SCIENCE BASE SCHOOL®',
    schoolLogoUrl: '',
    examTitleId: '',
    paperName: '',
    examType: EXAM_TYPE.OBJECTIVE,
    sessionLabel: '2026-27',
    durationMinutes: 20,
    headerNote: DEFAULT_OBJECTIVE_HEADER_NOTE,
    instructions: 'Attempt according to section instructions.',
    footerNote: '',
    showSectionNames: false,
    subQuestionNumberingStyle: 'roman',
    wrapQuestionMarksInParentheses: false,
  })
  const preloadKeyRef = useRef('')
  const openPaperRequestIdRef = useRef(0)
  const loadInitialRequestIdRef = useRef(0)
  const initialPapersModalShownRef = useRef(false)
  const cleanSnapshotRef = useRef(null)
  const initialBaselineDoneRef = useRef(false)
  const pendingPaperBaselineSyncIdRef = useRef(null)
  const chapterRequestPromiseRef = useRef(null)
  const [baselineVersion, setBaselineVersion] = useState(0)

  const { clearDraft } = useExamMakerAutoSave(form, selectedQuestions, sectionConfigs)

  const markWorkspaceSaved = useCallback((snapshot) => {
    cleanSnapshotRef.current = snapshot
    setBaselineVersion((version) => version + 1)
  }, [])

  const isWorkspaceDirty = useMemo(() => {
    if (cleanSnapshotRef.current === null) return false
    return (
      buildEditorSnapshot(form, selectedQuestions, sectionConfigs) !== cleanSnapshotRef.current
    )
  }, [form, selectedQuestions, sectionConfigs, baselineVersion])

  const classOptions = useMemo(() => classes.map((item) => ({ value: item.id, label: item.className })), [classes])
  const subjectOptions = useMemo(
    () =>
      subjects.map((item) => ({
        value: item.id,
        label: item.subjectName,
        catalogProfile: item.catalogProfile || 'standard',
        isChapterIndependent: item.isChapterIndependent || false,
      })),
    [subjects],
  )
  const examTitleOptions = useMemo(
    () => examTitles.map((item) => ({ value: item.id, label: item.title })),
    [examTitles],
  )

  const selectedClass = useMemo(
    () => classOptions.find((option) => option.value === Number(form.classId)) || null,
    [classOptions, form.classId],
  )
  const selectedSubject = useMemo(
    () => subjectOptions.find((option) => option.value === Number(form.subjectId)) || null,
    [subjectOptions, form.subjectId],
  )
  const activeCatalogProfile = selectedSubject?.catalogProfile || 'standard'
  const isChapterIndependent = selectedSubject?.isChapterIndependent === true
  const canBrowseCatalog = isChapterIndependent || Boolean(catalogChapterId)
  const isLanguageExamSubject = isLanguageProfile(activeCatalogProfile)
  const languageKindFilterOptions = useMemo(
    () => kindsForProfile(activeCatalogProfile),
    [activeCatalogProfile],
  )
  const selectedExamTitle = useMemo(
    () => examTitleOptions.find((option) => option.value === Number(form.examTitleId)) || null,
    [examTitleOptions, form.examTitleId],
  )
  const hasActiveExamWorkspace = useMemo(
    () =>
      Boolean(selectedPaper) ||
      selectedQuestions.length > 0 ||
      Boolean(form.classId && form.subjectId && form.examTitleId && normalizePaperName(form.paperName)),
    [form.classId, form.examTitleId, form.paperName, form.subjectId, selectedPaper, selectedQuestions.length],
  )

  const filteredGeneratedPapers = useMemo(() => {
    const tokens = generatedPapersSearch.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!tokens.length) return generatedPapers
    return generatedPapers.filter((paper) => {
      const typeShort = formatExamTypeShort(paper.examType).toLowerCase()
      const typeLong = formatExamTypeDisplay(paper.examType).toLowerCase()
      const haystack = [
        paper.paperName,
        paper.className,
        paper.subjectName,
        paper.examTitle,
        paper.sessionLabel,
        typeShort,
        typeLong,
        EXAM_TYPE.OBJECTIVE,
        EXAM_TYPE.SUBJECTIVE,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return tokens.every((t) => haystack.includes(t))
    })
  }, [generatedPapers, generatedPapersSearch])

  const generatedPapersBySubject = useMemo(() => {
    const bySubject = new Map()
    filteredGeneratedPapers.forEach((paper) => {
      const subjectKey = `${paper.subjectName || ''}`.trim() || 'Other'
      if (!bySubject.has(subjectKey)) bySubject.set(subjectKey, [])
      bySubject.get(subjectKey).push(paper)
    })

    return [...bySubject.entries()]
      .sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
      .map(([subjectName, papers]) => ({
        subjectName,
        papers: [...papers].sort((a, b) => {
          const aTime = a.createdOn ? new Date(a.createdOn).getTime() : 0
          const bTime = b.createdOn ? new Date(b.createdOn).getTime() : 0
          return bTime - aTime
        }),
      }))
  }, [filteredGeneratedPapers])

  const activeGeneratedSubject =
    generatedPapersBySubject.find((group) => group.subjectName === generatedPapersSubject)?.subjectName ||
    generatedPapersBySubject[0]?.subjectName ||
    ''
  const activeGeneratedSubjectPapers =
    generatedPapersBySubject.find((group) => group.subjectName === activeGeneratedSubject)?.papers ?? []

  const closeGeneratedPapersModal = () => {
    if (deletingPaperId) return
    setGeneratedPapersSearch('')
    setPaperPendingDelete(null)
    setIsGeneratedPapersOpen(false)
  }

  const openGeneratedPapersModal = () => {
    const preferred =
      `${selectedPaper?.subjectName || ''}`.trim() || `${selectedSubject?.label || ''}`.trim()
    if (preferred) setGeneratedPapersSubject(preferred)
    setIsGeneratedPapersOpen(true)
  }
  const draftExamTitleLabel = useMemo(() => {
    if (selectedPaper?.examTitle) return selectedPaper.examTitle
    if (selectedExamTitle?.label) return selectedExamTitle.label
    return ''
  }, [selectedExamTitle?.label, selectedPaper?.examTitle])

  const poolScoped = useMemo(() => questionPool, [questionPool])
  const questionPoolById = useMemo(() => {
    const map = new Map()
    questionPool.forEach((question) => map.set(question.id, question))
    return map
  }, [questionPool])
  const selectedQuestionIds = useMemo(
    () => new Set(selectedQuestions.map((item) => item.questionId)),
    [selectedQuestions],
  )

  const isPrintLayoutDirty = useMemo(() => {
    const ids = [...selectedQuestionIds]
    const saved = printAdjustmentsToApi(
      printAdjustmentsFromApi(selectedPaper?.printAdjustments),
      ids,
    )
    const current = printAdjustmentsToApi(printTweaks, ids)
    return JSON.stringify(saved ?? null) !== JSON.stringify(current ?? null)
  }, [printTweaks, selectedPaper?.printAdjustments, selectedQuestionIds])

  const hasSessionChangesToSave = isWorkspaceDirty || isPrintLayoutDirty

  const selectedWithDetails = useMemo(() => {
    return selectedQuestions
      .map((item) => ({
        ...item,
        question: questionPoolById.get(item.questionId) || item.question || null,
      }))
      .sort((a, b) => Number(a.questionOrder) - Number(b.questionOrder))
  }, [questionPoolById, selectedQuestions])

  const previewQuestions = useMemo(
    () =>
      selectedWithDetails.map((item) => ({
        id: item.questionId,
        order: Number(item.questionOrder),
        section: item.section || 'Q1',
        marks:
          isLanguageExamSubject &&
          item.question?.structureKind &&
          item.question.structureKind !== 'standard'
            ? resolveLanguageBlockMarks(
                item.question.structureKind,
                item.question?.bodyJson,
                item.marks,
                activeCatalogProfile === 'language',
              )
            : Number(item.marks),
        type: item.question?.type,
        category: item.question?.category,
        chapterId: item.question?.chapterId,
        descriptionText: item.question?.descriptionText,
        stemImage: item.question?.stemImage,
        mcqOpt1: item.question?.mcqOpt1,
        mcqOpt2: item.question?.mcqOpt2,
        mcqOpt3: item.question?.mcqOpt3,
        mcqOpt4: item.question?.mcqOpt4,
        structureKind: item.question?.structureKind,
        bodyJson: item.question?.bodyJson,
      })),
    [isLanguageExamSubject, activeCatalogProfile, selectedWithDetails],
  )

  const applyQuestionPrintTweaks = useCallback(
    (question) => {
      const tweak = printTweaks.questions?.[question.id]
      if (!tweak) return question
      return {
        ...question,
        descriptionText:
          tweak.descriptionText !== undefined ? tweak.descriptionText : question.descriptionText,
        mcqOpt1: tweak.mcqOpt1 !== undefined ? tweak.mcqOpt1 : question.mcqOpt1,
        mcqOpt2: tweak.mcqOpt2 !== undefined ? tweak.mcqOpt2 : question.mcqOpt2,
        mcqOpt3: tweak.mcqOpt3 !== undefined ? tweak.mcqOpt3 : question.mcqOpt3,
        mcqOpt4: tweak.mcqOpt4 !== undefined ? tweak.mcqOpt4 : question.mcqOpt4,
      }
    },
    [printTweaks.questions],
  )

  const displayQuestions = useMemo(
    () => previewQuestions.map((q) => applyQuestionPrintTweaks(q)),
    [applyQuestionPrintTweaks, previewQuestions],
  )

  const groupedPreviewQuestions = useMemo(() => {
    if (!displayQuestions.length) return []
    const groups = new Map()
    displayQuestions.forEach((q) => {
      const key = q.section || 'Section'
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(q)
    })
    return [...groups.entries()].map(([section, questions]) => [
      section,
      [...questions].sort((a, b) => Number(a.order) - Number(b.order)),
    ])
  }, [displayQuestions])

  const resolveCatalogRowMarks = useCallback(
    (item) => {
      if (!isLanguageExamSubject) return Number(item.marks || 0)
      const kind = item.question?.structureKind
      if (!kind || kind === 'standard') return Number(item.marks || 0)
      return resolveLanguageBlockMarks(kind, item.question?.bodyJson, item.marks, activeCatalogProfile === 'language')
    },
    [isLanguageExamSubject, activeCatalogProfile],
  )

  const previewTotalMarks = useMemo(() => {
    const rows = isLanguageExamSubject
      ? selectedWithDetails.map((item) => ({ ...item, marks: resolveCatalogRowMarks(item) }))
      : selectedWithDetails
    return computePreviewTotalMarks(rows, sectionConfigs)
  }, [isLanguageExamSubject, resolveCatalogRowMarks, sectionConfigs, selectedWithDetails])

  const sectionOptions = useMemo(() => {
    const fromConfigs = sectionConfigs.map((item) => `${item.sectionKey || ''}`.trim()).filter(Boolean)
    const fromSelected = selectedQuestions.map((item) => `${item.section || ''}`.trim()).filter(Boolean)
    const existing = [...new Set([...fromConfigs, ...fromSelected])]

    const maxSectionNo = existing
      .map((key) => getSectionNumber(key))
      .filter((value) => Number.isFinite(value))
      .reduce((max, value) => Math.max(max, Number(value)), 0)

    const sequentialLimit = Math.max(2, maxSectionNo + 1)
    const procedural = Array.from({ length: sequentialLimit }, (_, index) => `Q${index + 1}`)
    const all = [...new Set([...procedural, ...existing])]

    return all.map((value) => ({
      value,
      label: formatSectionRomanLabel(value),
    }))
  }, [sectionConfigs, selectedQuestions])

  const catalogTypesForCurrentExam = useMemo(
    () => catalogQuestionTypesForExam(form.examType),
    [form.examType],
  )
  const autoQuestionTypes = useMemo(() => catalogQuestionTypesForExam(form.examType), [form.examType])
  const autoPlanTotal = useMemo(
    () =>
      Object.values(autoChapterPlan).reduce(
        (total, item) =>
          total +
          Number(item?.mcqCount || 0) +
          Number(item?.saqCount || 0) +
          Number(item?.laqCount || 0),
        0,
      ),
    [autoChapterPlan],
  )
  const autoAvailabilityIssues = useMemo(() => {
    const issues = []
    chapters.forEach((chapter) => {
      const plan = autoChapterPlan[chapter.id] || {}
      const available = autoQuestionAvailability[chapter.id] || {}
      const checks = [
        { field: 'mcqCount', label: 'MCQ', enabled: autoQuestionTypes.includes(QUESTION_TYPE.MCQ) },
        { field: 'saqCount', label: 'SAQ', enabled: autoQuestionTypes.includes(QUESTION_TYPE.SAQ) },
        { field: 'laqCount', label: 'LAQ', enabled: autoQuestionTypes.includes(QUESTION_TYPE.LAQ) },
      ]

      checks.forEach((check) => {
        if (!check.enabled) return
        const requested = Number(plan[check.field] || 0)
        const countAvailable = Number(available[check.field] || 0)
        if (requested > countAvailable) {
          issues.push({
            chapterId: chapter.id,
            chapterNo: chapter.chapterNo,
            chapterName: chapter.chapterName,
            label: check.label,
            requested,
            available: countAvailable,
          })
        }
      })
    })
    return issues
  }, [autoChapterPlan, autoQuestionAvailability, autoQuestionTypes, chapters])

  useEffect(() => {
    if (!isAutoMakerOpen || isAutoAvailabilityLoading || autoAvailabilityIssues.length === 0) return
    const firstIssue = autoAvailabilityIssues[0]
    setAutoMakerAlert(
      `Chapter ${firstIssue.chapterNo} has only ${firstIssue.available} ${firstIssue.label} question${firstIssue.available === 1 ? '' : 's'}, but ${firstIssue.requested} were requested.`,
    )
  }, [autoAvailabilityIssues, isAutoAvailabilityLoading, isAutoMakerOpen])

  const sectionConfigMap = useMemo(() => {
    const map = new Map()
    sectionConfigs.forEach((item) => map.set(item.sectionKey, item))
    return map
  }, [sectionConfigs])

  const mapPaperToSectionConfigs = (paper) =>
    (paper.sections || []).map((x) =>
      createSectionConfig(
        x.sectionKey || '',
        x.sectionName || '',
        x.headingText || '',
        x.instructionText || '',
        x.marksDisplayText || '',
        x.optionalQuestionsEnabled,
        x.optionalQuestionsAttemptCount,
      ),
    )

  const mapPaperToSelectedQuestions = (paper) =>
    (paper.questions || []).map((question) => ({
      questionId: question.id,
      questionOrder: Number(question.order || 1),
      section: question.section || 'Q1',
      marks: Number(question.marks || 1),
      question: {
        id: question.id,
        type: question.type,
        category: question.category,
        chapterId: question.chapterId,
        descriptionText: question.descriptionText,
        stemImage: question.stemImage,
        mcqOpt1: question.mcqOpt1,
        mcqOpt2: question.mcqOpt2,
        mcqOpt3: question.mcqOpt3,
        mcqOpt4: question.mcqOpt4,
        structureKind: question.structureKind,
        bodyJson: question.bodyJson,
      },
    }))

  const getPaperSlotKey = (classId, subjectId, examTitleId, examType) =>
    `${Number(classId) || 0}|${Number(subjectId) || 0}|${Number(examTitleId) || 0}|${normalizeExamTypeOption(examType)}`

  const getPaperKey = (classId, subjectId, examTitleId, examType, paperName) => {
    const normalizedName = normalizePaperName(paperName).toLowerCase()
    if (!normalizedName) return ''
    return `${getPaperSlotKey(classId, subjectId, examTitleId, examType)}|${normalizedName}`
  }

  const getPapersInSlot = (classId, subjectId, examTitleId, examType, papers = generatedPapers) => {
    if (!classId || !subjectId || !examTitleId) return []
    const slotKey = getPaperSlotKey(classId, subjectId, examTitleId, examType)
    return papers.filter(
      (paper) =>
        getPaperSlotKey(paper.classId, paper.subjectId, paper.examTitleId, paper.examType) === slotKey,
    )
  }

  const findMatchingPaper = (
    classId,
    subjectId,
    examTitleId,
    examType,
    paperName,
    papers = generatedPapers,
  ) => {
    const targetKey = getPaperKey(classId, subjectId, examTitleId, examType, paperName)
    if (!targetKey) return null
    return (
      papers.find(
        (paper) =>
          getPaperKey(paper.classId, paper.subjectId, paper.examTitleId, paper.examType, paper.paperName) ===
          targetKey,
      ) || null
    )
  }

  const hydratePaperInEditor = (paper, { syncForm = false } = {}) => {
    setSelectedPaper(paper)
    const paperSubjectProfile =
      subjectOptions.find((option) => option.value === Number(paper.subjectId))?.catalogProfile ||
      'standard'
    const selected = mapPaperToSelectedQuestions(paper).map((item) => {
      if (!isLanguageProfile(paperSubjectProfile)) return item
      const kind = item.question?.structureKind
      if (!kind || kind === 'standard') return item
      const marks = resolveLanguageBlockMarks(kind, item.question?.bodyJson, item.marks, paperSubjectProfile === 'language')
      return { ...item, marks }
    })
    let configs = mapPaperToSectionConfigs(paper)
    if (isSubjectiveExamType(paper.examType)) {
      configs = configs.map((section) => {
        if (!`${section.headingText || ''}`.toLowerCase().includes('choose correct option')) {
          return section
        }
        const previewRows = selected
          .filter((item) => (item.section || 'Q1') === section.sectionKey)
          .map((item) => ({ type: item.question?.type, marks: item.marks }))
        const mode = inferSectionDisplayMode(previewRows)
        return {
          ...section,
          headingText: defaultSectionHeading(section.sectionKey, paper.examType, mode),
          instructionText: section.instructionText || defaultSectionInstruction(paper.examType, mode),
        }
      })
    }
    setSectionConfigs(configs)
    setSelectedQuestions(selected)
    setPrintTweaks(printAdjustmentsFromApi(paper.printAdjustments))

    const formForSnapshot = {
      classId: paper.classId ? String(paper.classId) : '',
      subjectId: paper.subjectId ? String(paper.subjectId) : '',
      schoolName: paper.schoolName || '',
      schoolLogoUrl: paper.schoolLogoUrl || '',
      examTitleId: paper.examTitleId ? String(paper.examTitleId) : '',
      paperName: paper.paperName || '',
      examType: normalizeExamTypeOption(paper.examType),
      sessionLabel: paper.sessionLabel || '',
      durationMinutes: paper.durationMinutes || null,
      headerNote: paper.headerNote || '',
      instructions: paper.instructions || '',
      footerNote: paper.footerNote || '',
      showSectionNames: Boolean(paper.showSectionNames),
      subQuestionNumberingStyle: normalizeSubQuestionNumbering(
        paper.subQuestionNumberingStyle ?? 'roman',
      ),
      wrapQuestionMarksInParentheses: Boolean(paper.wrapQuestionMarksInParentheses),
    }
    markWorkspaceSaved(buildEditorSnapshot(formForSnapshot, selected, configs))
    pendingPaperBaselineSyncIdRef.current = paper.id
    preloadKeyRef.current = getPaperKey(
      paper.classId,
      paper.subjectId,
      paper.examTitleId,
      paper.examType,
      paper.paperName,
    )

    if (!syncForm) return

    setForm((previous) => ({
      ...previous,
      classId: paper.classId ? String(paper.classId) : previous.classId,
      subjectId: paper.subjectId ? String(paper.subjectId) : previous.subjectId,
      schoolName: paper.schoolName || previous.schoolName,
      schoolLogoUrl: paper.schoolLogoUrl || '',
      examTitleId: paper.examTitleId ? String(paper.examTitleId) : previous.examTitleId,
      paperName: paper.paperName || previous.paperName,
      examType: normalizeExamTypeOption(paper.examType ?? previous.examType),
      sessionLabel: paper.sessionLabel || previous.sessionLabel,
      durationMinutes: paper.durationMinutes || previous.durationMinutes,
      headerNote: paper.headerNote || previous.headerNote,
      instructions: paper.instructions || previous.instructions,
      footerNote: paper.footerNote || previous.footerNote,
      showSectionNames: Boolean(paper.showSectionNames),
      subQuestionNumberingStyle: normalizeSubQuestionNumbering(
        paper.subQuestionNumberingStyle ?? previous.subQuestionNumberingStyle,
      ),
      wrapQuestionMarksInParentheses: Boolean(
        paper.wrapQuestionMarksInParentheses ?? previous.wrapQuestionMarksInParentheses,
      ),
    }))
  }

  const loadInitial = async () => {
    const requestId = ++loadInitialRequestIdRef.current
    setIsLoading(true)
    setError('')
    try {
      const [classData, subjectData, paperData, titleData] = await Promise.all([
        getAcademicClasses(),
        getAcademicSubjects(),
        getAcademicExamPapers(),
        getAcademicExamTitles(),
      ])
      if (requestId !== loadInitialRequestIdRef.current) return
      setClasses(classData)
      setSubjects(subjectData)
      setGeneratedPapers(paperData)
      setExamTitles(titleData)
      if (!initialPapersModalShownRef.current) {
        initialPapersModalShownRef.current = true
        if (!searchParams.get('paperId')) {
          openGeneratedPapersModal()
        }
      }
    } catch (requestError) {
      if (requestId !== loadInitialRequestIdRef.current) return
      const msg = requestError?.message?.includes('timeout') ? 'Server timeout. Please check your connection.' : 'Unable to load exam maker data.'
      setError(requestError?.response?.data?.message || msg)
    } finally {
      if (requestId === loadInitialRequestIdRef.current) {
        setIsLoading(false)
      }
    }
  }

  useEffect(() => {
    void loadInitial()
  }, [])

  useEffect(() => {
    if (isLoading || initialBaselineDoneRef.current) return
    if (examTitles.length > 0 && !form.examTitleId) return
    initialBaselineDoneRef.current = true
    markWorkspaceSaved(buildEditorSnapshot(form, selectedQuestions, sectionConfigs))
  }, [
    isLoading,
    examTitles.length,
    form,
    form.examTitleId,
    selectedQuestions,
    sectionConfigs,
    markWorkspaceSaved,
  ])

  useEffect(() => {
    if (!examTitles.length) return
    setForm((previous) => {
      if (previous.examTitleId) return previous
      return { ...previous, examTitleId: String(examTitles[0].id) }
    })
  }, [examTitles])

  useEffect(() => {
    const paperId = pendingPaperBaselineSyncIdRef.current
    if (!paperId || selectedPaper?.id !== paperId || isLoading) return
    markWorkspaceSaved(buildEditorSnapshot(form, selectedQuestions, sectionConfigs))
    pendingPaperBaselineSyncIdRef.current = null
  }, [
    form,
    selectedQuestions,
    sectionConfigs,
    selectedPaper?.id,
    isLoading,
    markWorkspaceSaved,
  ])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedPoolSearch(poolFilters.search.trim())
    }, 300)
    return () => window.clearTimeout(timer)
  }, [poolFilters.search])

  const paperSetupHasClassAndSubject = Boolean(form.classId && form.subjectId)

  const catalogChapterOptions = useMemo(
    () =>
      chapters.map((item) => ({
        value: String(item.id),
        label: `${item.chapterNo}. ${item.chapterName}`,
      })),
    [chapters],
  )

  const openCatalogModal = () => {
    if (!paperSetupHasClassAndSubject) {
      setError('Select Class and Subject in Paper setup before adding questions.')
      setIsPaperSetupOpen(true)
      return
    }
    setIsCatalogModalOpen(true)
  }

  const openAutoMakerModal = () => {
    if (!paperSetupHasClassAndSubject) {
      setError('Select Class and Subject in Paper setup before making an automatic paper.')
      setIsPaperSetupOpen(true)
      return
    }

    setError('')
    setAutoMakerAlert('')
    if (selectedQuestions.length > 0) {
      setIsAutoWarningOpen(true)
      return
    }

    setIsAutoMakerOpen(true)
  }

  const updateAutoChapterCount = (chapterId, field, rawValue) => {
    const availability = autoQuestionAvailability[chapterId] || {}
    const availableCount = Number(availability[field] || 0)
    const hardMax = Math.min(250, availableCount)
    const requestedValue = rawValue === '' ? '' : Math.max(0, Number(rawValue) || 0)
    const value = requestedValue === '' ? '' : Math.min(hardMax, requestedValue)
    if (requestedValue !== '' && requestedValue > hardMax) {
      const chapter = chapters.find((item) => item.id === Number(chapterId))
      const typeLabel = field.replace('Count', '').toUpperCase()
      setAutoMakerAlert(
        `Only ${hardMax} ${typeLabel} question${hardMax === 1 ? '' : 's'} available in Chapter ${chapter?.chapterNo ?? ''}.`,
      )
    } else {
      setAutoMakerAlert('')
    }
    setAutoChapterPlan((previous) => ({
      ...previous,
      [chapterId]: {
        ...(previous[chapterId] || {}),
        [field]: value,
      },
    }))
  }

  const clearAutoChapterPlan = () => {
    setAutoMakerAlert('')
    setAutoChapterPlan({})
  }

  const getSharedChaptersRequest = useCallback(async () => {
    if (!chapterRequestPromiseRef.current) {
      chapterRequestPromiseRef.current = getAcademicChapters().finally(() => {
        chapterRequestPromiseRef.current = null
      })
    }

    return chapterRequestPromiseRef.current
  }, [])

  useEffect(() => {
    const loadAutoAvailability = async () => {
      if (!isAutoMakerOpen || !form.classId || !form.subjectId) return
      setIsAutoAvailabilityLoading(true)
      setAutoMakerAlert('')
      setAutoQuestionAvailability({})
      try {
        const availabilityRows = await getExamQuestionAvailability({
          classId: Number(form.classId),
          subjectId: Number(form.subjectId),
        })
        const availabilityMap = availabilityRows.reduce((map, row) => {
          map[row.chapterId] = {
            mcqCount: Number(row.mcqCount || 0),
            saqCount: Number(row.saqCount || 0),
            laqCount: Number(row.laqCount || 0),
          }
          return map
        }, {})
        setAutoQuestionAvailability(availabilityMap)
      } catch (requestError) {
        setAutoMakerAlert(
          requestError?.response?.data?.message ||
            'Unable to load available question counts. Please try again.',
        )
      } finally {
        setIsAutoAvailabilityLoading(false)
      }
    }

    void loadAutoAvailability()
  }, [form.classId, form.subjectId, isAutoMakerOpen])

  useEffect(() => {
    const loadChaptersForPaper = async () => {
      if (!form.classId || !form.subjectId || isChapterIndependent) {
        setChapters([])
        setCatalogChapterId('')
        return
      }

      setIsChaptersLoading(true)
      try {
        const chapterData = await getSharedChaptersRequest()
        const scopedChapters = chapterData
          .filter(
            (item) =>
              item.classId === Number(form.classId) && item.subjectId === Number(form.subjectId),
          )
          .sort((a, b) => Number(a.chapterNo) - Number(b.chapterNo))
        setChapters(scopedChapters)
        setCatalogChapterId((previous) =>
          scopedChapters.some((item) => item.id === Number(previous)) ? previous : '',
        )
      } catch (requestError) {
        setError(requestError?.response?.data?.message || 'Unable to load chapters.')
      } finally {
        setIsChaptersLoading(false)
      }
    }

    void loadChaptersForPaper()
  }, [form.classId, form.subjectId, isChapterIndependent, getSharedChaptersRequest])

  useEffect(() => {
    setPoolFilters((previous) => ({ ...previous, search: '' }))
    setDebouncedPoolSearch('')
  }, [catalogChapterId])

  useEffect(() => {
    const loadPool = async () => {
      if (!form.classId || !form.subjectId || !canBrowseCatalog) {
        setQuestionPool([])
        return
      }

      setIsPoolLoading(true)
      setError('')
      try {
        const data = await getExamQuestionPool({
          classId: Number(form.classId),
          subjectId: Number(form.subjectId),
          chapterIds: isChapterIndependent ? [] : [Number(catalogChapterId)],
          search: debouncedPoolSearch,
          type: poolFilters.type,
          category: poolFilters.category,
          structureKind: isLanguageExamSubject ? poolFilters.structureKind : 'all',
          take: 120,
        })
        setQuestionPool(data)
      } catch (requestError) {
        const msg = requestError?.message?.includes('timeout') ? 'Catalog search timed out. Please try again.' : 'Unable to load catalog question pool.'
        setError(requestError?.response?.data?.message || msg)
      } finally {
        setIsPoolLoading(false)
      }
    }

    void loadPool()
  }, [
    catalogChapterId,
    debouncedPoolSearch,
    form.classId,
    form.subjectId,
    poolFilters.category,
    poolFilters.type,
    poolFilters.structureKind,
    isLanguageExamSubject,
    isChapterIndependent,
    canBrowseCatalog,
  ])

  useEffect(() => {
    const examType = form.examType
    const allowed = catalogQuestionTypesForExam(examType)
    setPoolFilters((previous) => {
      const nextType = allowed.includes(previous.type) ? previous.type : defaultCatalogFilterType(examType)
      return previous.type === nextType ? previous : { ...previous, type: nextType }
    })
    setSelectedQuestions((previous) =>
      resequenceQuestionOrders(
        previous.filter((item) =>
          isLanguageExamSubject
            ? isLanguageKindAllowedForExam(examType, item.question?.structureKind)
            : isQuestionTypeAllowedForExam(examType, item.question?.type),
        ),
      ),
    )
  }, [form.examType, isLanguageExamSubject])

  useEffect(() => {
    if (selectedQuestions.length === 0) return
    const uniqueSections = [...new Set(selectedQuestions.map((x) => x.section || 'Q1'))]
    setSectionConfigs((previous) => {
      const prevMap = new Map(previous.map((x) => [x.sectionKey, x]))
      return uniqueSections.map((sectionKey) => {
        const existing = prevMap.get(sectionKey)
        if (existing) return existing
        const previewRows = getSectionPreviewRows(sectionKey, selectedWithDetails)
        const marksDisplayText = inferSectionMarksDisplay(
          previewRows.length
            ? previewRows
            : selectedQuestions
                .filter((x) => (x.section || 'Q1') === sectionKey)
                .map((item) => ({ marks: Number(item.marks || 0) })),
        )
        const mode = inferSectionDisplayMode(
          previewRows.length
            ? previewRows
            : selectedQuestions
                .filter((x) => (x.section || 'Q1') === sectionKey)
                .map((item) => ({ type: item.question?.type })),
        )
        return createSectionConfig(
          sectionKey,
          '',
          defaultSectionHeading(sectionKey, form.examType, mode),
          defaultSectionInstruction(form.examType, mode),
          marksDisplayText,
        )
      })
    })
  }, [selectedQuestions, selectedWithDetails, form.examType])

  useEffect(() => {
    if (selectedQuestions.length === 0) return
    setSectionConfigs((previous) =>
      previous.map((section) => {
        const previewRows = getSectionPreviewRows(section.sectionKey, selectedWithDetails)
        if (!previewRows.length) return section

        const supportsOptional = sectionSupportsOptionalQuestions(previewRows)
        if (!supportsOptional && section.optionalQuestionsEnabled) {
          return {
            ...section,
            optionalQuestionsEnabled: false,
            optionalQuestionsAttemptCount: null,
            marksDisplayText: inferSectionMarksDisplay(previewRows),
          }
        }

        if (section.optionalQuestionsEnabled && supportsOptional) {
          return buildSectionConfigWithOptional(section, previewRows, form.examType)
        }

        return { ...section, marksDisplayText: inferSectionMarksDisplay(previewRows) }
      }),
    )
  }, [selectedQuestions, selectedWithDetails, form.examType])

  const paperMatchesFormSlot = (paper) =>
    Boolean(paper) &&
    String(paper.classId) === String(form.classId) &&
    String(paper.subjectId) === String(form.subjectId) &&
    String(paper.examTitleId) === String(form.examTitleId) &&
    normalizeExamTypeOption(paper.examType) === normalizeExamTypeOption(form.examType) &&
    paperNamesMatch(paper.paperName, form.paperName)

  const onOpenPaper = async (id, { syncForm = true, showPopupLoader = false } = {}) => {
    const requestId = ++openPaperRequestIdRef.current
    setSuppressPaperPreload(false)
    setIsLoading(true)
    setError('')
    if (showPopupLoader) setPopupLoaderText('Loading Exam')
    try {
      const paper = await getAcademicExamPaperById(id)
      if (requestId !== openPaperRequestIdRef.current) return
      if (!paper) {
        setError('Unable to load selected paper.')
        return
      }
      hydratePaperInEditor(paper, { syncForm })
    } catch (requestError) {
      if (requestId !== openPaperRequestIdRef.current) return
      const cancelled =
        requestError?.name === 'AbortError' ||
        requestError?.name === 'CanceledError' ||
        requestError?.code === 'ERR_CANCELED' ||
        requestError?.message === 'Request cancelled'
      if (cancelled) return
      const msg = requestError?.message?.includes('timeout')
        ? 'Paper loading timed out. Please try again.'
        : 'Unable to load selected paper.'
      setError(requestError?.response?.data?.message || msg)
    } finally {
      if (requestId === openPaperRequestIdRef.current) {
        setIsLoading(false)
        if (showPopupLoader) setPopupLoaderText('')
      }
    }
  }

  const onNavigationBlocked = useCallback((path) => {
    setPendingDestructiveAction({ kind: 'route', path })
  }, [])

  const { proceedRouteNavigation } = useExamMakerUnsavedGuard({
    enabled: isWorkspaceDirty && !pendingDestructiveAction,
    onNavigationBlocked,
  })

  const runPendingDestructiveAction = useCallback(
    (action) => {
      if (!action) return
      if (action.kind === 'route') {
        proceedRouteNavigation(action.path)
        return
      }
      if (action.kind === 'paper') {
        setIsGeneratedPapersOpen(false)
        void onOpenPaper(action.id, {
          syncForm: action.syncForm ?? true,
          showPopupLoader: action.showPopupLoader ?? true,
        })
        return
      }
      if (action.kind === 'newExam') {
        setGeneratedPapersSearch('')
        setPaperPendingDelete(null)
        setIsGeneratedPapersOpen(false)
        resetExamWorkspace({ openPaperSetupModal: true, enablePreloadSuppression: true })
      }
    },
    [proceedRouteNavigation],
  )

  const requestDestructiveAction = useCallback(
    (action) => {
      const isEmptyWorkspace = !selectedPaper && selectedQuestions.length === 0
      if (isEmptyWorkspace && (action.kind === 'newExam' || action.kind === 'paper')) {
        runPendingDestructiveAction(action)
        return
      }
      if (!isWorkspaceDirty) {
        runPendingDestructiveAction(action)
        return
      }
      setPendingDestructiveAction(action)
    },
    [isWorkspaceDirty, runPendingDestructiveAction, selectedPaper, selectedQuestions.length],
  )

  const requestOpenPaper = useCallback(
    (id, options = { syncForm: true }) => {
      if (selectedPaper?.id === id) return
      requestDestructiveAction({
        kind: 'paper',
        id,
        syncForm: options.syncForm,
        showPopupLoader: options.showPopupLoader ?? true,
      })
    },
    [requestDestructiveAction, selectedPaper?.id],
  )

  useEffect(() => {
    if (isLoading) return
    const raw = searchParams.get('paperId')
    if (!raw) return
    const id = Number(raw)
    setSearchParams(
      (params) => {
        const next = new URLSearchParams(params)
        next.delete('paperId')
        return next
      },
      { replace: true },
    )
    if (!Number.isFinite(id) || id <= 0) return
    setIsGeneratedPapersOpen(false)
    void onOpenPaper(id, { syncForm: true, showPopupLoader: true })
  }, [isLoading, searchParams, setSearchParams])

  const onCreateNewExam = () => {
    requestDestructiveAction({ kind: 'newExam' })
  }

  const onCancelUnsavedLeave = () => {
    if (isSavingBeforeLeave) return
    setPendingDestructiveAction(null)
  }

  const onConfirmLeaveWithoutSaving = () => {
    if (isSavingBeforeLeave) return
    const action = pendingDestructiveAction
    setPendingDestructiveAction(null)
    runPendingDestructiveAction(action)
  }

  const onSaveBeforeLeave = async () => {
    if (isSavingBeforeLeave || isGeneratingFromSelection) return
    setIsSavingBeforeLeave(true)
    const saved = await saveExamPaperFromSelection()
    setIsSavingBeforeLeave(false)
    if (!saved) return
    const action = pendingDestructiveAction
    setPendingDestructiveAction(null)
    runPendingDestructiveAction(action)
  }

  useEffect(() => {
    if (!form.classId || !form.subjectId || !form.examTitleId || !generatedPapers.length) return

    const sameSlot = selectedPaper ? paperMatchesFormSlot(selectedPaper) : false

    if (suppressPaperPreload) {
      if (selectedPaper && !sameSlot) {
        setSelectedPaper(null)
        setSelectedQuestions([])
        setSectionConfigs([])
        preloadKeyRef.current = ''
      }
      return
    }

    const papersInSlot = getPapersInSlot(
      form.classId,
      form.subjectId,
      form.examTitleId,
      form.examType,
    )
    const normalizedPaperName = normalizePaperName(form.paperName)

    if (!normalizedPaperName) {
      if (papersInSlot.length === 1) {
        const onlyPaper = papersInSlot[0]
        const key = getPaperKey(
          form.classId,
          form.subjectId,
          form.examTitleId,
          form.examType,
          onlyPaper.paperName,
        )
        if (preloadKeyRef.current !== key && selectedPaper?.id !== onlyPaper.id) {
          preloadKeyRef.current = key
          void onOpenPaper(onlyPaper.id, { syncForm: true })
        }
        return
      }

      if (selectedPaper && !sameSlot) {
        setSelectedPaper(null)
        setSelectedQuestions([])
        setSectionConfigs([])
        preloadKeyRef.current = ''
      }
      return
    }

    const paper = findMatchingPaper(
      form.classId,
      form.subjectId,
      form.examTitleId,
      form.examType,
      normalizedPaperName,
    )
    if (!paper) {
      if (selectedPaper && !sameSlot) {
        setSelectedPaper(null)
        setSelectedQuestions([])
        setSectionConfigs([])
        preloadKeyRef.current = ''
      }
      return
    }

    const key = getPaperKey(
      form.classId,
      form.subjectId,
      form.examTitleId,
      form.examType,
      normalizedPaperName,
    )
    if (preloadKeyRef.current === key || selectedPaper?.id === paper.id) return
    preloadKeyRef.current = key
    void onOpenPaper(paper.id, { syncForm: true })
  }, [
    form.classId,
    form.subjectId,
    form.examTitleId,
    form.examType,
    form.paperName,
    generatedPapers,
    selectedPaper,
    suppressPaperPreload,
  ])

  const onRequestDeletePaper = (paper, event) => {
    event?.stopPropagation()
    if (deletingPaperId) return
    setPaperPendingDelete(paper)
  }

  const onCancelDeletePaper = () => {
    if (deletingPaperId) return
    setPaperPendingDelete(null)
  }

  const editingSectionConfig = sectionConfigEditorKey
    ? sectionConfigs.find((section) => section.sectionKey === sectionConfigEditorKey) || null
    : null

  const anyExamMakerModalOpen =
    isPreviewOpen ||
    isCatalogModalOpen ||
    isAutoMakerOpen ||
    isAutoWarningOpen ||
    Boolean(editingSectionConfig) ||
    isPaperSetupOpen ||
    isGeneratedPapersOpen ||
    Boolean(paperPendingDelete) ||
    Boolean(pendingDestructiveAction)

  useEffect(() => {
    if (!anyExamMakerModalOpen) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [anyExamMakerModalOpen])

  useEffect(() => {
    if (!anyExamMakerModalOpen) return undefined
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return
      if (pendingDestructiveAction) {
        onCancelUnsavedLeave()
        return
      }
      if (paperPendingDelete) {
        onCancelDeletePaper()
        return
      }
      if (isCatalogModalOpen) {
        setIsCatalogModalOpen(false)
        return
      }
      if (isAutoWarningOpen) {
        setIsAutoWarningOpen(false)
        return
      }
      if (isAutoMakerOpen) {
        setIsAutoMakerOpen(false)
        return
      }
      if (editingSectionConfig) {
        setSectionConfigEditorKey('')
        return
      }
      if (isPaperSetupOpen) {
        setIsPaperSetupOpen(false)
        return
      }
      if (isGeneratedPapersOpen) {
        closeGeneratedPapersModal()
        return
      }
      if (isPreviewOpen) {
        setIsPreviewOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    anyExamMakerModalOpen,
    paperPendingDelete,
    pendingDestructiveAction,
    isCatalogModalOpen,
    isAutoMakerOpen,
    isAutoWarningOpen,
    editingSectionConfig,
    isPaperSetupOpen,
    isGeneratedPapersOpen,
    isPreviewOpen,
    deletingPaperId,
  ])

  const onConfirmDeletePaper = async () => {
    if (!paperPendingDelete || deletingPaperId) return

    const paper = paperPendingDelete
    setDeletingPaperId(paper.id)
    setError('')
    try {
      await deleteAcademicExamPaper(paper.id)
      const paperData = await getAcademicExamPapers()
      setGeneratedPapers(paperData)
      if (selectedPaper?.id === paper.id) {
        preloadKeyRef.current = ''
        setSelectedPaper(null)
        setSelectedQuestions([])
        setSectionConfigs([])
        markWorkspaceSaved(buildEditorSnapshot(form, [], []))
      }
      setPaperPendingDelete(null)
    } catch (requestError) {
      const msg = requestError?.message?.includes('timeout') ? 'Delete request timed out. Please try again.' : 'Unable to delete exam paper.'
      setError(requestError?.response?.data?.message || msg)
    } finally {
      setDeletingPaperId(null)
    }
  }

  const addQuestionFromCatalog = (question) => {
    const structureKind = question.structureKind || 'standard'
    if (isLanguageExamSubject) {
      if (!isLanguageKindAllowedForExam(form.examType, structureKind)) {
        setError(
          isObjectiveExamType(form.examType)
            ? 'Objective papers can include option and spelling blocks only.'
            : 'Subjective papers cannot include objective language blocks.',
        )
        return
      }
    } else if (!isQuestionTypeAllowedForExam(form.examType, question.type)) {
      setError(
        isObjectiveExamType(form.examType)
          ? 'Objective papers can include MCQ questions only.'
          : 'Subjective papers can include SAQ and LAQ questions only.',
      )
      return
    }
    if (selectedQuestions.some((item) => item.questionId === question.id)) {
      setError('This question is already added.')
      return
    }
    setSelectedQuestions((previous) => {
      const sectionKey = defaultSectionKeyForQuestionType(question.type, form.examType, previous)
      if (!sectionKey) return previous
      return [
        ...previous,
        {
          questionId: question.id,
          questionOrder: previous.length + 1,
          section: sectionKey,
          marks: isLanguageExamSubject
            ? defaultMarksForLanguageBlock(question.structureKind, question.bodyJson)
            : Math.min(defaultMarksForQuestionType(question.type), 100),
          question: {
            id: question.id,
            type: question.type,
            category: question.category,
            chapterId: question.chapterId,
            descriptionText: question.descriptionText,
            stemImage: question.stemImage,
            mcqOpt1: question.mcqOpt1,
            mcqOpt2: question.mcqOpt2,
            mcqOpt3: question.mcqOpt3,
            mcqOpt4: question.mcqOpt4,
            structureKind: question.structureKind,
            bodyJson: question.bodyJson,
          },
        },
      ]
    })
  }

  const removeSelectedQuestion = (questionId) => {
    setSelectedQuestions((previous) =>
      resequenceQuestionOrders(previous.filter((item) => item.questionId !== questionId)),
    )
  }

  const commitQuestionOrder = (questionId, rawOrder) => {
    setSelectedQuestions((previous) => applyQuestionOrderChange(previous, questionId, rawOrder))
  }

  const updateSelectedQuestion = (questionId, field, value) => {
    setSelectedQuestions((previous) =>
      previous.map((item) => (item.questionId === questionId ? { ...item, [field]: value } : item)),
    )
  }

  const saveExamPaperFromSelection = async () => {
    if (!form.classId || !form.subjectId) {
      setError('Class and Subject are required.')
      return false
    }
    if (!form.examTitleId) {
      setError('Select an exam title from the list (manage titles under Settings → Exam titles).')
      return false
    }
    const normalizedPaperName = normalizePaperName(form.paperName)
    if (!normalizedPaperName) {
      setError('Enter a paper name in Paper setup (e.g. Set A, Version 1).')
      setIsPaperSetupOpen(true)
      return false
    }
    if (normalizedPaperName.length > 200) {
      setError('Paper name must be 200 characters or fewer.')
      setIsPaperSetupOpen(true)
      return false
    }
    if (!selectedQuestions.length) {
      setError('Pick at least one question from the catalog.')
      return false
    }

    if (!isLanguageExamSubject) {
      const disallowedType = selectedQuestions.find(
        (item) => !isQuestionTypeAllowedForExam(form.examType, item.question?.type),
      )
      if (disallowedType) {
        setError(
          isObjectiveExamType(form.examType)
            ? 'Remove SAQ/LAQ questions — this paper is objective (MCQ only).'
            : 'Remove MCQ questions — this paper is subjective (SAQ/LAQ only).',
        )
        return false
      }
    } else {
      const disallowedKind = selectedQuestions.find(
        (item) => !isLanguageKindAllowedForExam(form.examType, item.question?.structureKind),
      )
      if (disallowedKind) {
        setError(
          isObjectiveExamType(form.examType)
            ? 'Remove subjective blocks — this paper is objective.'
            : 'Remove objective blocks — this paper is subjective.',
        )
        return false
      }
    }

    const marksInvalid = selectedQuestions.some((item) => {
      const m = Number(item.marks)
      return !Number.isFinite(m) || m < 1 || m > 100
    })
    if (marksInvalid) {
      setError('Every selected question needs marks between 1 and 100.')
      return false
    }

    for (const section of sectionConfigs) {
      if (!section.optionalQuestionsEnabled) continue
      const previewRows = getSectionPreviewRows(section.sectionKey, selectedWithDetails)
      if (!sectionSupportsOptionalQuestions(previewRows) || previewRows.length < 2) {
        setError('Optional questions apply only to SAQ/LAQ sections with at least two questions.')
        return false
      }
      const attempt = Number(section.optionalQuestionsAttemptCount)
      if (!Number.isFinite(attempt) || attempt < 1 || attempt >= previewRows.length) {
        setError(
          'Optional attempt count must be at least 1 and less than the number of questions in that section.',
        )
        return false
      }
    }

    setIsGeneratingFromSelection(true)
    setError('')
    try {
      const payload = {
        classId: Number(form.classId),
        subjectId: Number(form.subjectId),
        schoolName: form.schoolName,
        schoolLogoUrl: form.schoolLogoUrl || null,
        examTitleId: Number(form.examTitleId),
        paperName: normalizedPaperName,
        examType: normalizeExamTypeOption(form.examType),
        sessionLabel: form.sessionLabel,
        durationMinutes: Number(form.durationMinutes) || null,
        headerNote: form.headerNote,
        instructions: form.instructions,
        footerNote: form.footerNote,
        showSectionNames: Boolean(form.showSectionNames),
        subQuestionNumberingStyle: form.subQuestionNumberingStyle,
        wrapQuestionMarksInParentheses: Boolean(form.wrapQuestionMarksInParentheses),
        sections: sectionConfigs,
        selectedQuestions: resequenceQuestionOrders(selectedQuestions).map((item) => ({
          questionId: item.questionId,
          questionOrder: Number(item.questionOrder),
          section: item.section,
          marks: resolveCatalogRowMarks(item),
        })),
        printAdjustments: printAdjustmentsToApi(
          printTweaks,
          selectedQuestions.map((item) => item.questionId),
        ),
      }

      let savedPaper
      if (selectedPaper?.id) {
        savedPaper = await updateAcademicExamPaperFromSelection(selectedPaper.id, payload)
      } else {
        const existingPaper = findMatchingPaper(
          form.classId,
          form.subjectId,
          form.examTitleId,
          form.examType,
          normalizedPaperName,
        )
        savedPaper = existingPaper
          ? await updateAcademicExamPaperFromSelection(existingPaper.id, payload)
          : await createAcademicExamPaperFromSelection(payload)
      }
      hydratePaperInEditor(savedPaper, { syncForm: true })
      setSuppressPaperPreload(false)
      const paperData = await getAcademicExamPapers()
      setGeneratedPapers(paperData)
      clearDraft()
      return true
    } catch (requestError) {
      const body = requestError?.response?.data
      const apiMessage =
        (typeof body?.message === 'string' && body.message) ||
        (typeof body?.detail === 'string' && body.detail) ||
        (typeof body?.title === 'string' && body.title) ||
        ''
      const timeoutMsg = requestError?.message?.includes('timeout') ? ' The server is taking too long to respond. Please try again.' : ''
      setError(apiMessage || `Paper creation from selected questions failed.${timeoutMsg}`)
      return false
    } finally {
      setIsGeneratingFromSelection(false)
    }
  }

  const randomizePaperFromChapters = async () => {
    if (!form.classId || !form.subjectId) {
      setError('Class and Subject are required.')
      setIsPaperSetupOpen(true)
      return
    }
    if (!form.examTitleId) {
      setError('Select an exam title from the list before making an automatic paper.')
      setIsPaperSetupOpen(true)
      return
    }
    const normalizedPaperName = normalizePaperName(form.paperName)
    if (!normalizedPaperName) {
      setError('Enter a paper name in Paper setup (e.g. Set A, Version 1).')
      setIsPaperSetupOpen(true)
      return
    }
    if (normalizedPaperName.length > 200) {
      setError('Paper name must be 200 characters or fewer.')
      setIsPaperSetupOpen(true)
      return
    }

    const chapterRules = chapters
      .map((chapter) => {
        const plan = autoChapterPlan[chapter.id] || {}
        return {
          chapterId: Number(chapter.id),
          mcqCount: isObjectiveExamType(form.examType) ? Number(plan.mcqCount || 0) : 0,
          saqCount: isSubjectiveExamType(form.examType) ? Number(plan.saqCount || 0) : 0,
          laqCount: isSubjectiveExamType(form.examType) ? Number(plan.laqCount || 0) : 0,
        }
      })
      .filter((rule) => rule.mcqCount > 0 || rule.saqCount > 0 || rule.laqCount > 0)

    if (!chapterRules.length) {
      setAutoMakerAlert('Choose at least one chapter and enter how many questions to take.')
      return
    }

    if (isAutoAvailabilityLoading) {
      setAutoMakerAlert('Available question counts are still loading. Please wait a moment.')
      return
    }

    if (autoAvailabilityIssues.length > 0) {
      const firstIssue = autoAvailabilityIssues[0]
      setAutoMakerAlert(
        `Chapter ${firstIssue.chapterNo} has only ${firstIssue.available} ${firstIssue.label} question${firstIssue.available === 1 ? '' : 's'}, but ${firstIssue.requested} were requested.`,
      )
      return
    }

    setIsRandomizingPaper(true)
    setError('')
    setAutoMakerAlert('')
    setPopupLoaderText('Creating Exam')
    try {
      const existingPaper = selectedPaper?.id
        ? selectedPaper
        : findMatchingPaper(form.classId, form.subjectId, form.examTitleId, form.examType, normalizedPaperName)
      const payload = {
        paperId: existingPaper?.id || null,
        classId: Number(form.classId),
        subjectId: Number(form.subjectId),
        schoolName: form.schoolName,
        schoolLogoUrl: form.schoolLogoUrl || null,
        examTitleId: Number(form.examTitleId),
        paperName: normalizedPaperName,
        examType: normalizeExamTypeOption(form.examType),
        sessionLabel: form.sessionLabel,
        durationMinutes: Number(form.durationMinutes) || null,
        headerNote: form.headerNote,
        instructions: form.instructions,
        footerNote: form.footerNote,
        showSectionNames: Boolean(form.showSectionNames),
        subQuestionNumberingStyle: form.subQuestionNumberingStyle,
        wrapQuestionMarksInParentheses: Boolean(form.wrapQuestionMarksInParentheses),
        sections: [],
        chapterRules,
      }

      const savedPaper = await randomizeAcademicExamPaperFromChapters(payload)
      const confirmSavePayload = {
        classId: Number(savedPaper.classId || form.classId),
        subjectId: Number(savedPaper.subjectId || form.subjectId),
        schoolName: savedPaper.schoolName || form.schoolName,
        schoolLogoUrl: savedPaper.schoolLogoUrl || form.schoolLogoUrl || null,
        examTitleId: Number(savedPaper.examTitleId || form.examTitleId),
        paperName: normalizePaperName(savedPaper.paperName || normalizedPaperName),
        examType: normalizeExamTypeOption(savedPaper.examType || form.examType),
        sessionLabel: savedPaper.sessionLabel || form.sessionLabel,
        durationMinutes: Number(savedPaper.durationMinutes || form.durationMinutes) || null,
        headerNote: savedPaper.headerNote || form.headerNote,
        instructions: savedPaper.instructions || form.instructions,
        footerNote: savedPaper.footerNote || form.footerNote,
        showSectionNames: Boolean(savedPaper.showSectionNames ?? form.showSectionNames),
        subQuestionNumberingStyle: savedPaper.subQuestionNumberingStyle || form.subQuestionNumberingStyle,
        wrapQuestionMarksInParentheses: Boolean(
          savedPaper.wrapQuestionMarksInParentheses ?? form.wrapQuestionMarksInParentheses,
        ),
        sections: savedPaper.sections || [],
        selectedQuestions: (savedPaper.questions || []).map((question) => ({
          questionId: question.id,
          questionOrder: Number(question.order || 1),
          section: question.section || 'Q1',
          marks: Number(question.marks || 1),
        })),
      }
      const confirmedPaper = savedPaper?.id
        ? await updateAcademicExamPaperFromSelection(savedPaper.id, confirmSavePayload)
        : savedPaper
      hydratePaperInEditor(confirmedPaper, { syncForm: true })
      setSuppressPaperPreload(false)
      setIsAutoMakerOpen(false)
      const paperData = await getAcademicExamPapers()
      setGeneratedPapers(paperData)
      clearDraft()
    } catch (requestError) {
      const body = requestError?.response?.data
      const apiMessage =
        (typeof body?.message === 'string' && body.message) ||
        (typeof body?.detail === 'string' && body.detail) ||
        (typeof body?.title === 'string' && body.title) ||
        ''
      const timeoutMsg = requestError?.message?.includes('timeout') ? ' The server is taking too long to respond. Please try again.' : ''
      setAutoMakerAlert(apiMessage || `Automatic question paper creation failed.${timeoutMsg}`)
    } finally {
      setIsRandomizingPaper(false)
      setPopupLoaderText('')
    }
  }

  const onGenerateFromSelection = () => {
    void saveExamPaperFromSelection()
  }

  const onPrint = () => {
    document.body.classList.add('printing-exam-paper')
    window.print()
    setTimeout(() => {
      document.body.classList.remove('printing-exam-paper')
    }, 200)
  }

  const openPrintAndLayoutModal = useCallback(() => {
    setPreviewEditMode(true)
    setIsPreviewOpen(true)
  }, [])

  const onExportWord = () => {
    if (!previewQuestions.length) {
      setError('Add questions before exporting a Word file.')
      return
    }

    const body = []
    body.push(
      docxTitleHeader({
        schoolName: form.schoolName || selectedPaper?.schoolName || '',
        examTitle: stripHtml(formatExamTitleForPrint(draftExamTitleLabel)),
        hasLogo: Boolean(imageDataUrlToDocxImage(previewLogoSrc)),
      }),
    )
    body.push(
      docxMetaTable({
        subject: `${previewSubjectName} (${formatExamTypeDisplay(form.examType || selectedPaper?.examType)})`,
        className: previewClassName,
        marks: `${previewTotalMarks}`,
        time: formatExamDurationLabel(previewDurationMinutes),
      }),
    )

    const exportHeaderNote =
      printTweaks.headerNote !== undefined ? printTweaks.headerNote : form.headerNote || selectedPaper?.headerNote || ''
    const exportFooterNote =
      printTweaks.footerNote !== undefined ? printTweaks.footerNote : form.footerNote || selectedPaper?.footerNote || ''
    const exportExamType = form.examType || selectedPaper?.examType
    const showExportHeaderNote =
      Boolean(exportHeaderNote?.trim()) &&
      (!isSubjectiveExamType(exportExamType) || !isDefaultObjectiveHeaderNote(exportHeaderNote))

    if (showExportHeaderNote) {
      body.push(
        docxParagraph(
          [docxTextRun('Note: ', { bold: true }), docxTextRun(examPaperRichHtmlToPlain(exportHeaderNote))],
          { spacingAfter: 160 },
        ),
      )
    }

    groupedPreviewQuestions.forEach(([section, questions]) => {
      if (activeCatalogProfile === 'language') {
        questions.forEach((question) => {
          body.push(docxSectionHeadingTable({
            prefix: `Q ${question.order}:`,
            body: question.descriptionText,
            marksText: formatIndividualMarks(question.marks, form.wrapQuestionMarksInParentheses),
          }))
          languageBodyPrintLines(question.structureKind, parseBody(question.bodyJson)).forEach((line) => {
            const rtl = /^[\s\d.()]*[\u0600-\u06ff]/.test(line)
            String(line).split(/\r?\n/).forEach((text) => body.push(docxParagraph(
              [docxTextRun(text, { bold: text === 'OR' })],
              { align: text === 'OR' ? 'center' : rtl ? 'right' : '', rtl },
            )))
          })
        })
        return
      }
      const config = sectionConfigMap.get(section)
      const sectionMode = inferSectionDisplayMode(questions)
      const optionalActive =
        Boolean(config?.optionalQuestionsEnabled) && sectionSupportsOptionalQuestions(questions)
      const optionalAttempt = optionalActive
        ? clampOptionalAttemptCount(questions.length, config?.optionalQuestionsAttemptCount)
        : null
      const marksPresentation = resolveSectionMarksPresentation(questions, {
        attemptCount: optionalActive ? optionalAttempt : null,
      })
      let headingText =
        config?.headingText || defaultSectionHeading(section, exportExamType, sectionMode)
      if (sectionMode === 'laq' && /^Q\d+:\s*$/i.test(`${headingText}`.trim())) {
        headingText = defaultSectionHeading(section, exportExamType, sectionMode)
      }
      const sectionTweak = printTweaks.sections?.[section]
      if (sectionTweak?.headingText !== undefined) headingText = sectionTweak.headingText
      const sectionHeadingParts = resolveSectionHeadingDisplay({
        sectionKey: section,
        headingText,
        examType: exportExamType,
        mode: sectionMode,
        optionalActive,
        optionalAttempt,
      })
      const sectionReferenceLabel = previewShowSectionNames
        ? resolveSectionBannerLabel(section, config?.sectionName)
        : ''
      const marksText = marksPresentation.showSectionMarksOnHeading
        ? marksPresentation.marksText || config?.marksDisplayText || ''
        : ''

      if (sectionReferenceLabel) {
        body.push(docxParagraph([docxTextRun(sectionReferenceLabel, { bold: true })], { align: 'center', spacingAfter: 80 }))
      }

      body.push(
        docxSectionHeadingTable({
          prefix: sectionHeadingParts.prefix,
          body: examPaperRichHtmlToPlain(sectionHeadingParts.body),
          marksText,
        }),
      )

      let instructionText = sectionMode !== 'saq' && sectionMode !== 'laq' ? config?.instructionText || '' : ''
      if (sectionTweak?.instructionText !== undefined) instructionText = sectionTweak.instructionText
      if (instructionText) {
        body.push(docxParagraph([docxTextRun(examPaperRichHtmlToPlain(instructionText))]))
      }

      const showPerQuestionMarks =
        sectionMode === 'mcq' ? false : marksPresentation.showPerQuestionMarks

      if (sectionMode === 'laq') {
        questions.forEach((question, index) => {
          const qLabel = `${formatLaqQuestionLabel(section, index)}:`
          const parts = parseLaqParts(question.descriptionText, question.marks)
          const hasParts = parts.length > 1 && parts[0].label
          if (hasParts) {
            parts.forEach((part, partIndex) => {
              body.push(
                docxQuestionLine(
                  partIndex === 0 ? qLabel : `(${part.label})`,
                  part.text,
                  showPerQuestionMarks ? formatIndividualMarks(part.marks, form.wrapQuestionMarksInParentheses) : '',
                ),
              )
            })
            return
          }
          body.push(
            docxQuestionLine(
              qLabel,
              question.descriptionText,
              showPerQuestionMarks ? formatIndividualMarks(question.marks, form.wrapQuestionMarksInParentheses) : '',
            ),
          )
        })
        return
      }

      questions.forEach((question, index) => {
        body.push(
          docxQuestionLine(
            formatSubQuestionLabel(form.subQuestionNumberingStyle, index + 1),
            question.descriptionText,
            question.type !== 'mcq' && showPerQuestionMarks
              ? formatIndividualMarks(question.marks, form.wrapQuestionMarksInParentheses)
              : '',
          ),
        )
        if (question.type === 'mcq') {
          body.push(docxParagraph([docxTextRun(`a) ${question.mcqOpt1 || ''}     b) ${question.mcqOpt2 || ''}`)]))
          if (question.mcqOpt3 || question.mcqOpt4) {
            body.push(docxParagraph([docxTextRun(`c) ${question.mcqOpt3 || ''}     d) ${question.mcqOpt4 || ''}`)]))
          }
        }
      })
    })

    if (exportFooterNote) {
      body.push(
        docxParagraph(
          [docxTextRun('Note: ', { bold: true }), docxTextRun(examPaperRichHtmlToPlain(exportFooterNote))],
          { spacingAfter: 80 },
        ),
      )
    }

    const safePaperName = normalizePaperName(form.paperName || selectedPaper?.paperName || 'Exam Paper')
      .replace(/[\\/:*?"<>|]+/g, '-')
      .trim()
    downloadBlob(createDocxBlob(body.join(''), previewLogoSrc), `${safePaperName || 'Exam Paper'}.docx`)
  }

  const defaultExamForm = () => ({
    classId: '',
    subjectId: '',
    schoolName: 'SCIENCE BASE SCHOOL®',
    schoolLogoUrl: '',
    examTitleId: examTitles.length ? String(examTitles[0].id) : '',
    paperName: '',
    examType: EXAM_TYPE.OBJECTIVE,
    sessionLabel: '2026-27',
    durationMinutes: 20,
    headerNote: DEFAULT_OBJECTIVE_HEADER_NOTE,
    instructions: 'Attempt according to section instructions.',
    footerNote: '',
    showSectionNames: false,
    subQuestionNumberingStyle: 'roman',
    wrapQuestionMarksInParentheses: false,
  })

  const resetExamWorkspace = ({ openPaperSetupModal = false, enablePreloadSuppression = false } = {}) => {
    preloadKeyRef.current = ''
    initialBaselineDoneRef.current = false
    setSuppressPaperPreload(enablePreloadSuppression)
    setSelectedPaper(null)
    setQuestionPool([])
    setSelectedQuestions([])
    setSectionConfigs([])
    setPoolFilters({ type: defaultCatalogFilterType(EXAM_TYPE.OBJECTIVE), category: 'all', search: '' })
    setDebouncedPoolSearch('')
    setChapters([])
    setCatalogChapterId('')
    setError('')
    setIsPreviewOpen(false)
    setPreviewEditMode(false)
    setPrintTweaks(emptyPrintTweaksState())
    setPrintEditTarget(null)
    setPrintEditDraft('')
    setIsCatalogModalOpen(false)
    setIsAutoMakerOpen(false)
    setIsAutoWarningOpen(false)
    setAutoMakerAlert('')
    setIsPaperSetupOpen(openPaperSetupModal)
    const emptyForm = defaultExamForm()
    setForm(emptyForm)
    setAutoChapterPlan({})
    setAutoQuestionAvailability({})
    initialBaselineDoneRef.current = true
    markWorkspaceSaved(buildEditorSnapshot(emptyForm, [], []))
  }

  const updateSectionConfig = (sectionKey, field, value) => {
    setSectionConfigs((previous) =>
      previous.map((item) => (item.sectionKey === sectionKey ? { ...item, [field]: value } : item)),
    )
  }

  const setSectionOptionalQuestions = (sectionKey, enabled) => {
    setSectionConfigs((previous) =>
      previous.map((section) => {
        if (section.sectionKey !== sectionKey) return section
        const previewRows = getSectionPreviewRows(sectionKey, selectedWithDetails)
        if (!enabled || !sectionSupportsOptionalQuestions(previewRows) || previewRows.length < 2) {
          return clearSectionOptionalConfig(section, previewRows, form.examType)
        }

        return buildSectionConfigWithOptional(section, previewRows, form.examType)
      }),
    )
  }

  const setSectionOptionalAttemptCount = (sectionKey, rawValue) => {
    setSectionConfigs((previous) =>
      previous.map((section) => {
        if (section.sectionKey !== sectionKey) return section
        const previewRows = getSectionPreviewRows(sectionKey, selectedWithDetails)
        return buildSectionConfigWithOptional(
          { ...section, optionalQuestionsAttemptCount: rawValue },
          previewRows,
          form.examType,
        )
      }),
    )
  }

  const previewExamType = form.examType || selectedPaper?.examType
  const previewHeaderNote = form.headerNote || selectedPaper?.headerNote || ''
  const previewDurationMinutes = Number(form.durationMinutes) || selectedPaper?.durationMinutes || 0

  const previewClassName = selectedClass?.label || selectedPaper?.className || '—'
  const previewSubjectName = selectedSubject?.label || selectedPaper?.subjectName || '—'
  const previewLogoSrc = form.schoolLogoUrl || selectedPaper?.schoolLogoUrl || instituteLogoSrc
  const previewFooterNote = form.footerNote || selectedPaper?.footerNote || ''
  const previewShowSectionNames = Boolean(form.showSectionNames ?? selectedPaper?.showSectionNames)
  const showStudentNameRollSectionRow = isObjectiveExamType(previewExamType)

  const resolvedHeaderNote =
    printTweaks.headerNote !== undefined ? printTweaks.headerNote : previewHeaderNote
  const resolvedFooterNote =
    printTweaks.footerNote !== undefined ? printTweaks.footerNote : previewFooterNote
  const showResolvedHeaderNote =
    Boolean(resolvedHeaderNote?.trim()) &&
    (!isSubjectiveExamType(previewExamType) || !isDefaultObjectiveHeaderNote(resolvedHeaderNote))

  const hasActivePrintTweaks = useMemo(() => {
    if (printTweaks.headerNote !== undefined || printTweaks.footerNote !== undefined) return true
    if (Object.keys(printTweaks.sections || {}).length > 0) return true
    if (Object.keys(printTweaks.questions || {}).length > 0) return true
    if (hasPrintSpacingTweaks(printTweaks.spacing)) return true
    if (hasAnySectionFontTweak(printTweaks.sections)) return true
    return false
  }, [printTweaks])

  const printSpacingStyle = useMemo(
    () => buildPrintSpacingStyle(printTweaks.spacing),
    [printTweaks.spacing],
  )

  const bumpPrintSpacing = useCallback((key, delta) => {
    setPrintTweaks((previous) => {
      const spacing = { ...emptyPrintTweaksState().spacing, ...previous.spacing }
      const next = Math.min(
        PRINT_SPACING_MAX_STEP,
        Math.max(PRINT_SPACING_MIN_STEP, (Number(spacing[key]) || 0) + delta),
      )
      return { ...previous, spacing: { ...spacing, [key]: next } }
    })
  }, [])

  const discardPrintTweaks = useCallback(() => {
    setPrintTweaks(printAdjustmentsFromApi(selectedPaper?.printAdjustments))
    setPrintEditTarget(null)
    setPrintEditDraft('')
  }, [selectedPaper?.printAdjustments])

  const onSavePrintLayout = async () => {
    const paperId = selectedPaper?.id
    if (!paperId) {
      setError('Save the exam first, then you can save the print layout.')
      return
    }

    setIsSavingPrintLayout(true)
    setError('')
    try {
      const payload = printAdjustmentsToApi(
        printTweaks,
        selectedQuestions.map((item) => item.questionId),
      )
      const savedPaper = await updateAcademicExamPaperPrintAdjustments(paperId, payload)
      hydratePaperInEditor(savedPaper, { syncForm: false })
      toast.success('Print layout saved.')
    } catch (requestError) {
      const body = requestError?.response?.data
      const apiMessage =
        (typeof body?.message === 'string' && body.message) ||
        (typeof body?.detail === 'string' && body.detail) ||
        (typeof body?.title === 'string' && body.title) ||
        ''
      setError(apiMessage || 'Could not save print layout.')
    } finally {
      setIsSavingPrintLayout(false)
    }
  }

  const resolveSectionPrintField = useCallback(
    (sectionKey, field, fallback) => {
      const row = printTweaks.sections?.[sectionKey]
      if (row && row[field] !== undefined) return row[field]
      return fallback
    },
    [printTweaks.sections],
  )

  const updatePrintTweakQuestion = useCallback((questionId, field, value) => {
    setPrintTweaks((previous) => ({
      ...previous,
      questions: {
        ...previous.questions,
        [questionId]: { ...previous.questions?.[questionId], [field]: value },
      },
    }))
  }, [])

  const updatePrintTweakSection = useCallback((sectionKey, field, value) => {
    setPrintTweaks((previous) => ({
      ...previous,
      sections: {
        ...previous.sections,
        [sectionKey]: { ...previous.sections?.[sectionKey], [field]: value },
      },
    }))
  }, [])

  const setSectionFontSizePx = useCallback(
    (sectionKey, px) => {
      if (px == null || px === DEFAULT_EXAM_SECTION_FONT_PX) {
        setPrintTweaks((previous) => {
          const row = { ...(previous.sections?.[sectionKey] || {}) }
          delete row.fontSizePx
          const sections = { ...previous.sections }
          if (Object.keys(row).length === 0) delete sections[sectionKey]
          else sections[sectionKey] = row
          return { ...previous, sections }
        })
        return
      }
      updatePrintTweakSection(sectionKey, 'fontSizePx', px)
    },
    [updatePrintTweakSection],
  )

  const normalizePrintMathPaste = useCallback((pasted) => {
    if (!pasted || !hasMathLikePasteContent(pasted)) return ''
    if (looksLikeChemistryText(pasted)) return normalizePastedChemistryText(pasted)
    if (looksLikeScientificProseText(pasted)) return normalizePastedScientificProseText(pasted)
    return `${pasted}`.trim()
  }, [])

  const openQuestionPrintEdit = (questionId, field, currentValue) => {
    setPrintEditTarget({ type: 'question', questionId, field })
    setPrintEditDraft(currentValue || '')
    setPrintMathFieldSession((count) => count + 1)
  }

  const applyPrintEditDraft = () => {
    if (!printEditTarget) return
    if (printEditTarget.type === 'question') {
      updatePrintTweakQuestion(printEditTarget.questionId, printEditTarget.field, printEditDraft)
    }
    setPrintEditTarget(null)
    setPrintEditDraft('')
  }

  const cancelPrintEditDraft = () => {
    setPrintEditTarget(null)
    setPrintEditDraft('')
  }

  const renderEditableQuestionBlock = (questionId, field, value, className = '', editEnabled = false) => {
    if (!editEnabled) {
      return <ExamPaperMathText value={value} className={className} />
    }
    return (
      <button
        type="button"
        onClick={() => openQuestionPrintEdit(questionId, field, value)}
        className={`print-hidden w-full cursor-text rounded text-left ring-offset-1 hover:bg-indigo-50/60 hover:ring-2 hover:ring-indigo-200 ${className}`}
      >
        <ExamPaperMathText value={value} className={className} />
      </button>
    )
  }

  const renderPaperDocument = ({ includeSectionEditors = false, enablePrintEdit = false } = {}) => (
    <section
      className="exam-paper min-w-0 rounded-xl border border-slate-300 bg-white p-6 shadow-sm md:p-8"
      style={printSpacingStyle}
    >
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-slate-500">
          <Loader2 size={16} className="animate-spin" /> Loading paper...
        </div>
      ) : displayQuestions.length === 0 ? (
        <p className="py-10 text-center text-slate-500">
          Add questions from the catalog to build your paper. Adjust marks before saving.
        </p>
      ) : (
        <div className="exam-paper-content mx-auto min-w-0 w-full text-black">
          <header className="exam-paper-header">
            <div className="exam-paper-header-row">
              <div className="exam-paper-header-brand">
                {previewLogoSrc ? (
                  <img src={previewLogoSrc} alt="School logo" className="exam-paper-logo" />
                ) : null}
                <div className="exam-paper-header-titles">
                  <div className="exam-paper-header-titles-block">
                  <h1 className="exam-paper-school-name">{form.schoolName || selectedPaper?.schoolName}</h1>
                  <div className="exam-paper-school-rule" aria-hidden="true" />
                  <h2
                    className="exam-paper-exam-title"
                    dangerouslySetInnerHTML={{
                      __html: formatExamTitleForPrint(draftExamTitleLabel),
                    }}
                  />
                  </div>
                </div>
              </div>
            </div>
          </header>

          <div className="exam-paper-meta grid min-w-0 grid-cols-2 gap-x-4 gap-y-0.5">
            <div className="min-w-0">
              <p>
                <strong>Subject:</strong> {previewSubjectName} (
                {formatExamTypeDisplay(form.examType || selectedPaper?.examType)})
              </p>
              <p>
                <strong>Class:</strong> {previewClassName}
              </p>
            </div>
            <div className="min-w-0 text-right">
              <p>
                <strong>Marks:</strong> {previewTotalMarks}
              </p>
              <p>
                <strong>Time:</strong> {formatExamDurationLabel(previewDurationMinutes)}
              </p>
            </div>
            {showStudentNameRollSectionRow ? (
              <div className="col-span-2 min-w-0 pt-1">
                <table className="exam-paper-student-table w-full">
                  <tbody>
                    <tr>
                      <td className="exam-paper-student-name-col w-[58%] min-w-0 py-0 pr-3 align-bottom">
                        <div className="flex w-full min-w-0 items-end gap-2">
                          <strong className="shrink-0 whitespace-nowrap">Name:</strong>
                          <span className="block min-h-[1.1em] min-w-0 flex-1 border-b border-black pb-[2px]" />
                        </div>
                      </td>
                      <td className="w-[21%] min-w-0 py-0 px-2 align-bottom">
                        <div className="flex w-full min-w-0 items-end gap-2">
                          <strong className="shrink-0 whitespace-nowrap">Roll No.:</strong>
                          <span className="block min-h-[1.1em] min-w-[3.25rem] flex-1 border-b border-black pb-[2px]" />
                        </div>
                      </td>
                      <td className="w-[21%] min-w-0 py-0 pl-2 align-bottom">
                        <div className="flex w-full min-w-0 items-end gap-2">
                          <strong className="shrink-0 whitespace-nowrap">Section:</strong>
                          <span className="block min-h-[1.1em] min-w-[3rem] flex-1 border-b border-black pb-[2px]" />
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>

          {showResolvedHeaderNote ? (
            enablePrintEdit ? (
              <div className="exam-paper-meta mb-2 block print-hidden">
                <strong>Note:</strong>
                <ExamPaperRichTextField
                  className="mt-1"
                  value={resolvedHeaderNote}
                  onChange={(html) =>
                    setPrintTweaks((previous) => ({ ...previous, headerNote: html }))
                  }
                  minHeight="5rem"
                />
              </div>
            ) : null
          ) : null}
          {showResolvedHeaderNote && !enablePrintEdit ? (
            <p className="exam-paper-meta mb-2">
              <strong>Note:</strong> <ExamPaperRichView value={resolvedHeaderNote} />
            </p>
          ) : null}
          {groupedPreviewQuestions.map(([section, questions]) => {
            if (isLanguageExamSubject) {
              let runningNumber = 1
              const config = sectionConfigMap.get(section)
              const rtl = activeCatalogProfile === 'urdu'
              return (
                <section
                  key={`lang-${section}`}
                  className="exam-paper-section exam-paper-language-section"
                >
                  {previewShowSectionNames ? (
                    <p className="exam-paper-section-ref-label">
                      {resolveSectionBannerLabel(section, config?.sectionName)}
                    </p>
                  ) : null}
                  {questions.map((question, blockIndex) => {
                    const kind =
                      question.structureKind && question.structureKind !== 'standard'
                        ? question.structureKind
                        : 'choice-set'
                    const startNumber = isObjectiveExamType(previewExamType) ? runningNumber : 1
                    const block = (
                      <LanguageExamPaperBlock
                        key={`${section}-${question.id}-${question.order}`}
                        kind={kind}
                        bodyJson={question.bodyJson}
                        descriptionText={question.descriptionText}
                        marks={question.marks}
                        partIndex={blockIndex}
                        questionNumber={isChapterIndependent ? question.order : undefined}
                        preserveStoredMarks={activeCatalogProfile === 'language'}
                        startNumber={startNumber}
                        rtl={rtl}
                        wrapMarksInParentheses={Boolean(form.wrapQuestionMarksInParentheses)}
                      />
                    )
                    if (isObjectiveExamType(previewExamType)) {
                      runningNumber += countExamItems(kind, parseBody(question.bodyJson))
                    }
                    return block
                  })}
                </section>
              )
            }

            const config = sectionConfigMap.get(section)
            const sectionMode = inferSectionDisplayMode(questions)
            const optionalActive =
              Boolean(config?.optionalQuestionsEnabled) && sectionSupportsOptionalQuestions(questions)
            const optionalAttempt = optionalActive
              ? clampOptionalAttemptCount(questions.length, config?.optionalQuestionsAttemptCount)
              : null
            const sectionMarks = questions.reduce((sum, item) => sum + (Number(item.marks) || 0), 0)
            const marksPresentation = resolveSectionMarksPresentation(questions, {
              attemptCount: optionalActive ? optionalAttempt : null,
            })
            const marksText = marksPresentation.showSectionMarksOnHeading
              ? marksPresentation.marksText || config?.marksDisplayText || `${sectionMarks}`
              : ''
            let headingText =
              config?.headingText || defaultSectionHeading(section, previewExamType, sectionMode)
            if (sectionMode === 'laq' && /^Q\d+:\s*$/i.test(`${headingText}`.trim())) {
              headingText = defaultSectionHeading(section, previewExamType, sectionMode)
            }
            headingText = resolveSectionPrintField(section, 'headingText', headingText)
            const showSectionHeadingRow =
              sectionMode === 'saq' || sectionMode === 'mcq' || sectionMode === 'laq'
            const sectionHeadingParts = resolveSectionHeadingDisplay({
              sectionKey: section,
              headingText,
              examType: previewExamType,
              mode: sectionMode,
              optionalActive,
              optionalAttempt,
            })
            const baseInstructionText =
              sectionMode !== 'saq' && sectionMode !== 'laq' ? config?.instructionText || '' : ''
            const instructionText = resolveSectionPrintField(section, 'instructionText', baseInstructionText)

            const sectionReferenceLabel = previewShowSectionNames
              ? resolveSectionBannerLabel(section, config?.sectionName)
              : ''
            const showSectionMarksOnHeading = marksPresentation.showSectionMarksOnHeading
            const showPerQuestionMarks =
              sectionMode === 'mcq' ? false : marksPresentation.showPerQuestionMarks
            const sectionTweakRow = printTweaks.sections?.[section]
            const sectionCustomFont = sectionHasCustomFontSize(sectionTweakRow)
            const sectionFontPx = resolveSectionFontSizePx(sectionTweakRow)
            const activeSectionFontPx = sectionCustomFont
              ? sectionFontPx
              : DEFAULT_EXAM_SECTION_FONT_PX

            return (
              <section
                key={section}
                className={`exam-paper-section${sectionCustomFont ? ' exam-paper-section-custom-font' : ''}`}
                style={
                  sectionCustomFont
                    ? {
                        fontSize: `${sectionFontPx}px`,
                        lineHeight: 1.15,
                        '--exam-section-font-size': `${sectionFontPx}px`,
                      }
                    : undefined
                }
              >
                {enablePrintEdit ? (
                  <div className="print-hidden mb-2 flex flex-wrap items-center gap-1.5 rounded-md border border-indigo-100 bg-indigo-50/60 px-2 py-1.5 text-[11px]">
                    <span className="font-semibold text-slate-600">
                      {formatSectionRomanLabel(section)} text size
                    </span>
                    {EXAM_SECTION_FONT_SIZE_OPTIONS.map((option) => (
                      <button
                        key={option.px}
                        type="button"
                        onClick={() => setSectionFontSizePx(section, option.px)}
                        className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                          activeSectionFontPx === option.px
                            ? 'border-indigo-500 bg-indigo-600 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                ) : null}
                {showSectionHeadingRow ? (
                  <>
                    {previewShowSectionNames && sectionReferenceLabel ? (
                      <p className="exam-paper-section-ref-label">{sectionReferenceLabel}</p>
                    ) : null}
                    <div className="exam-paper-section-heading-row min-w-0">
                      {enablePrintEdit &&
                      printEditTarget?.type === 'section' &&
                      printEditTarget.sectionKey === section &&
                      printEditTarget.field === 'headingText' ? (
                        <div className="min-w-0 flex-1 print-hidden">
                          <ExamPaperRichTextField
                            value={printEditDraft}
                            onChange={setPrintEditDraft}
                            minHeight="3.5rem"
                          />
                          <div className="mt-1 flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={cancelPrintEditDraft}
                              className="rounded border border-slate-200 px-2 py-1 text-xs text-slate-600"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                updatePrintTweakSection(section, 'headingText', printEditDraft)
                                cancelPrintEditDraft()
                              }}
                              className="rounded bg-indigo-600 px-2 py-1 text-xs font-medium text-white"
                            >
                              Apply
                            </button>
                          </div>
                        </div>
                      ) : (
                        <h3
                          className={`exam-paper-section-heading min-w-0${enablePrintEdit ? ' print-hidden cursor-pointer rounded hover:bg-indigo-50/60' : ''}`}
                          onClick={
                            enablePrintEdit
                              ? () => {
                                  setPrintEditTarget({
                                    type: 'section',
                                    sectionKey: section,
                                    field: 'headingText',
                                  })
                                  setPrintEditDraft(headingText)
                                }
                              : undefined
                          }
                          role={enablePrintEdit ? 'button' : undefined}
                          tabIndex={enablePrintEdit ? 0 : undefined}
                        >
                          <span className="exam-paper-section-heading-key">{sectionHeadingParts.prefix}</span>
                          {sectionHeadingParts.body ? (
                            <>
                              {' '}
                              <span className="exam-paper-section-heading-body">
                              <ExamPaperRichView value={sectionHeadingParts.body} />
                            </span>
                            </>
                          ) : null}
                        </h3>
                      )}
                      {enablePrintEdit &&
                      printEditTarget?.type === 'section' &&
                      printEditTarget.sectionKey === section &&
                      printEditTarget.field === 'headingText' ? (
                        <h3 className="exam-paper-section-heading min-w-0 hidden print:block">
                          <span className="exam-paper-section-heading-key">{sectionHeadingParts.prefix}</span>
                          {sectionHeadingParts.body ? (
                            <>
                              {' '}
                              <span className="exam-paper-section-heading-body">
                              <ExamPaperRichView value={sectionHeadingParts.body} />
                            </span>
                            </>
                          ) : null}
                        </h3>
                      ) : null}
                      <div className="exam-paper-section-heading-aside">
                        {showSectionMarksOnHeading ? (
                          <p className="exam-paper-section-marks tabular-nums">{marksText}</p>
                        ) : null}
                        {includeSectionEditors ? (
                          <button
                            type="button"
                            onClick={() => setSectionConfigEditorKey(section)}
                            className="print-hidden ml-2 inline-flex size-7 items-center justify-center rounded border border-indigo-200 bg-white text-indigo-600 shadow-sm hover:bg-indigo-50"
                            aria-label={`Edit ${formatSectionRomanLabel(section)} settings`}
                            title="Edit section settings"
                          >
                            <Pencil size={14} />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </>
                ) : null}

                {instructionText || enablePrintEdit ? (
                  enablePrintEdit ? (
                    <div className="exam-paper-instruction block print-hidden">
                      <span className="mb-1 block text-[11px] font-medium text-slate-500">Section instruction</span>
                      <ExamPaperRichTextField
                        value={instructionText}
                        onChange={(html) => updatePrintTweakSection(section, 'instructionText', html)}
                        minHeight="3.5rem"
                      />
                    </div>
                  ) : (
                    <p className="exam-paper-instruction">
                      <ExamPaperRichView value={instructionText} />
                    </p>
                  )
                ) : null}

                {sectionMode === 'laq' ? (
                  <div className="exam-paper-saq-list exam-paper-saq-list-laq">
                    {questions.map((question, index) => {
                      const qLabel = `${formatLaqQuestionLabel(section, index)}:`
                      const parts = parseLaqParts(question.descriptionText, question.marks)
                      const hasParts = parts.length > 1 && parts[0].label

                      if (hasParts) {
                        return (
                          <div key={`${section}-${question.id}-${question.order}`} className="exam-paper-saq-item">
                            {parts.map((part, partIndex) => (
                              <div
                                key={`${question.id}-${part.label}`}
                                className={`exam-paper-saq-row exam-paper-saq-row-laq${showPerQuestionMarks ? '' : ' exam-paper-saq-row-stem-only'}`}
                              >
                                <span
                                  className={`exam-paper-saq-label select-none${partIndex === 0 ? ' exam-paper-saq-label-laq' : ''}`}
                                >
                                  {partIndex === 0 ? qLabel : `(${part.label})`}
                                </span>
                                <div className="exam-paper-question-stem min-w-0">
                                  {partIndex === 0 && enablePrintEdit
                                    ? renderEditableQuestionBlock(
                                        question.id,
                                        'descriptionText',
                                        question.descriptionText,
                                        '',
                                        enablePrintEdit,
                                      )
                                    : <ExamPaperMathText value={part.text} />}
                                  {partIndex === parts.length - 1 ? (
                                    <QuestionStemImage src={question.stemImage} className="exam-paper-stem-image" />
                                  ) : null}
                                </div>
                                {showPerQuestionMarks ? (
                                  <span className="exam-paper-saq-marks shrink-0 whitespace-nowrap text-right tabular-nums">
                                    {formatIndividualMarks(part.marks, form.wrapQuestionMarksInParentheses)}
                                  </span>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        )
                      }

                      return (
                        <div key={`${section}-${question.id}-${question.order}`} className="exam-paper-saq-item">
                          <div
                            className={`exam-paper-saq-row exam-paper-saq-row-laq${showPerQuestionMarks ? '' : ' exam-paper-saq-row-stem-only'}`}
                          >
                            <span className="exam-paper-saq-label exam-paper-saq-label-laq select-none">{qLabel}</span>
                            <div className="exam-paper-question-stem min-w-0">
                              {renderEditableQuestionBlock(
                                question.id,
                                'descriptionText',
                                question.descriptionText,
                                '',
                                enablePrintEdit,
                              )}
                              <QuestionStemImage src={question.stemImage} className="exam-paper-stem-image" />
                            </div>
                            {showPerQuestionMarks ? (
                              <span className="exam-paper-saq-marks shrink-0 whitespace-nowrap text-right tabular-nums">
                                {formatIndividualMarks(question.marks, form.wrapQuestionMarksInParentheses)}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="exam-paper-saq-list">
                    {questions.map((question, index) => (
                      <div key={`${section}-${question.id}-${question.order}`} className="exam-paper-saq-item">
                        <div
                          className={
                            question.type !== 'mcq'
                              ? `exam-paper-saq-row${showPerQuestionMarks ? '' : ' exam-paper-saq-row-stem-only'}`
                              : 'exam-paper-saq-row exam-paper-saq-row-mcq'
                          }
                        >
                          <span className="exam-paper-saq-label select-none">
                            {formatSubQuestionLabel(form.subQuestionNumberingStyle, index + 1)}
                          </span>
                          <div className="exam-paper-question-stem min-w-0">
                            {renderEditableQuestionBlock(
                              question.id,
                              'descriptionText',
                              question.descriptionText,
                              'block min-w-0 break-words',
                              enablePrintEdit,
                            )}
                            <QuestionStemImage src={question.stemImage} className="exam-paper-stem-image" />
                          </div>
                          {question.type !== 'mcq' && showPerQuestionMarks ? (
                            <span className="exam-paper-saq-marks shrink-0 whitespace-nowrap text-right tabular-nums">
                              {formatIndividualMarks(question.marks, form.wrapQuestionMarksInParentheses)}
                            </span>
                          ) : null}
                        </div>
                        {question.type === 'mcq' ? (
                          <div className="exam-paper-mcq-options grid grid-cols-2 gap-x-8">
                            <p>
                              a){' '}
                              {renderEditableQuestionBlock(
                                question.id,
                                'mcqOpt1',
                                question.mcqOpt1,
                                '',
                                enablePrintEdit,
                              )}
                            </p>
                            <p>
                              b){' '}
                              {renderEditableQuestionBlock(
                                question.id,
                                'mcqOpt2',
                                question.mcqOpt2,
                                '',
                                enablePrintEdit,
                              )}
                            </p>
                            {question.mcqOpt3 ? (
                              <p>
                                c){' '}
                                {renderEditableQuestionBlock(
                                  question.id,
                                  'mcqOpt3',
                                  question.mcqOpt3,
                                  '',
                                  enablePrintEdit,
                                )}
                              </p>
                            ) : null}
                            {question.mcqOpt4 ? (
                              <p>
                                d){' '}
                                {renderEditableQuestionBlock(
                                  question.id,
                                  'mcqOpt4',
                                  question.mcqOpt4,
                                  '',
                                  enablePrintEdit,
                                )}
                              </p>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )
          })}

          {resolvedFooterNote || enablePrintEdit ? (
            enablePrintEdit ? (
              <div className="exam-paper-meta mt-4 block border-t border-black pt-2 print-hidden">
                <strong>Note:</strong>
                <ExamPaperRichTextField
                  className="mt-1"
                  value={resolvedFooterNote}
                  onChange={(html) =>
                    setPrintTweaks((previous) => ({ ...previous, footerNote: html }))
                  }
                  minHeight="3.5rem"
                />
              </div>
            ) : resolvedFooterNote ? (
              <footer className="exam-paper-meta mt-4 border-t border-black pt-2">
                <strong>Note:</strong> <ExamPaperRichView value={resolvedFooterNote} />
              </footer>
            ) : null
          ) : null}
        </div>
      )}
    </section>
  )

  function configBlock(sectionKey) {
    const section = sectionConfigs.find((s) => s.sectionKey === sectionKey)
    if (!section) return null
    const sectionPreviewRows = previewQuestions
      .filter((item) => (item.section || 'Q1') === sectionKey)
      .map((item) => ({ marks: item.marks, type: item.type }))
    const canUseOptional = sectionSupportsOptionalQuestions(sectionPreviewRows)
    return (
      <div className="print-hidden mb-3 rounded border border-slate-200 bg-slate-50 p-2 text-xs text-slate-700">
        <p className="mb-2 font-semibold text-slate-600">
          Section «{formatSectionRomanLabel(section.sectionKey)}» ({section.sectionKey})
        </p>
        {canUseOptional ? (
          <div className="mb-3 rounded border border-amber-200 bg-amber-50/80 p-2">
            <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-700">
              <input
                type="checkbox"
                checked={Boolean(section.optionalQuestionsEnabled)}
                onChange={(e) => setSectionOptionalQuestions(section.sectionKey, e.target.checked)}
              />
              Optional questions (SAQ/LAQ — attempt any N)
            </label>
            {section.optionalQuestionsEnabled ? (
              <label className="mt-2 block">
                <span className="mb-0.5 block text-[10px] uppercase text-slate-500">Questions to attempt</span>
                <input
                  {...INTEGER_INPUT_ATTRS}
                  value={section.optionalQuestionsAttemptCount ?? ''}
                  onChange={(e) => setSectionOptionalAttemptCount(section.sectionKey, readIntegerInput(e))}
                  className="w-full max-w-[8rem] rounded border border-slate-200 bg-white px-2 py-1"
                />
                <span className="mt-1 block text-[10px] text-slate-500">
                  {sectionPreviewRows.length} in section — student attempts {section.optionalQuestionsAttemptCount ?? '…'}{' '}
                  (marks summary updates automatically)
                </span>
              </label>
            ) : null}
          </div>
        ) : null}
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block min-w-0">
            <span className="mb-0.5 block text-[10px] uppercase text-slate-500">Title (optional banner)</span>
            <input
              value={section.sectionName || ''}
              onChange={(e) => updateSectionConfig(section.sectionKey, 'sectionName', e.target.value)}
              placeholder="e.g. MCQs"
              className="w-full rounded border border-slate-200 bg-white px-2 py-1"
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-0.5 block text-[10px] uppercase text-slate-500">Marks summary (printed right)</span>
            <input
              value={section.marksDisplayText}
              onChange={(e) => updateSectionConfig(section.sectionKey, 'marksDisplayText', e.target.value)}
              className="w-full rounded border border-slate-200 bg-white px-2 py-1"
            />
          </label>
          <label className="block min-w-0 sm:col-span-2">
            <span className="mb-0.5 block text-[10px] uppercase text-slate-500">Main heading (printed left)</span>
            <input
              value={section.headingText}
              onChange={(e) => updateSectionConfig(section.sectionKey, 'headingText', e.target.value)}
              className="w-full rounded border border-slate-200 bg-white px-2 py-1"
            />
          </label>
          <label className="block min-w-0 sm:col-span-2">
            <span className="mb-0.5 block text-[10px] uppercase text-slate-500">Extra instruction (optional)</span>
            <input
              value={section.instructionText}
              onChange={(e) => updateSectionConfig(section.sectionKey, 'instructionText', e.target.value)}
              className="w-full rounded border border-slate-200 bg-white px-2 py-1"
            />
          </label>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800">
      <div className="print-hidden border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1900px] flex-wrap items-center justify-between gap-2 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <FileOutput size={18} className="text-slate-500" />
            <div>
              <h1 className="text-lg font-semibold leading-tight">Exam Maker</h1>
              <p className="text-xs text-slate-500">Build the paper, then use Print and layout</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1.5">
            <Link
              to="/academics/dashboard"
              className="self-center rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft size={14} className="mr-1 inline" />
              Back
            </Link>
            <div className="relative rounded-md border border-sky-200 bg-sky-50/70 px-2 pb-2 pt-3">
              <span className="absolute -top-2.5 left-2 rounded border border-sky-200 bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-sky-800">
                Exam
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={onCreateNewExam}
                className="rounded border border-sky-500 bg-white px-2 py-1.5 text-xs font-semibold text-sky-600 hover:bg-sky-50"
              >
                <FilePlus size={14} className="mr-1 inline" />
                New Exam
              </button>
              <button
                type="button"
                onClick={onGenerateFromSelection}
                disabled={!hasActiveExamWorkspace || isGeneratingFromSelection}
                className="rounded border border-emerald-600 bg-emerald-600 px-2 py-1.5 text-xs text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isGeneratingFromSelection ? (
                  <Loader2 size={14} className="mr-1 inline animate-spin" />
                ) : (
                  <Sparkles size={14} className="mr-1 inline" />
                )}
                {hasSessionChangesToSave ? 'Save changes' : 'Save Exam'}
              </button>
              <button
                type="button"
                onClick={openGeneratedPapersModal}
                className="rounded border border-amber-500 bg-white px-2 py-1.5 text-xs font-semibold text-amber-600 hover:bg-amber-50"
              >
                <FolderOpen size={14} className="mr-1 inline" />
                Papers
                {generatedPapers.length > 0 ? (
                  <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-medium text-amber-700">
                    {generatedPapers.length}
                  </span>
                ) : null}
              </button>
              </div>
            </div>
            <div className="relative rounded-md border border-violet-200 bg-violet-50/70 px-2 pb-2 pt-3">
              <span className="absolute -top-2.5 left-2 rounded border border-violet-200 bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-violet-800">
                Questions
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={openCatalogModal}
                disabled={!hasActiveExamWorkspace}
                className="rounded border border-indigo-500 bg-white px-2 py-1.5 text-xs font-semibold text-indigo-600 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus size={14} className="mr-1 inline" />
                Add questions
              </button>
              <button
                type="button"
                onClick={openAutoMakerModal}
                disabled={!hasActiveExamWorkspace || isLanguageExamSubject || isChapterIndependent}
                title={isLanguageExamSubject ? 'Auto maker is for standard subjects only' : undefined}
                className="rounded border border-orange-500 bg-white px-2 py-1.5 text-xs font-semibold text-orange-600 hover:bg-orange-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Sparkles size={14} className="mr-1 inline" />
                Auto maker
              </button>
              <button
                type="button"
                onClick={() => setIsPaperSetupOpen(true)}
                disabled={!hasActiveExamWorkspace}
                className="rounded border border-violet-500 bg-white px-2 py-1.5 text-xs font-semibold text-violet-600 hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ClipboardList size={14} className="mr-1 inline" />
                Paper setup
              </button>
              </div>
            </div>
            <div className="relative rounded-md border border-fuchsia-200 bg-fuchsia-50/70 px-2 pb-2 pt-3">
              <span className="absolute -top-2.5 left-2 rounded border border-fuchsia-200 bg-fuchsia-100 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-fuchsia-800">
                Print
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={openPrintAndLayoutModal}
                disabled={!hasActiveExamWorkspace}
                className="rounded border border-teal-600 bg-teal-600 px-2 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <LayoutTemplate size={14} className="mr-1 inline" />
                Print and layout
              </button>
              <button
                type="button"
                onClick={onExportWord}
                disabled={!hasActiveExamWorkspace}
                className="rounded border border-slate-400 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FileOutput size={14} className="mr-1 inline" />
                Word
              </button>
              <button
                type="button"
                onClick={onPrint}
                disabled={!hasActiveExamWorkspace}
                className="rounded border border-fuchsia-500 bg-white px-2 py-1.5 text-xs font-semibold text-fuchsia-600 hover:bg-fuchsia-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Printer size={14} className="mr-1 inline" />
                Quick print
              </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {error ? (
        <div className="print-hidden mx-auto mb-2 max-w-[1900px] px-3">
          <div className="flex items-center justify-between rounded border border-rose-200 bg-rose-50 px-2 py-1.5 text-xs text-rose-800">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError('')}
              className="ml-2 text-rose-600 hover:text-rose-800"
              aria-label="Dismiss error"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      ) : null}

      <main className="print-hidden mx-auto grid max-h-[calc(100vh-5.25rem)] max-w-[1900px] min-h-0 grid-cols-1 gap-3 px-3 pb-3 lg:grid-cols-2">
        <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="shrink-0 border-b border-slate-100 px-3 py-2 text-xs font-medium text-slate-600">Live paper</div>
          <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50/80 p-2">
            {renderPaperDocument({ includeSectionEditors: true })}
          </div>
        </div>

        <div className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 px-3 py-2">
            <p className="text-xs font-medium text-slate-600">
              Selected ({selectedWithDetails.length}) — marks required (≥1)
            </p>
            <button
              type="button"
              onClick={openCatalogModal}
              disabled={!hasActiveExamWorkspace}
              className="inline-flex items-center gap-1 rounded border border-indigo-500 bg-white px-2 py-1 text-[11px] font-semibold text-indigo-600 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus size={12} />
              Add questions
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {selectedWithDetails.length === 0 ? (
              <div className="flex h-full min-h-[12rem] flex-col items-center justify-center gap-2 px-4 text-center">
                <p className="text-xs text-slate-500">No questions on this paper yet.</p>
                <button
                  type="button"
                  onClick={openCatalogModal}
                  disabled={!hasActiveExamWorkspace}
                  className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus size={14} />
                  Browse catalog
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {selectedWithDetails.map((item) => {
                  const resolvedRowMarks = resolveCatalogRowMarks(item)
                  const languageMarksFromItems =
                    isLanguageExamSubject &&
                    isObjectiveLanguageKind(item.question?.structureKind)
                  return (
                  <div
                    key={item.questionId}
                    className="flex flex-wrap items-end gap-2 rounded border border-slate-200 bg-slate-50/80 p-2"
                  >
                    <label className="text-[11px]">
                      <span className="block text-slate-500">Order</span>
                      <input
                        {...INTEGER_INPUT_ATTRS}
                        value={item.questionOrder}
                        onChange={(e) =>
                          updateSelectedQuestion(item.questionId, 'questionOrder', readIntegerInput(e))
                        }
                        onBlur={(e) => commitQuestionOrder(item.questionId, readIntegerInput(e))}
                        className="w-14 rounded border border-slate-200 px-1 py-0.5 text-xs"
                      />
                    </label>
                    <label className="text-[11px]">
                      <span className="block text-slate-500">Section</span>
                      <select
                        value={item.section}
                        onChange={(e) => updateSelectedQuestion(item.questionId, 'section', e.target.value)}
                        className="rounded border border-slate-200 px-1 py-0.5 text-xs"
                      >
                        {sectionOptions.map((section) => (
                          <option key={section.value} value={section.value}>
                            {section.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-[11px]">
                      <span className="block text-slate-500">Marks *</span>
                      <input
                        {...INTEGER_INPUT_ATTRS}
                        required
                        value={languageMarksFromItems ? resolvedRowMarks : item.marks}
                        readOnly={languageMarksFromItems}
                        title={
                          languageMarksFromItems
                            ? 'One mark per sub-question in this block'
                            : undefined
                        }
                        onChange={(e) =>
                          updateSelectedQuestion(
                            item.questionId,
                            'marks',
                            Math.max(1, Math.min(100, Number(readIntegerInput(e)) || 1)),
                          )
                        }
                        className="w-16 rounded border border-slate-200 px-1 py-0.5 text-xs disabled:bg-slate-100"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => removeSelectedQuestion(item.questionId)}
                      className="ml-auto rounded border border-rose-200 p-1 text-rose-600 hover:bg-rose-50"
                      aria-label="Remove question"
                    >
                      <Trash2 size={14} />
                    </button>
                    <div className="w-full truncate text-[11px] text-slate-600">
                      <ExamPaperMathText value={item.question?.descriptionText || ''} />
                      <QuestionStemImage
                        src={item.question?.stemImage}
                        className="mt-1 max-h-20 rounded border border-slate-200 bg-white p-0.5"
                      />
                    </div>
                  </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Paper setup modal */}
      <div
        role="presentation"
        className={`print-hidden fixed inset-0 z-[92] flex items-center justify-center p-4 transition-all duration-300 ${
          isPaperSetupOpen
            ? 'pointer-events-auto bg-slate-900/40 opacity-100 backdrop-blur-sm'
            : 'pointer-events-none bg-slate-900/0 opacity-0 backdrop-blur-0'
        }`}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="minimal-paper-setup-title"
          className={`flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-xl transition ${
            isPaperSetupOpen ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h2 id="minimal-paper-setup-title" className="text-sm font-semibold">
              Paper setup
            </h2>
            <button
              type="button"
              onClick={() => setIsPaperSetupOpen(false)}
              className="rounded p-1 text-slate-500 hover:bg-slate-100"
              aria-label="Close paper setup"
            >
              <X size={18} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="block text-xs">
                <span className="mb-1 block text-slate-600">Class</span>
                <Select
                  options={classOptions}
                  value={selectedClass}
                  onChange={(option) => setForm((p) => ({ ...p, classId: option?.value ? String(option.value) : '' }))}
                  placeholder="Choose class"
                />
              </label>
              <label className="block text-xs">
                <span className="mb-1 block text-slate-600">Subject</span>
                <Select
                  options={subjectOptions}
                  value={selectedSubject}
                  onChange={(option) => setForm((p) => ({ ...p, subjectId: option?.value ? String(option.value) : '' }))}
                  placeholder="Choose subject"
                />
              </label>
              <label className="block text-xs" htmlFor="minimal-paper-setup-exam-type">
                <span className="mb-1 block text-slate-600">Exam type</span>
                <select
                  id="minimal-paper-setup-exam-type"
                  value={form.examType}
                  onChange={(e) => {
                    const examType = e.target.value
                    setForm((previous) => ({
                      ...previous,
                      examType,
                      headerNote:
                        isSubjectiveExamType(examType) && isDefaultObjectiveHeaderNote(previous.headerNote)
                          ? ''
                          : previous.headerNote,
                    }))
                  }}
                  className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-sm"
                >
                  <option value={EXAM_TYPE.OBJECTIVE}>{formatExamTypeDisplay(EXAM_TYPE.OBJECTIVE)}</option>
                  <option value={EXAM_TYPE.SUBJECTIVE}>{formatExamTypeDisplay(EXAM_TYPE.SUBJECTIVE)}</option>
                </select>
              </label>
              <label className="block text-xs">
                <span className="mb-1 block text-slate-600">Exam title</span>
                <Select
                  options={examTitleOptions}
                  value={selectedExamTitle}
                  onChange={(option) => setForm((p) => ({ ...p, examTitleId: option?.value ? String(option.value) : '' }))}
                  placeholder={examTitles.length ? 'Choose exam title' : 'No titles'}
                  isDisabled={!examTitles.length}
                />
              </label>
              <label className="block text-xs sm:col-span-2 lg:col-span-2">
                <span className="mb-1 block text-slate-600">Paper name</span>
                <input
                  value={form.paperName}
                  onChange={(e) => setForm((p) => ({ ...p, paperName: e.target.value }))}
                  placeholder="e.g. Set A, Version 1"
                  maxLength={200}
                  className="w-full rounded border border-slate-200 px-2 py-2 text-sm"
                />
              </label>
              <label className="block text-xs">
                <span className="mb-1 block text-slate-600">Duration (minutes)</span>
                <input
                  {...INTEGER_INPUT_ATTRS}
                  value={form.durationMinutes}
                  onChange={(e) => setForm((p) => ({ ...p, durationMinutes: readIntegerInput(e) }))}
                  className="w-full rounded border border-slate-200 px-2 py-2 text-sm"
                />
              </label>
            </div>
            <label className="mt-4 block text-xs">
              <span className="mb-1 block text-slate-600">Header note</span>
              <textarea
                value={form.headerNote}
                onChange={(e) => setForm((p) => ({ ...p, headerNote: e.target.value }))}
                rows={4}
                className="w-full rounded border border-slate-200 px-2 py-2 text-sm"
              />
            </label>
            <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(form.showSectionNames)}
                onChange={(e) => setForm((p) => ({ ...p, showSectionNames: e.target.checked }))}
              />
              Show section names in paper
            </label>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block text-xs">
                <span className="mb-1 block text-slate-600">Sub-question numbering</span>
                <select
                  value={form.subQuestionNumberingStyle}
                  onChange={(e) => setForm((p) => ({ ...p, subQuestionNumberingStyle: e.target.value }))}
                  className="w-full rounded border border-slate-200 px-2 py-2 text-sm"
                >
                  <option value="roman">Roman (i, ii…)</option>
                  <option value="numeric">Numbers (1, 2…)</option>
                  <option value="alpha">Letters (a, b…)</option>
                </select>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-sm sm:mt-5">
                <input
                  type="checkbox"
                  checked={Boolean(form.wrapQuestionMarksInParentheses)}
                  onChange={(e) => setForm((p) => ({ ...p, wrapQuestionMarksInParentheses: e.target.checked }))}
                />
                Wrap marks in ( )
              </label>
            </div>
          </div>
          <div className="shrink-0 border-t border-slate-200 px-4 py-3">
            {suppressPaperPreload ? (
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => resetExamWorkspace({ openPaperSetupModal: false, enablePreloadSuppression: false })}
                  className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!normalizePaperName(form.paperName)) {
                      setError('Enter a paper name before continuing (e.g. Set A).')
                      return
                    }
                    setError('')
                    setSuppressPaperPreload(false)
                    setIsPaperSetupOpen(false)
                  }}
                  className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                >
                  Apply setup &amp; continue
                </button>
                <p className="w-full text-right text-[11px] text-slate-500">
                  Choose class, subject, exam title, paper name, and objective vs subjective, then continue. Saved
                  papers are not loaded until you apply (avoids loading the wrong version or exam type).
                </p>
              </div>
            ) : (
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsPaperSetupOpen(false)}
                  className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!normalizePaperName(form.paperName)) {
                      setError('Enter a paper name (e.g. Set A).')
                      return
                    }
                    setError('')
                    setIsPaperSetupOpen(false)
                  }}
                  className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                >
                  Save setup
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Question catalog modal */}
      <div
        role="presentation"
        className={`print-hidden fixed inset-0 z-[93] flex items-center justify-center p-4 transition-all duration-300 ${
          isCatalogModalOpen
            ? 'pointer-events-auto bg-slate-900/40 opacity-100 backdrop-blur-sm'
            : 'pointer-events-none bg-slate-900/0 opacity-0 backdrop-blur-0'
        }`}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="minimal-catalog-title"
          className={`flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-xl transition ${
            isCatalogModalOpen ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
          }`}
        >
          <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-3">
            <div className="min-w-0">
              <h2 id="minimal-catalog-title" className="text-sm font-semibold">
                Question catalog
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Choose a chapter, then click a row to add. Search filters within that chapter.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsCatalogModalOpen(false)}
              className="rounded p-1 text-slate-500 hover:bg-slate-100"
              aria-label="Close catalog"
            >
              <X size={18} />
            </button>
          </div>

          <div className="shrink-0 border-b border-slate-100 px-4 py-3">
            <div className="flex flex-wrap items-end gap-2">
              {isChapterIndependent ? <p className="min-w-[12rem] flex-1 text-sm text-slate-600">Shared subject bank ? available for {selectedClass?.label}</p> : <label className="min-w-[12rem] flex-1 text-xs">
                <span className="mb-1 block text-slate-600">Chapter</span>
                <select
                  value={catalogChapterId}
                  onChange={(e) => setCatalogChapterId(e.target.value)}
                  disabled={isChaptersLoading || !catalogChapterOptions.length}
                  className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-sm disabled:bg-slate-50"
                >
                  <option value="">
                    {isChaptersLoading
                      ? 'Loading chapters…'
                      : catalogChapterOptions.length
                        ? 'Select chapter'
                        : 'No chapters for this class & subject'}
                  </option>
                  {catalogChapterOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>}
              <select
                value={poolFilters.category}
                onChange={(e) => setPoolFilters((p) => ({ ...p, category: e.target.value }))}
                className="rounded border border-slate-200 px-2 py-2 text-xs"
                aria-label="Category filter"
              >
                <option value="all">All categories</option>
                <option value="exercise">Exercise</option>
                <option value="text">Text</option>
                <option value="board">Board</option>
              </select>
              {isLanguageExamSubject ? (
                <select
                  value={poolFilters.structureKind}
                  onChange={(e) => setPoolFilters((p) => ({ ...p, structureKind: e.target.value }))}
                  className="min-w-[9rem] rounded border border-slate-200 px-2 py-2 text-xs"
                  aria-label="Block type filter"
                >
                  <option value="all">All block types</option>
                  {languageKindFilterOptions.map((kind) => (
                    <option key={kind.id} value={kind.id}>{kind.label}</option>
                  ))}
                </select>
              ) : null}
              {catalogTypesForCurrentExam.length > 1 ? (
                <div className="flex items-center gap-2 py-2 text-xs">
                  {CATALOG_TYPE_OPTIONS.filter((type) => catalogTypesForCurrentExam.includes(type.value)).map(
                    (type) => (
                      <label key={type.value} className="inline-flex cursor-pointer items-center gap-1">
                        <input
                          type="radio"
                          name="minimal-catalog-type-modal"
                          value={type.value}
                          checked={poolFilters.type === type.value}
                          onChange={(e) => setPoolFilters((p) => ({ ...p, type: e.target.value }))}
                        />
                        {type.label}
                      </label>
                    ),
                  )}
                </div>
              ) : (
                <span className="py-2 text-xs font-medium uppercase text-slate-600">
                  {CATALOG_TYPE_OPTIONS.find((type) => type.value === catalogTypesForCurrentExam[0])?.label ||
                    'MCQ'}
                </span>
              )}
              <div className="relative min-w-[10rem] flex-1">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  value={poolFilters.search}
                  onChange={(e) => setPoolFilters((p) => ({ ...p, search: e.target.value }))}
                  placeholder="Search in chapter…"
                  disabled={!canBrowseCatalog}
                  className="w-full rounded border border-slate-200 py-2 pl-8 pr-8 text-sm disabled:bg-slate-50"
                />
                {isPoolLoading ? (
                  <Loader2
                    size={14}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 animate-spin text-slate-400"
                  />
                ) : null}
              </div>
            </div>
            {selectedClass && selectedSubject ? (
              <p className="mt-2 text-[11px] text-slate-500">
                {selectedClass.label} · {selectedSubject.label}
                {canBrowseCatalog && poolScoped.length > 0 ? (
                  <span className="text-slate-400">
                    {' '}
                    · showing {poolScoped.length}
                    {poolScoped.length >= 120 ? '+' : ''} question{poolScoped.length === 1 ? '' : 's'}
                  </span>
                ) : null}
              </p>
            ) : null}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4 pt-2">
            <div className="overflow-hidden rounded border border-slate-200">
              <table className="exam-maker-catalog-table w-full text-xs">
                <thead className="sticky top-0 z-[1] bg-slate-100">
                  <tr>
                    <th className="border px-2 py-1 text-left">{isLanguageExamSubject ? 'Block' : 'Type'}</th>
                    <th className="border px-2 py-1 text-left">Cat</th>
                    <th className="border px-2 py-1 text-left">{isLanguageExamSubject ? 'Heading' : 'Question'}</th>
                  </tr>
                </thead>
                <tbody>
                  {poolScoped.map((q) => (
                    <tr
                      key={q.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => addQuestionFromCatalog(q)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          addQuestionFromCatalog(q)
                        }
                      }}
                      className={`cursor-pointer align-top hover:bg-indigo-50/60 ${selectedQuestionIds.has(q.id) ? 'bg-emerald-50/80' : ''}`}
                    >
                      <td className="border border-slate-200 px-2 py-1">
                        {isLanguageExamSubject
                          ? structureLabel(q.structureKind)
                          : `${q.type}`.toUpperCase()}
                      </td>
                      <td className="border border-slate-200 px-2 py-1 uppercase">{q.category}</td>
                      <td className="border border-slate-200 px-2 py-1 leading-snug">
                        <ExamPaperMathText value={q.descriptionText} />
                        {isLanguageExamSubject ? (
                          <span className="mt-0.5 block text-[10px] text-slate-500">
                            {summarizeBody(q.structureKind, parseBody(q.bodyJson))}
                          </span>
                        ) : null}
                        <QuestionStemImage
                          src={q.stemImage}
                          className="mt-1 max-h-24 rounded border border-slate-200 bg-white p-0.5"
                        />
                        {selectedQuestionIds.has(q.id) ? (
                          <span className="mt-1 block text-[10px] font-medium text-emerald-700">
                            Already on paper
                          </span>
                        ) : (
                          <span className="mt-1 block text-[10px] text-slate-400">Click to add</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!canBrowseCatalog ? (
                <p className="px-2 py-8 text-center text-sm text-slate-500">Select a chapter to browse questions.</p>
              ) : isPoolLoading ? (
                <p className="flex items-center justify-center gap-2 px-2 py-8 text-sm text-slate-500">
                  <Loader2 size={16} className="animate-spin" />
                  Loading questions…
                </p>
              ) : poolScoped.length === 0 ? (
                <p className="px-2 py-8 text-center text-sm text-slate-500">
                  {debouncedPoolSearch ? 'No matching questions.' : 'No questions available for this selection.'}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 justify-end border-t border-slate-200 px-4 py-3">
            <button
              type="button"
              onClick={() => setIsCatalogModalOpen(false)}
              className="rounded-md bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-900"
            >
              Done
            </button>
          </div>
        </div>
      </div>

      {/* Auto question paper maker */}
      <div
        role="presentation"
        className={`print-hidden fixed inset-0 z-[94] flex items-center justify-center p-4 transition-all duration-300 ${
          isAutoMakerOpen
            ? 'pointer-events-auto bg-slate-900/40 opacity-100 backdrop-blur-sm'
            : 'pointer-events-none bg-slate-900/0 opacity-0 backdrop-blur-0'
        }`}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="minimal-auto-maker-title"
          className={`flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white shadow-xl transition ${
            isAutoMakerOpen ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
          }`}
        >
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <div className="min-w-0">
              <h2 id="minimal-auto-maker-title" className="text-sm font-semibold">
                Auto QuestionPaper maker
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Enter how many questions to take from each chapter. The paper saves and reloads automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!isRandomizingPaper) setIsAutoMakerOpen(false)
              }}
              className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
              disabled={isRandomizingPaper}
              aria-label="Close auto question paper maker"
            >
              <X size={18} />
            </button>
          </div>

          <div className="shrink-0 border-b border-slate-100 px-4 py-3 text-xs text-slate-600">
            {selectedClass && selectedSubject ? (
              <p>
                {selectedClass.label} · {selectedSubject.label} · {formatExamTypeDisplay(form.examType)}
                {autoPlanTotal > 0 ? (
                  <span className="ml-2 rounded bg-orange-100 px-2 py-0.5 font-semibold text-orange-700">
                    {autoPlanTotal} question{autoPlanTotal === 1 ? '' : 's'}
                  </span>
                ) : null}
              </p>
            ) : (
              <p>Select class and subject in Paper setup first.</p>
            )}
          </div>

          {(autoMakerAlert || isAutoAvailabilityLoading) ? (
            <div className="shrink-0 px-4 pt-3">
              {isAutoAvailabilityLoading ? (
                <div className="flex items-center gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
                  <Loader2 size={16} className="animate-spin" />
                  Checking available questions by chapter...
                </div>
              ) : autoMakerAlert ? (
                <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  {autoMakerAlert}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {isChaptersLoading ? (
              <p className="flex items-center justify-center gap-2 rounded border border-slate-200 px-3 py-8 text-sm text-slate-500">
                <Loader2 size={16} className="animate-spin" />
                Loading chapters...
              </p>
            ) : chapters.length === 0 ? (
              <p className="rounded border border-amber-200 bg-amber-50 px-3 py-8 text-center text-sm text-amber-800">
                No chapters found for this class and subject.
              </p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {chapters.map((chapter) => {
                  const plan = autoChapterPlan[chapter.id] || {}
                  const available = autoQuestionAvailability[chapter.id] || {}
                  const hasIssue = autoAvailabilityIssues.some((issue) => issue.chapterId === chapter.id)
                  const visibleAvailableTotal = autoQuestionTypes.reduce(
                    (sum, type) => sum + Number(available[`${type}Count`] || 0),
                    0,
                  )
                  const hasNoAvailableQuestions = !isAutoAvailabilityLoading && visibleAvailableTotal === 0
                  return (
                    <div
                      key={chapter.id}
                      className={`rounded-lg border p-3 ${
                        hasNoAvailableQuestions
                          ? 'border-rose-200 bg-rose-50/70'
                          : hasIssue
                            ? 'border-amber-300 bg-slate-50 ring-1 ring-amber-200'
                            : 'border-slate-200 bg-slate-50'
                      }`}
                    >
                      <div className="mb-3 min-w-0">
                        <p className={`truncate text-sm font-semibold ${hasNoAvailableQuestions ? 'text-rose-900' : 'text-slate-800'}`}>
                          Chapter {chapter.chapterNo}
                        </p>
                        <p className={`line-clamp-2 text-xs ${hasNoAvailableQuestions ? 'text-rose-700' : 'text-slate-500'}`}>
                          {chapter.chapterName}
                        </p>
                        {hasNoAvailableQuestions ? (
                          <p className="mt-1 text-[11px] font-medium text-rose-700">
                            No available questions for this paper type.
                          </p>
                        ) : null}
                      </div>
                      <div className="grid grid-cols-1 gap-2">
                        {autoQuestionTypes.includes(QUESTION_TYPE.MCQ) ? (
                          <label className="block text-xs">
                            <span className="mb-1 flex items-center justify-between gap-2 font-medium text-slate-600">
                              <span>MCQ count</span>
                              <span className="font-normal text-slate-400">
                                Available: {Number(available.mcqCount || 0)}
                              </span>
                            </span>
                            <input
                              {...INTEGER_INPUT_ATTRS}
                              value={plan.mcqCount ?? ''}
                              onChange={(e) => updateAutoChapterCount(chapter.id, 'mcqCount', readIntegerInput(e))}
                              placeholder="0"
                              disabled={isAutoAvailabilityLoading || isRandomizingPaper || hasNoAvailableQuestions}
                              className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-sm disabled:bg-slate-100"
                            />
                          </label>
                        ) : null}
                        {autoQuestionTypes.includes(QUESTION_TYPE.SAQ) ? (
                          <label className="block text-xs">
                            <span className="mb-1 flex items-center justify-between gap-2 font-medium text-slate-600">
                              <span>SAQ count</span>
                              <span className="font-normal text-slate-400">
                                Available: {Number(available.saqCount || 0)}
                              </span>
                            </span>
                            <input
                              {...INTEGER_INPUT_ATTRS}
                              value={plan.saqCount ?? ''}
                              onChange={(e) => updateAutoChapterCount(chapter.id, 'saqCount', readIntegerInput(e))}
                              placeholder="0"
                              disabled={isAutoAvailabilityLoading || isRandomizingPaper || hasNoAvailableQuestions}
                              className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-sm disabled:bg-slate-100"
                            />
                          </label>
                        ) : null}
                        {autoQuestionTypes.includes(QUESTION_TYPE.LAQ) ? (
                          <label className="block text-xs">
                            <span className="mb-1 flex items-center justify-between gap-2 font-medium text-slate-600">
                              <span>LAQ count</span>
                              <span className="font-normal text-slate-400">
                                Available: {Number(available.laqCount || 0)}
                              </span>
                            </span>
                            <input
                              {...INTEGER_INPUT_ATTRS}
                              value={plan.laqCount ?? ''}
                              onChange={(e) => updateAutoChapterCount(chapter.id, 'laqCount', readIntegerInput(e))}
                              placeholder="0"
                              disabled={isAutoAvailabilityLoading || isRandomizingPaper || hasNoAvailableQuestions}
                              className="w-full rounded border border-slate-200 bg-white px-2 py-2 text-sm disabled:bg-slate-100"
                            />
                          </label>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3">
            <button
              type="button"
              onClick={clearAutoChapterPlan}
              disabled={isRandomizingPaper || autoPlanTotal === 0}
              className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Clear counts
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIsAutoMakerOpen(false)}
                disabled={isRandomizingPaper}
                className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={randomizePaperFromChapters}
                disabled={
                  isRandomizingPaper ||
                  autoPlanTotal === 0 ||
                  isChaptersLoading ||
                  isAutoAvailabilityLoading ||
                  autoAvailabilityIssues.length > 0
                }
                className="inline-flex items-center rounded-md bg-orange-600 px-4 py-2 text-sm font-medium text-white hover:bg-orange-700 disabled:opacity-50"
              >
                {isRandomizingPaper ? (
                  <Loader2 size={16} className="mr-2 animate-spin" />
                ) : (
                  <Sparkles size={16} className="mr-2" />
                )}
                Make randomized paper
              </button>
            </div>
          </div>
        </div>
      </div>

      {isAutoWarningOpen ? (
        <div
          role="presentation"
          className="print-hidden fixed inset-0 z-[98] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
        >
          <div role="alertdialog" aria-modal="true" className="w-full max-w-md rounded-xl border border-amber-200 bg-white shadow-xl">
            <div className="border-b border-amber-100 bg-amber-50 px-4 py-3">
              <h3 className="text-sm font-semibold text-amber-900">Randomizing will erase current questions</h3>
              <p className="mt-1 text-xs text-amber-800">
                This paper already has {selectedQuestions.length} question{selectedQuestions.length === 1 ? '' : 's'}.
                Continuing will replace them with a new randomized selection.
              </p>
            </div>
            <div className="flex justify-end gap-2 px-4 py-3">
              <button
                type="button"
                onClick={() => setIsAutoWarningOpen(false)}
                className="rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
              >
                Keep current paper
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsAutoWarningOpen(false)
                  setAutoMakerAlert('')
                  setIsAutoMakerOpen(true)
                }}
                className="rounded-md bg-amber-600 px-3 py-2 text-sm font-medium text-white hover:bg-amber-700"
              >
                Continue to randomize
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Generated papers */}
      <div
        role="presentation"
        className={`print-hidden fixed inset-0 z-[91] flex items-center justify-center p-4 transition-all duration-300 ${
          isGeneratedPapersOpen
            ? 'pointer-events-auto bg-slate-900/40 opacity-100 backdrop-blur-sm'
            : 'pointer-events-none bg-slate-900/0 opacity-0 backdrop-blur-0'
        }`}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="minimal-generated-papers-title"
          className={`flex max-h-[92vh] w-full max-w-6xl flex-col rounded-xl bg-white shadow-xl transition ${
            isGeneratedPapersOpen ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <div className="min-w-0">
              <h3 id="minimal-generated-papers-title" className="text-sm font-semibold">
                Generated papers
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">Pick a saved paper to edit, or create a new exam.</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onCreateNewExam}
                className="inline-flex items-center rounded border border-sky-500 bg-white px-2.5 py-1.5 text-xs font-semibold text-sky-600 hover:bg-sky-50"
              >
                <FilePlus size={14} className="mr-1" />
                New Exam
              </button>
              <button type="button" onClick={closeGeneratedPapersModal} className="rounded p-1 text-slate-500 hover:bg-slate-100">
                <X size={18} />
              </button>
            </div>
          </div>
          <div className="border-b border-slate-200 px-4 pb-3">
            <label className="relative block">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" strokeWidth={2} />
              <input
                type="search"
                value={generatedPapersSearch}
                onChange={(e) => setGeneratedPapersSearch(e.target.value)}
                placeholder="Search name, class, subject, Obj, Subj…"
                className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-2 text-sm shadow-sm placeholder:text-slate-400 focus:border-indigo-300 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              />
            </label>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden p-4">
            {generatedPapers.length === 0 ? (
              <p className="text-sm text-slate-500">
                No papers yet. Use <span className="font-medium text-sky-600">New Exam</span> above to create one.
              </p>
            ) : filteredGeneratedPapers.length === 0 ? (
              <p className="text-sm text-slate-500">No papers match your search.</p>
            ) : (
              <div className="grid h-full min-h-[min(60vh,520px)] grid-cols-1 gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
                <section className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <h4 className="shrink-0 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-bold uppercase tracking-wide text-slate-700">
                    Subjects
                    <span className="ml-2 font-normal normal-case text-slate-500">
                      ({generatedPapersBySubject.length})
                    </span>
                  </h4>
                  <div className="min-h-0 flex-1 overflow-y-auto p-2">
                    <div className="space-y-1">
                      {generatedPapersBySubject.map((group) => {
                        const isActive = group.subjectName === activeGeneratedSubject
                        return (
                          <button
                            key={group.subjectName}
                            type="button"
                            onClick={() => setGeneratedPapersSubject(group.subjectName)}
                            className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm ${
                              isActive
                                ? 'bg-indigo-50 font-semibold text-indigo-900'
                                : 'text-slate-800 hover:bg-slate-50'
                            }`}
                          >
                            <span className="min-w-0 truncate">{group.subjectName}</span>
                            <span
                              className={`shrink-0 rounded px-1.5 text-xs tabular-nums ${
                                isActive ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {group.papers.length}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </section>
                <section className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <h4 className="shrink-0 border-b border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-bold uppercase tracking-wide text-slate-700">
                    {activeGeneratedSubject || 'Exams'}
                    <span className="ml-2 font-normal normal-case text-slate-500">
                      ({activeGeneratedSubjectPapers.length})
                    </span>
                  </h4>
                  <div className="min-h-0 flex-1 overflow-y-auto p-3">
                    {activeGeneratedSubjectPapers.length === 0 ? (
                      <p className="py-6 text-center text-xs text-slate-500">No exams for this subject</p>
                    ) : (
                      <div className="space-y-2">
                        {activeGeneratedSubjectPapers.map((paper) => {
                          const isObjective = normalizeExamTypeOption(paper.examType) === EXAM_TYPE.OBJECTIVE
                          return (
                            <div
                              key={paper.id}
                              className={`flex items-stretch gap-1 rounded border bg-white ${
                                selectedPaper?.id === paper.id ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  requestOpenPaper(paper.id)
                                  if (!isWorkspaceDirty) closeGeneratedPapersModal()
                                }}
                                className="min-w-0 flex-1 rounded-l px-3 py-2 text-left text-sm hover:bg-slate-50/80"
                              >
                                <p className="flex items-center gap-2 font-medium leading-snug">
                                  <span className="min-w-0 truncate">{formatPaperNameForDisplay(paper.paperName)}</span>
                                  <span
                                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                                      isObjective ? 'bg-sky-100 text-sky-800' : 'bg-violet-100 text-violet-800'
                                    }`}
                                  >
                                    {formatExamTypeShort(paper.examType)}
                                  </span>
                                </p>
                                <p className="mt-0.5 text-xs text-slate-500">
                                  {paper.className} · {paper.examTitle || '—'} · {paper.totalMarks ?? 0} marks
                                </p>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => onRequestDeletePaper(paper, e)}
                                disabled={Boolean(deletingPaperId) || Boolean(paperPendingDelete)}
                                className="shrink-0 rounded-r border-l border-slate-200 px-2.5 text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                                aria-label={`Delete ${formatPaperNameForDisplay(paper.paperName)}`}
                                title="Delete permanently"
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </section>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Unsaved changes */}
      {pendingDestructiveAction ? (
        <div
          role="presentation"
          className="print-hidden fixed inset-0 z-[97] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="unsaved-exam-changes-title"
            aria-describedby="unsaved-exam-changes-desc"
            className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl ring-1 ring-slate-200"
          >
            <h3 id="unsaved-exam-changes-title" className="text-base font-semibold text-slate-900">
              Unsaved exam changes
            </h3>
            <p id="unsaved-exam-changes-desc" className="mt-2 text-sm text-slate-600">
              You have changes that are not saved. Save your exam before leaving, or your edits will be lost.
            </p>
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={onCancelUnsavedLeave}
                disabled={isSavingBeforeLeave}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Stay on page
              </button>
              <button
                type="button"
                onClick={onConfirmLeaveWithoutSaving}
                disabled={isSavingBeforeLeave}
                className="rounded-lg border border-rose-200 bg-white px-4 py-2 text-sm font-medium text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Leave without saving
              </button>
              <button
                type="button"
                onClick={() => void onSaveBeforeLeave()}
                disabled={isSavingBeforeLeave || isGeneratingFromSelection}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-600 bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSavingBeforeLeave || isGeneratingFromSelection ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Saving…
                  </>
                ) : (
                  'Save exam'
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Delete paper confirmation */}
      {paperPendingDelete ? (
        <div
          role="presentation"
          className="print-hidden fixed inset-0 z-[96] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-paper-confirm-title"
            aria-describedby="delete-paper-confirm-desc"
            className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl ring-1 ring-slate-200"
          >
            <h3 id="delete-paper-confirm-title" className="text-base font-semibold text-slate-900">
              Delete exam paper?
            </h3>
            <p id="delete-paper-confirm-desc" className="mt-2 text-sm text-slate-600">
              <span className="font-medium text-slate-800">
                {formatPaperNameForDisplay(paperPendingDelete.paperName)}
              </span>{' '}
              will be removed permanently, including all linked questions. This cannot be undone.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onCancelDeletePaper}
                disabled={Boolean(deletingPaperId)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void onConfirmDeletePaper()}
                disabled={Boolean(deletingPaperId)}
                className="inline-flex items-center gap-2 rounded-lg border border-rose-600 bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {deletingPaperId ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Deleting…
                  </>
                ) : (
                  'Delete permanently'
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Section settings */}
      {editingSectionConfig ? (
        <div
          role="presentation"
          className="print-hidden fixed inset-0 z-[95] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="section-config-editor-title"
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-xl ring-1 ring-slate-200"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-3">
              <h3 id="section-config-editor-title" className="text-sm font-semibold text-slate-900">
                Section settings
              </h3>
              <button
                type="button"
                onClick={() => setSectionConfigEditorKey('')}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
                aria-label="Close section settings"
              >
                <X size={18} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {configBlock(editingSectionConfig.sectionKey)}
            </div>
            <div className="flex shrink-0 justify-end border-t border-slate-200 px-4 py-3">
              <button
                type="button"
                onClick={() => setSectionConfigEditorKey('')}
                className="rounded-md bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-900"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Print and layout modal */}
      <div
        role="presentation"
        className={`print-hidden fixed inset-0 z-[90] flex items-center justify-center p-4 transition-all duration-300 ${
          isPreviewOpen
            ? 'pointer-events-auto bg-slate-900/40 opacity-100 backdrop-blur-sm'
            : 'pointer-events-none bg-slate-900/0 opacity-0 backdrop-blur-0'
        }`}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="minimal-preview-title"
          className={`flex max-h-[90vh] w-full min-w-0 max-w-[1100px] flex-col rounded-xl bg-white shadow-xl transition ${
            isPreviewOpen ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
          }`}
        >
          <div className="flex shrink-0 flex-col gap-2 border-b border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <h3 id="minimal-preview-title" className="flex items-center gap-2 text-sm font-semibold">
              <LayoutTemplate size={16} className="text-teal-700" />
              Print and layout
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewEditMode((value) => !value)}
                className={`rounded border px-2 py-1.5 text-xs font-semibold ${
                  previewEditMode
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Pencil size={14} className="mr-1 inline" />
                {previewEditMode ? 'Layout editing on' : 'View only'}
              </button>
              {hasActivePrintTweaks ? (
                <button
                  type="button"
                  onClick={discardPrintTweaks}
                  className="rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                >
                  Discard adjustments
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void onSavePrintLayout()}
                disabled={!selectedPaper?.id || isSavingPrintLayout}
                title={selectedPaper?.id ? 'Save print layout for this exam' : 'Save the exam first'}
                className="rounded border border-emerald-500 bg-emerald-50 px-2 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSavingPrintLayout ? (
                  <>
                    <Loader2 size={14} className="mr-1 inline animate-spin" />
                    Saving…
                  </>
                ) : (
                  'Save print layout'
                )}
              </button>
              <button
                type="button"
                onClick={onExportWord}
                className="rounded border border-slate-500 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <FileOutput size={14} className="mr-1 inline" />
                Word
              </button>
              <button
                type="button"
                onClick={onPrint}
                className="rounded border border-fuchsia-500 bg-white px-2 py-1.5 text-xs font-semibold text-fuchsia-600 hover:bg-fuchsia-50"
              >
                <Printer size={14} className="mr-1 inline" />
                Print
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPreviewOpen(false)
                  setPreviewEditMode(false)
                  setPrintEditTarget(null)
                }}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
                aria-label="Close print and layout"
              >
                <X size={18} />
              </button>
            </div>
          </div>
          {previewEditMode ? (
            <div className="shrink-0 border-b border-indigo-100 bg-indigo-50/80 px-4 py-2 text-xs text-indigo-900">
              <p>
                Click a question or section heading to edit. Use the formatting bar on notes and headings, or pick a text
                size for each section. Use <strong>Save print layout</strong> or <strong>Save Exam</strong> to keep
                changes for this paper.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px] text-slate-700">
                <span className="font-semibold uppercase tracking-wide text-slate-500">Spacing</span>
                {[
                  { key: 'questionStep', label: 'Between questions' },
                  { key: 'sectionStep', label: 'Between sections' },
                  { key: 'laqPartStep', label: 'LAQ sub-parts' },
                ].map(({ key, label }) => {
                  const step = Number(printTweaks.spacing?.[key]) || 0
                  return (
                    <div key={key} className="flex items-center gap-1.5 rounded-md border border-indigo-100 bg-white/80 px-2 py-1">
                      <span className="text-slate-600">{label}</span>
                      <button
                        type="button"
                        disabled={step <= PRINT_SPACING_MIN_STEP}
                        onClick={() => bumpPrintSpacing(key, -1)}
                        className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        aria-label={`Decrease ${label} spacing`}
                      >
                        −
                      </button>
                      <span className="min-w-[1.25rem] text-center tabular-nums font-semibold text-slate-800">{step}</span>
                      <button
                        type="button"
                        disabled={step >= PRINT_SPACING_MAX_STEP}
                        onClick={() => bumpPrintSpacing(key, 1)}
                        className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        aria-label={`Increase ${label} spacing`}
                      >
                        +
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          ) : null}
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-slate-50 p-3">
            {renderPaperDocument({ includeSectionEditors: false, enablePrintEdit: previewEditMode })}
          </div>
        </div>
      </div>

      <div id="exam-paper-print" className="print-paper-host">
        {renderPaperDocument({ includeSectionEditors: false })}
      </div>

      {printEditTarget?.type === 'question' ? (
        <div
          role="presentation"
          className="print-hidden fixed inset-0 z-[100] flex items-end justify-center bg-slate-900/45 p-4 sm:items-center"
          onClick={cancelPrintEditDraft}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="print-question-edit-title"
            className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl ring-1 ring-slate-200"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h4 id="print-question-edit-title" className="text-sm font-semibold text-slate-900">
                Edit for print
              </h4>
              <button
                type="button"
                onClick={cancelPrintEditDraft}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
                aria-label="Close editor"
              >
                <X size={18} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <AcademicFormulaInsertToolbar
                onInsertLatex={(latex, options) => printMathFieldRef.current?.insertLatex?.(latex, options)}
                onExitScript={() => printMathFieldRef.current?.exitScript?.()}
                onInsertLineBreak={() => printMathFieldRef.current?.insertLineBreak?.()}
              />
              <div className="mt-3 rounded-lg border border-slate-200 bg-white p-2">
                <AcademicQuestionMathField
                  ref={printMathFieldRef}
                  sessionKey={printMathFieldSession}
                  latexValue={printEditDraft}
                  onLatexChange={setPrintEditDraft}
                  defaultMode="math"
                  normalizeMathPaste={normalizePrintMathPaste}
                  variant="question"
                />
              </div>
              <div className="mt-3 rounded-lg border border-slate-100 bg-slate-50 p-3">
                <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-slate-500">Print preview</p>
                <div className="exam-paper-content text-[13px] text-black">
                  <ExamPaperMathText value={printEditDraft} />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-4 py-3">
              <button
                type="button"
                onClick={cancelPrintEditDraft}
                className="rounded-md border border-slate-200 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={applyPrintEditDraft}
                className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <PopupLoader open={Boolean(popupLoaderText)} text={popupLoaderText} />
    </div>
  )
}

export default AcademicExamMakerMinimalPage
