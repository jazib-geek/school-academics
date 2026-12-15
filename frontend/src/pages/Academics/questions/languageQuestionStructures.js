export const CATALOG_PROFILE = Object.freeze({
  LANGUAGE: 'language',
  STANDARD: 'standard',
  ENGLISH: 'english',
  URDU: 'urdu',
})

const choiceItem = () => ({ text: '', options: ['', '', '', ''] })

function choiceStructure(id, label, defaultHeading, profiles = ['english']) {
  return {
    id,
    label,
    defaultHeading,
    profiles,
    coarseType: 'mcq',
    editor: 'choice',
    empty: () => ({ items: [choiceItem()] }),
  }
}

function lineStructure(id, label, defaultHeading) {
  return {
    id,
    label,
    defaultHeading,
    profiles: ['english'],
    coarseType: 'laq',
    editor: 'line',
    empty: () => ({ lines: [''] }),
  }
}
const spellingRow = () => ({ options: ['', '', '', ''] })
const lineItem = () => ({ text: '', marked: '' })
const pairItem = () => ({ left: '', right: '' })
const passageItem = () => ({ label: '', text: '' })
const questionItem = () => ({ text: '' })

export const LANGUAGE_STRUCTURES = Object.freeze([
  choiceStructure('parts-of-speech', 'Parts of speech', 'Choose the correct part of speech.', ['language']),
  ...[
    ['essay', 'Essay', 'Write an essay on the following topic.'],
    ['story', 'Story', 'Write a story with the following moral.'],
    ['translation-sentences', 'Sentence translation', 'Translate the following sentences into English.'],
    ['voice-change', 'Change the voice', 'Change the voice of the following.'],
    ['direct-indirect', 'Direct / Indirect', 'Change the following into direct / indirect speech.'],
    ['writing-alternatives', 'Writing alternatives (OR)', 'Attempt one of the following.'],
  ].map(([id, label, heading]) => ({ ...lineStructure(id, label, heading), profiles: ['language'] })),
  ...[
    ['translation-paragraph', 'Paragraph translation', 'Translate the following paragraph into English.'],
    ['custom-prompt', 'Custom prompt', 'Answer the following.'],
  ].map(([id, label, defaultHeading]) => ({ id, label, defaultHeading, profiles: ['language'], coarseType: 'laq', empty: () => ({ note: '' }) })),
  { id: 'word-pairs', label: 'Pair of words', defaultHeading: 'Use the following pairs of words in sentences.', profiles: ['language'], coarseType: 'laq', empty: () => ({ pairs: [pairItem()] }) },
  choiceStructure('choice-set', 'Choices', 'Choose the correct option.', ['english', 'urdu']),
  choiceStructure('verbs', 'Verbs', 'Choose the correct form of the verb.'),
  choiceStructure('spelling', 'Spelling', 'Choose the correct spelling.'),
  choiceStructure('synonyms-antonyms', 'Synonyms / Antonyms', 'Choose the correct synonym or antonym.'),
  choiceStructure('grammar', 'Grammar', 'Choose the correct option.'),
  lineStructure('question-answer', 'Question / Answer', 'Answer the following questions.'),
  lineStructure('summary', 'Summary', 'Write a summary.'),
  lineStructure('words-phrases-idioms', 'Words / Phrase / Idioms', 'Explain the following words, phrases, or idioms.'),
  lineStructure('letters-applications', 'Letters / Applications', 'Write a letter or an application.'),
  {
    id: 'spelling-table',
    label: 'Spelling table',
    defaultHeading: 'Choose the correct spelling.',
    profiles: ['english'],
    coarseType: 'mcq',
    empty: () => ({ rows: [spellingRow()] }),
  },
  {
    id: 'word-list',
    label: 'Word list',
    defaultHeading: 'Write meanings of these words.',
    profiles: ['english', 'urdu'],
    coarseType: 'laq',
    empty: () => ({ words: [''] }),
  },
  {
    id: 'fill-blanks',
    label: 'Fill in the blanks',
    defaultHeading: 'Fill in the blanks with suitable words.',
    profiles: ['english', 'urdu'],
    coarseType: 'laq',
    empty: () => ({ sentences: [''] }),
  },
  {
    id: 'classify-line',
    label: 'Marked word',
    defaultHeading: 'Tell whether the underlined noun is countable or uncountable.',
    profiles: ['english'],
    coarseType: 'laq',
    empty: () => ({ lines: [lineItem()] }),
  },
  {
    id: 'sentence-pair',
    label: 'Sentence pair',
    defaultHeading: 'Change the voice of the following.',
    profiles: ['english'],
    coarseType: 'laq',
    empty: () => ({ pairs: [pairItem()] }),
  },
  {
    id: 'passage-set',
    label: 'Passage',
    defaultHeading: 'Read the paragraph and answer the questions.',
    profiles: ['english', 'urdu'],
    coarseType: 'laq',
    empty: () => ({ passages: [passageItem()], questions: [] }),
  },
  {
    id: 'prompt',
    label: 'Translation',
    defaultHeading: 'Translate the following sentences to English',
    profiles: ['english', 'urdu'],
    coarseType: 'laq',
    empty: () => ({ note: '' }),
  },
  {
    id: 'verse-set',
    label: 'Verse',
    defaultHeading: 'درج ذیل اشعار کی تشریح کیجیے۔',
    profiles: ['urdu'],
    coarseType: 'laq',
    empty: () => ({ heading: '', lines: [''], questions: [questionItem()] }),
  },
])

