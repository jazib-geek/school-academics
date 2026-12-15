import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import JSZip from 'jszip'
import { kindsForProfile, validateLanguageBody, resolveLanguageBlockMarks } from '../src/pages/Academics/questions/languageQuestionStructures.js'

// Run with Vite on port 5191. Use an installed Playwright via PLAYWRIGHT_MODULE_PATH if needed.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href : 'playwright')
const output = path.resolve('../artifacts/academic-shared-bank')
await fs.mkdir(output, { recursive: true })
const origin = process.env.CATALOG_SMOKE_ORIGIN || 'http://127.0.0.1:5191'
const profiles = kindsForProfile('language')
assert.equal(profiles.length, 13)
assert.ok(!kindsForProfile('english').some((item) => item.id === 'essay'), 'Original English formats stay intact')
assert.equal(validateLanguageBody('voice-change', { lines: ['She wrote a letter.'] }), '')
assert.notEqual(validateLanguageBody('voice-change', { lines: [] }), '')
assert.equal(resolveLanguageBlockMarks('writing-alternatives', JSON.stringify({ lines: ['Letter', 'Story', 'Application'] }), 10), 10)
assert.equal(resolveLanguageBlockMarks('voice-change', JSON.stringify({ lines: ['One', 'Two'] }), 5), 5)

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets'] })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  const failures = []
  page.on('pageerror', (error) => { failures.push(error.message); if (failures.length < 4) console.error('Browser error:', error.message) })

  const questions = []
  const saved = []
  const poolRequests = []
  let paperFixture
  const subjects = [
    { id: 1, subjectName: 'Science', catalogProfile: 'standard' },
    { id: 2, subjectName: 'English B', catalogProfile: 'language', isChapterIndependent: true },
  ]
  await page.addInitScript(() => {
    localStorage.setItem('academicToken', 'fixture-only')
    localStorage.setItem('academicPermissions', JSON.stringify(['view_question_catalog', 'view_exam_maker', 'view_subjects', 'view_classes', 'view_chapters']))
  })
  await page.route('**/api/academics/**', async (route) => {
    const url = new URL(route.request().url())
    let data = []
    if (url.pathname.endsWith('/classes')) data = [{ id: 1, className: 'Nine' }, { id: 2, className: 'Ten' }]
    else if (url.pathname.endsWith('/subjects')) data = subjects
    else if (url.pathname.endsWith('/examtitles')) data = [{ id: 1, title: 'Midterm' }]
    else if (url.pathname.endsWith('/exammaker/papers')) data = paperFixture ? [paperFixture] : []
    else if (url.pathname.endsWith('/exammaker/papers/5')) data = paperFixture
    else if (url.pathname.endsWith('/exammaker/question-pool')) { poolRequests.push(url.toString()); data = questions }
    else if (url.pathname.endsWith('/chapters')) data = [{ id: 10, classId: 1, subjectId: 1, chapterNo: 1, chapterName: 'Existing science chapter' }]
    else if (url.pathname.endsWith('/questioncatalog/upsert')) {
      const payload = route.request().postDataJSON()
      saved.push(payload)
      const item = { ...payload, id: payload.id || questions.length + 1 }
      const index = questions.findIndex((row) => row.id === item.id)
      if (index >= 0) questions[index] = item
      else questions.push(item)
      data = item
    } else if (url.pathname.endsWith('/questioncatalog')) {
      data = url.searchParams.has('chapterId')
        ? [{ id: 90, chapterId: 10, type: 'saq', category: 'text', descriptionText: 'Existing science question', structureKind: 'standard' }]
        : questions
    }
    await route.fulfill({ json: { success: true, data } })
  })
  await page.goto(`${origin}/#/academics/settings/question-catalog`)
  const bank = page.getByLabel('Shared subject bank (no chapter required)')
  await bank.selectOption('2')
  await page.getByRole('button', { name: 'Add Question', exact: true }).click()
  await page.locator('select').filter({ has: page.locator('option[value="essay"]') }).selectOption('essay')
  await page.getByPlaceholder('Question', { exact: true }).fill('My school')
  await page.getByText('Model answer (optional)', { exact: true }).locator('..').locator('textarea').fill('DO NOT PRINT THIS MODEL ANSWER')
  await page.getByRole('button', { name: 'Save Question', exact: true }).click()
  await page.getByRole('cell', { name: 'Essay', exact: true }).waitFor()
  assert.equal(saved[0].chapterId, null)
  assert.equal(saved[0].subjectId, 2)
  assert.deepEqual(saved[0].classIds, [])
  assert.ok(JSON.parse(saved[0].bodyJson).lines.includes('My school'))
  await page.screenshot({ path: path.join(output, 'shared-catalog.png'), fullPage: true })
  // Edit a shared question and assign two classes through the real form.
  await page.getByRole('button', { name: /Edit/ }).first().click()
  const applicability = page.getByText('Class applicability (optional)', { exact: true }).locator('..')
  await applicability.getByRole('combobox').fill('Nine')
  await page.getByRole('option', { name: 'Nine', exact: true }).click()
  await applicability.getByRole('combobox').fill('Ten')
  await page.getByRole('option', { name: 'Ten', exact: true }).click()
  await page.getByRole('button', { name: 'Update Question', exact: true }).click()
  await page.getByRole('cell', { name: 'Nine, Ten', exact: true }).waitFor()
  assert.deepEqual(saved.at(-1).classIds, [1, 2])
  // Existing chapter-based browsing and creation remain available.
  await bank.selectOption('')
  await page.getByRole('button', { name: 'Nine', exact: true }).click()
  await page.getByRole('button', { name: 'Science', exact: true }).click()
  await page.getByRole('button', { name: '1. Existing science chapter', exact: true }).click()
  await page.getByRole('cell', { name: 'Existing science question', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Add Question', exact: true }).click()
  assert.equal(await page.getByText('Class applicability (optional)', { exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()

  // Open a class-bound saved English B paper in the real Exam Maker.
  paperFixture = { id: 5, classId: 1, className: 'Nine', subjectId: 2, subjectName: 'English B',
    paperName: 'Shared writing fixture', examTitleId: 1, examTitle: 'Midterm', examType: 'subjective',
    totalMarks: 10, sections: [], questions: [{ ...questions[0], questionId: questions[0].id, order: 1, marks: 10, section: 'Q1' }] }
  await page.goto(`${origin}/#/academics/settings/exam-maker-compact?paperId=5`)
  await page.getByRole('button', { name: 'Add questions', exact: true }).first().click()
  await page.getByText('Shared subject bank ? available for Nine', { exact: true }).waitFor()
  await page.getByRole('cell', { name: 'Essay', exact: true }).waitFor()
  assert.ok(poolRequests.length > 0)
  assert.ok(poolRequests.every((url) => !new URL(url).searchParams.has('chapterIds')))
  await page.getByRole('button', { name: 'Close catalog', exact: true }).click()
  await page.getByRole('button', { name: 'Print and layout', exact: true }).click()
  await page.getByText('My school', { exact: true }).filter({ visible: true }).first().waitFor()
  assert.equal(await page.getByText('DO NOT PRINT THIS MODEL ANSWER', { exact: true }).count(), 0)
  await page.screenshot({ path: path.join(output, 'exam-maker-shared-paper.png'), fullPage: true })
  // Capture the real exporter Blob without opening an Edge download tab.
  await page.evaluate(() => {
    const createObjectURL = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (blob) => {
      window.exportedDocument = blob.arrayBuffer().then((buffer) => Array.from(new Uint8Array(buffer)))
      return createObjectURL(blob)
    }
    const anchorClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download) anchorClick.call(this)
    }
  })
  await page.getByRole('button', { name: 'Word', exact: true }).last().click()
  const documentPath = path.join(output, 'english-b-sample.docx')
  await fs.writeFile(documentPath, Buffer.from(await page.evaluate(() => window.exportedDocument)))
  const documentZip = await JSZip.loadAsync(await fs.readFile(documentPath))
  const documentXml = await documentZip.file('word/document.xml').async('string')
  assert.ok(documentXml.includes('My school'), 'Word exports the question body')
  assert.ok(!documentXml.includes('DO NOT PRINT THIS MODEL ANSWER'), 'Word excludes model answers')

  // Render the production paper component with sample-book content, using Vite's JSX transform.
  await page.goto(`${origin}/scripts/fixtures/academic-paper.html`)
  await page.getByRole('heading', { name: 'Nine — English B' }).waitFor()
  await page.getByText('Q 5:', { exact: true }).waitFor()
  assert.equal(await page.getByText('OR', { exact: true }).count(), 2)
  assert.equal(await page.getByText('(10)', { exact: true }).count(), 5)
  assert.equal(await page.getByText('DO NOT PRINT THIS MODEL ANSWER', { exact: true }).count(), 0)
  assert.equal(await page.getByText('پاکستان میرا وطن ہے۔', { exact: true }).getAttribute('dir'), 'auto')
  assert.ok((await page.locator('body').innerText()).includes('Accept / Except'))
  await page.screenshot({ path: path.join(output, 'paper-sample.png'), fullPage: true })
  await page.pdf({ path: path.join(output, 'paper-sample.pdf'), format: 'A4', printBackground: true })
  assert.deepEqual(failures, [])
  await fs.writeFile(path.join(output, 'frontend-checks.json'), JSON.stringify({ passed: true,
    checks: ['Shared create without class/chapter', 'Multi-class assignment edit', 'Legacy chapter browsing', 'Class-bound Exam Maker without chapters', 'Word export includes body and excludes answers', 'Paper OR alternatives', 'Model answers excluded', 'Mixed-script source direction', 'Marks retained'], formats: profiles.map((item) => item.id) }, null, 2))
  console.log('PASS: shared catalog create/edit, legacy chapter flow, sample paper rendering and answer exclusion.')
} finally {
  await browser.close()
}
