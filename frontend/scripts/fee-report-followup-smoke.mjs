import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href)
const output = path.resolve('../artifacts/fee-followup')
await fs.mkdir(output, { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets'] })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    localStorage.setItem('token', 'fixture-only')
    localStorage.setItem('username', 'Report tester')
    localStorage.setItem('campus', 'local')
    localStorage.setItem('campusPermissions', JSON.stringify(['rpt_fee', 'rpt_fee_due', 'rpt_fee_recv']))
    window.print = () => {}
  })
  const catalog = ['tuition-defaulters', 'overall-receivable-class-wise'].map((id) => ({ id, title: id === 'tuition-defaulters' ? 'Tuition Defaulters' : 'Receivables Class Wise', category: 'risk', parameters: [] }))
  const contacts = ['Student · 15 Dec 2026 · Contacted\nStudent-specific promise\nCommitted: 23 Dec 2026', 'Family · 14 Dec 2026 · Contacted\nFamily payment promise', null]
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    let data = []
    if (url.pathname.endsWith('/smart/catalog')) data = catalog
    if (url.pathname.endsWith('/smart/executive-snapshot')) data = {}
    if (url.pathname.endsWith('/smart/run')) {
      const id = route.request().postDataJSON().reportId
      data = { reportId: id, title: catalog.find((c) => c.id === id).title, totalRecords: 3, totalAmount: 6000, generatedAt: '2026-12-15T12:00:00', groupByKey: 'className',
        columns: [ ['studentId', 'Reg #', 'number'], ['studentName', 'Student', 'text'], ['className', 'Class', 'text'], ['outstandingAmount', 'Outstanding', 'money'], ['feeTime', 'Fee time', 'text'], ['feeFollowup', 'Fee followup', 'text'] ].map(([key, label, format]) => ({ key, label, format })),
        rows: contacts.map((feeFollowup, i) => ({ studentId: i + 1, studentName: 'Student ' + (i + 1), className: 'One - A', outstandingAmount: 2000, feeTime: '25 each month', feeFollowup, actualFee: 2000, tuitionOutstanding: 2000, classWiseTotal: 2000 })) }
    }
    await route.fulfill({ json: { success: true, data } })
  })
  const open = async (id) => {
    await page.goto('http://127.0.0.1:5193/?report-check=' + id + '#/campus/fee/reports?preset=' + id + '&run=1')
    await page.getByRole('switch', { name: 'Show fee followup', exact: true }).waitFor()
  }
  await open('tuition-defaulters')
  const toggle = page.getByRole('switch', { name: 'Show fee followup', exact: true })
  const modal = page.locator('.fee-result-modal')
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  assert.equal(await modal.locator('thead th').filter({ hasText: /^fee followup$/i }).count(), 0)
  await toggle.click()
  await modal.locator('thead th').filter({ hasText: /^fee followup$/i }).waitFor()
  await modal.getByText(/Student-specific promise/).waitFor()
  await modal.getByText(/Family payment promise/).waitFor()
  await page.evaluate(() => {
    URL.createObjectURL = (blob) => { window.__reportCsv = blob; return 'blob:report-test' }
    const originalClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download) originalClick.call(this)
    }
  })
  await modal.getByRole('button', { name: 'CSV', exact: true }).click()
  const csvPath = path.join(output, 'report-followups.csv')
  const csv = await page.evaluate(() => window.__reportCsv.text())
  await fs.writeFile(csvPath, csv)
  assert.ok(csv.includes('Fee followup') && csv.includes('Student-specific promise') && csv.includes('Family payment promise'))
  await page.emulateMedia({ media: 'print' })
  await page.locator('.print-sheet').locator('thead th').filter({ hasText: /^fee followup$/i }).waitFor()
  await page.locator('.print-sheet').getByText(/Student-specific promise/).waitFor()
  await page.emulateMedia({ media: 'screen' })
  await page.screenshot({ path: path.join(output, 'report-followups.png'), fullPage: true })
  await toggle.click()
  assert.equal(await modal.locator('thead th').filter({ hasText: /^fee followup$/i }).count(), 0)
  await toggle.click()
  await modal.getByRole('button', { name: 'Close report', exact: true }).click()
  await page.getByRole('button', { name: 'Generate report', exact: true }).click()
  await toggle.waitFor()
  assert.equal(await toggle.getAttribute('aria-checked'), 'false', 'Each newly generated report defaults to off')
  await open('overall-receivable-class-wise')
  await toggle.click()
  await modal.getByRole('button', { name: 'Print', exact: true }).click()
  await page.waitForTimeout(100)
  await page.emulateMedia({ media: 'print' })
  const print = page.locator('.print-sheet')
  await print.locator('thead th').filter({ hasText: /^fee followup$/i }).waitFor()
  await print.getByText(/Family payment promise/).waitFor()
  const headerCount = await print.locator('thead th').count()
  assert.equal(await print.locator('.class-header-row td').getAttribute('colspan'), String(headerCount))
  await page.emulateMedia({ media: 'screen' })
  await toggle.click()
  await page.emulateMedia({ media: 'print' })
  assert.equal(await print.locator('thead th').filter({ hasText: /^fee followup$/i }).count(), 0)
  assert.deepEqual(errors, [])
  await fs.writeFile(path.join(output, 'report-toggle-result.json'), JSON.stringify({ passed: true, checks: ['default off', 'screen column', 'CSV', 'print', 'reset on generation', 'class-wise print and spans', 'toggle off'] }, null, 2))
  console.log('PASS: fee report followup toggle, default/reset, screen/CSV/print, and class-wise print.')
} catch (error) {
  console.error('Report test failure:', error)
  await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(output, 'report-toggle-failure.png'), fullPage: true }).catch(() => {})
  throw error
} finally { await browser.close() }