export function isLanguageProfile(profile) {
  return profile === CATALOG_PROFILE.LANGUAGE || profile === CATALOG_PROFILE.ENGLISH || profile === CATALOG_PROFILE.URDU
}

export function kindsForProfile(profile) {
  return LANGUAGE_STRUCTURES.filter((item) => item.profiles.includes(profile) ||
    (profile === 'language' && ['choice-set', 'letters-applications', 'passage-set'].includes(item.id)))
}

export function languageKindGroups(profile) {
  const kinds = kindsForProfile(profile)
  return [
    { id: 'options', label: 'Options', kinds: kinds.filter((item) => item.editor === 'choice') },
    { id: 'lines', label: 'Written', kinds: kinds.filter((item) => item.editor === 'line') },
    { id: 'other', label: 'Other', kinds: kinds.filter((item) => item.editor !== 'choice' && item.editor !== 'line') },
  ].filter((group) => group.kinds.length > 0)
}

export function findStructure(kind) {
  return LANGUAGE_STRUCTURES.find((item) => item.id === kind) || null
}

export function structureLabel(kind) {
  return findStructure(kind)?.label || 'Question'
}

const URDU_HEADING_DEFAULTS = Object.freeze({
  'choice-set': 'درست جواب کا انتخاب کریں۔',
  'passage-set': 'درج ذیل عبارت پڑھ کر سوالات کے جواب دیں۔',
  'word-list': 'درج ذیل الفاظ کے معانی لکھیں۔',
  'fill-blanks': 'خالی جگہ پُر کریں۔',
  prompt: 'درج ذیل عنوان پر تحریر لکھیں۔',
})

const SUPERSEDED_HEADINGS = Object.freeze({
  prompt: Object.freeze(['Write on the following topic.']),
})

export function headingForKind(kind, savedMap, profile) {
  const saved = savedMap?.[kind]
  const trimmed = typeof saved === 'string' ? saved.trim() : ''
  const superseded = SUPERSEDED_HEADINGS[kind]
  if (trimmed && !(superseded && superseded.includes(trimmed))) return trimmed
  if (profile === CATALOG_PROFILE.URDU && URDU_HEADING_DEFAULTS[kind]) return URDU_HEADING_DEFAULTS[kind]
  return findStructure(kind)?.defaultHeading || ''
}

export function isChoiceBodyKind(kind) {
  return findStructure(kind)?.editor === 'choice'
}

export function isLineBodyKind(kind) {
  return findStructure(kind)?.editor === 'line'
}

export function coarseTypeForKind(kind) {
  return findStructure(kind)?.coarseType || 'laq'
}

export function isObjectiveLanguageKind(kind) {
  const coarse = coarseTypeForKind(kind)
  return coarse === 'mcq'
}

/** @param {unknown} examType @param {unknown} kind */
export function isLanguageKindAllowedForExam(examType, kind) {
  const normalized = `${examType || ''}`.trim().toLowerCase()
  const objective = normalized !== 'subjective'
  if (objective) return isObjectiveLanguageKind(kind)
  return !isObjectiveLanguageKind(kind)
}

export function languageKindsForExam(profile, examType) {
  return kindsForProfile(profile).filter((kind) => isLanguageKindAllowedForExam(examType, kind))
}

export function defaultMarksForLanguageBlock(kind, bodyJson) {
  const count = countExamItems(kind, parseBody(bodyJson))
  return Math.min(Math.max(count, 1), 100)
}

export function resolveLanguageBlockMarks(kind, bodyJson, storedMarks, preserveStoredMarks = false) {
  const fromItems = defaultMarksForLanguageBlock(kind, bodyJson)
  const stored = Number(storedMarks)
  if (isChoiceBodyKind(kind) || kind === 'spelling-table') return fromItems
  if (preserveStoredMarks && Number.isFinite(stored) && stored > 0) return Math.min(stored, 100)
  if (['essay', 'story', 'writing-alternatives', 'custom-prompt',
    'translation-paragraph', 'translation-sentences', 'voice-change', 'direct-indirect', 'word-pairs'].includes(kind)
    && Number.isFinite(stored) && stored > 0) return Math.min(stored, 100)
  if (fromItems > 1) return fromItems
  if (Number.isFinite(stored) && stored > 0) return Math.min(stored, 100)
  return fromItems
}

function countChoiceItems(body) {
  const items = Array.isArray(body?.items) ? body.items : []
  return items.filter((item) => `${item?.text ?? ''}`.trim().length > 0).length
}

function countLines(body) {
  const lines = Array.isArray(body?.lines) ? body.lines : []
  return lines.filter((line) => `${line ?? ''}`.trim().length > 0).length
}

export function countExamItems(kind, body) {
  if (isChoiceBodyKind(kind)) return countChoiceItems(body)
  if (kind === 'writing-alternatives') return 1
  if (isLineBodyKind(kind)) return countLines(body)
  const value = body || {}
  const list = (name) => (Array.isArray(value[name]) ? value[name] : [])
  const filled = (text) => `${text ?? ''}`.trim().length > 0
  switch (kind) {
    case 'spelling-table':
      return list('rows').filter((row) => (row?.options || []).some((option) => filled(option))).length
    case 'word-list':
      return list('words').filter((word) => filled(word)).length
    case 'fill-blanks':
      return list('sentences').filter((sentence) => filled(sentence)).length
    case 'classify-line':
      return list('lines').filter((line) => filled(line?.text)).length
    case 'word-pairs':
    case 'sentence-pair':
      return list('pairs').filter((pair) => filled(pair?.left) || filled(pair?.right)).length
    case 'passage-set':
      return Math.max(
        list('passages').filter((passage) => filled(passage?.text)).length,
        list('questions').filter((question) => filled(question?.text)).length,
        1,
      )
    case 'verse-set':
      return Math.max(
        list('lines').filter((line) => filled(line)).length,
        list('questions').filter((question) => filled(question?.text)).length,
        1,
      )
    case 'prompt':
      return 1
    default:
      return 1
  }
}

export function emptyBody(kind) {
  const structure = findStructure(kind)
  return structure ? structure.empty() : {}
}

export function parseBody(bodyJson) {
  if (!bodyJson) return null
  if (typeof bodyJson === 'object') return bodyJson
  try {
    const parsed = JSON.parse(bodyJson)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** Student-facing text only, for document exports. Never enumerates answer/metadata fields. */
export function languageBodyPrintLines(kind, body) {
  const value = body || {}
  const nonempty = (rows) => (rows || []).filter((row) => `${row ?? ''}`.trim())
  if (isChoiceBodyKind(kind)) {
    return (value.items || []).filter((item) => `${item.text || ''}`.trim()).flatMap((item, index) => [
      `${index + 1}. ${item.text}`,
      ...nonempty(item.options).map((option, optionIndex) => `${String.fromCharCode(97 + optionIndex)}) ${option}`),
    ])
  }
  if (kind === 'writing-alternatives') {
    return nonempty(value.lines).flatMap((line, index) => index ? ['OR', line] : [line])
  }
  if (isLineBodyKind(kind)) return nonempty(value.lines).map((line, index) => `${index + 1}. ${line}`)
  if (kind === 'word-pairs') return (value.pairs || []).map((pair, index) => `${index + 1}. ${pair.left} / ${pair.right}`)
  if (kind === 'passage-set') {
    return [
      ...(value.passages || []).flatMap((passage) => nonempty([passage.label, passage.text])),
      ...(value.questions || []).filter((question) => `${question.text || ''}`.trim()).map((question, index) => `${index + 1}. ${question.text}`),
    ]
  }
  return nonempty([value.note])
}

function filled(value) {
  return `${value || ''}`.trim().length > 0
}

export function summarizeBody(kind, body) {
  if (isChoiceBodyKind(kind)) {
    const count = Array.isArray(body?.items) ? body.items.length : 0
    return `${count} choices`
  }
  if (isLineBodyKind(kind)) {
    const count = Array.isArray(body?.lines) ? body.lines.length : 0
    return `${count} lines`
  }
  const value = body || {}
  const count = (list) => (Array.isArray(list) ? list.length : 0)
  switch (kind) {
    case 'spelling-table':
      return `${count(value.rows)} rows`
    case 'word-list':
      return `${count(value.words)} words`
    case 'fill-blanks':
      return `${count(value.sentences)} sentences`
    case 'classify-line':
      return `${count(value.lines)} lines`
    case 'word-pairs':
    case 'sentence-pair':
      return `${count(value.pairs)} pairs`
    case 'passage-set':
      return `${count(value.passages)} passages · ${count(value.questions)} questions`
    case 'verse-set':
      return `${count(value.lines)} lines · ${count(value.questions)} questions`
    case 'prompt':
      return 'Translation'
    default:
      return ''
  }
}

function validateChoiceBody(body) {
  const items = Array.isArray(body?.items) ? body.items : []
  return items.some(
    (item) => filled(item?.text) && (item?.options || []).filter((option) => filled(option)).length >= 2,
  )
    ? ''
    : 'Add at least one choice with two options.'
}

export function validateLanguageBody(kind, body) {
  if (isChoiceBodyKind(kind)) return validateChoiceBody(body)
  if (isLineBodyKind(kind)) {
    const lines = Array.isArray(body?.lines) ? body.lines : []
    return lines.some((line) => filled(line)) ? '' : 'Add at least one line.'
  }
  const value = body || {}
  const list = (name) => (Array.isArray(value[name]) ? value[name] : [])
  switch (kind) {
    case 'spelling-table':
      return list('rows').some((row) => (row?.options || []).filter((option) => filled(option)).length === 4)
        ? ''
        : 'Each spelling row needs four spellings.'
    case 'word-list':
      return list('words').some((word) => filled(word)) ? '' : 'Add at least one word.'
    case 'fill-blanks':
      return list('sentences').some((sentence) => filled(sentence)) ? '' : 'Add at least one sentence.'
    case 'classify-line':
      return list('lines').some((line) => filled(line?.text)) ? '' : 'Add at least one line.'
    case 'word-pairs':
    case 'sentence-pair':
      return list('pairs').some((pair) => filled(pair?.left) && filled(pair?.right))
        ? ''
        : 'Add at least one pair of sentences.'
    case 'passage-set':
      return list('passages').some((passage) => filled(passage?.text)) ||
        list('questions').some((question) => filled(question?.text))
        ? ''
        : 'Add a passage or a question.'
    case 'verse-set':
      return list('lines').some((line) => filled(line)) || list('questions').some((question) => filled(question?.text))
        ? ''
        : 'Add a verse line or a question.'
    case 'translation-paragraph':
    case 'custom-prompt':
      return filled(value.note) ? '' : 'Enter the question content.'
    case 'prompt':
      return ''
    default:
      return 'Choose a question shape.'
  }
}

export function applyTextKey(value, keyValue) {
  const current = `${value || ''}`
  return keyValue === 'backspace' ? current.slice(0, -1) : `${current}${keyValue}`
}

export function applyBodyKey(body, path, keyValue) {
  const next = structuredClone(body || {})
  const parts = `${path || ''}`.split('.').filter(Boolean)
  if (!parts.length) return next
  let cursor = next
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index]
    const asIndex = Number(part)
    if (Array.isArray(cursor) && Number.isInteger(asIndex)) cursor = cursor[asIndex]
    else cursor = cursor?.[part]
    if (cursor == null) return next
  }
  const last = parts[parts.length - 1]
  const lastIndex = Number(last)
  if (Array.isArray(cursor) && Number.isInteger(lastIndex)) {
    cursor[lastIndex] = applyTextKey(cursor[lastIndex], keyValue)
  } else if (cursor && typeof cursor === 'object') {
    cursor[last] = applyTextKey(cursor[last], keyValue)
  }
  return next
}

export function setBodyValue(body, path, value) {
  const next = structuredClone(body || {})
  const parts = `${path || ''}`.split('.').filter(Boolean)
  if (!parts.length) return next
  let cursor = next
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index]
    const asIndex = Number(part)
    if (Array.isArray(cursor) && Number.isInteger(asIndex)) cursor = cursor[asIndex]
    else cursor = cursor?.[part]
    if (cursor == null) return next
  }
  const last = parts[parts.length - 1]
  const lastIndex = Number(last)
  if (Array.isArray(cursor) && Number.isInteger(lastIndex)) cursor[lastIndex] = value
  else if (cursor && typeof cursor === 'object') cursor[last] = value
  return next
}

function templateFor(arrayName, kind) {
  if (arrayName === 'items') return choiceItem()
  if (arrayName === 'rows') return spellingRow()
  if (arrayName === 'lines' && kind === 'classify-line') return lineItem()
  if (arrayName === 'lines') return ''
  if (arrayName === 'pairs') return pairItem()
  if (arrayName === 'passages') return passageItem()
  if (arrayName === 'questions') return questionItem()
  return ''
}

export function pushBodyItem(body, arrayName, kind) {
  const next = structuredClone(body || {})
  const list = Array.isArray(next[arrayName]) ? next[arrayName] : []
  next[arrayName] = [...list, templateFor(arrayName, kind)]
  return next
}

export function removeBodyItem(body, arrayName, index) {
  const next = structuredClone(body || {})
  const list = Array.isArray(next[arrayName]) ? next[arrayName] : []
  next[arrayName] = list.filter((_, itemIndex) => itemIndex !== index)
  return next
}
