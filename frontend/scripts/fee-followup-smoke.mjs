import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { groupFeeFollowups, matchesFollowupFilter, pakistanToday } from '../src/pages/Campus/fee/feeFollowupUtils.js'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH ? pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href : 'playwright')
const output = path.resolve('../artifacts/fee-followup')
await fs.mkdir(output, { recursive: true })
const today = pakistanToday()
const prior = { id: 1, familyId: 42, contactDate: '2026-01-01', outcome: 'No answer', notes: 'Please call again', createdByName: 'Staff', createdAtUtc: '2026-01-01T04:00:00', commitmentDate: '2026-01-02' }
const rows = [
  { studentId: 11, familyId: 42, fullName: 'Ali Ahmed', className: 'One - A - ', fatherName: 'Ahmed Khan', fatherMobile: '03001234567', motherPhone: '03007654321', tuitionBalance: 5000, fundsBalance: 500, lastFamilyFollowup: prior },
  { studentId: 12, familyId: 42, fullName: 'Sara Ahmed', className: 'Two - B', fatherName: 'Ahmed Khan', tuitionBalance: 2000, fundsBalance: 0, lastFamilyFollowup: prior },
  { studentId: 13, familyId: null, fullName: 'Independent Student', className: 'Three - A', tuitionBalance: 1000, fundsBalance: 0 },
  { studentId: 14, familyId: null, fullName: 'Cleared Student', className: 'Three - A', tuitionBalance: 0, fundsBalance: 0 },
]
const groups = groupFeeFollowups(rows)
assert.equal(groups.length, 3)
assert.equal(groups[0].balance, 7000)
assert.equal(groupFeeFollowups(rows, 'funds')[0].balance, 500)
assert.equal(groups[0].members.length, 2)
assert.ok(matchesFollowupFilter(groups[0], 'overdue', today))
assert.ok(matchesFollowupFilter(groups[1], 'never', today))
assert.ok(!matchesFollowupFilter(groups[1], 'due', today))
const future = { ...groups[1], lastFamilyFollowup: { commitmentDate: '2099-01-01' } }
assert.ok(matchesFollowupFilter(future, 'upcoming', today))

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets'] })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  const errors = []
  const saved = []
  const listRequests = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    localStorage.setItem('token', 'fixture-only')
    localStorage.setItem('username', 'Fee followup tester')
    localStorage.setItem('campus', 'local')
    if (localStorage.getItem('campusPermissions') == null) localStorage.setItem('campusPermissions', JSON.stringify(['manage_fee_followup']))
  })
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    let data = []
    if (url.pathname === '/api/fee-followup' && route.request().method() === 'GET') {
      listRequests.push(Object.fromEntries(url.searchParams))
      data = rows.map((s) => ({ ...s, tuitionBalance: url.searchParams.get('allTime') === 'true' ? s.tuitionBalance * 2 : url.searchParams.get('month') !== String(Number(today.slice(5, 7))) ? s.tuitionBalance / 2 : s.tuitionBalance }))
    }
    else if (url.pathname === '/api/fee-followup/history') data = [prior]
    else if (url.pathname === '/api/fee-followup' && route.request().method() === 'POST') {
      const request = route.request().postDataJSON()
      saved.push(request)
      data = { ...request, id: saved.length + 10, createdByName: 'Tester', createdAtUtc: `${today}T04:00:00`, reminderId: request.commitmentDate ? 99 : null }
    }
    await route.fulfill({ json: { success: true, data } })
  })
  await page.goto(`${process.env.FOLLOWUP_SMOKE_ORIGIN || 'http://127.0.0.1:5193'}/#/campus/fee/followup`)
  await page.getByRole('heading', { name: 'Fee Followup', exact: true }).waitFor()
  await page.getByText('Ali Ahmed', { exact: true }).waitFor()
  assert.equal(listRequests[0].allTime, 'false')
  assert.equal(listRequests[0].month, String(Number(today.slice(5, 7))))
  assert.equal(listRequests[0].year, today.slice(0, 4))
  assert.equal(await page.getByRole('button', { name: 'Tuition fee only', exact: true }).getAttribute('aria-pressed'), 'true')
  const details = page.getByRole('region', { name: 'Selected family outstanding' })
  await details.getByText('Rs 7,000', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('Include cleared / credit families').count(), 0)
  await details.getByText('One - A', { exact: true }).waitFor()
  assert.equal(await details.getByText('One - A -', { exact: true }).count(), 0)
  const followupPanel = await details.getByRole('region', { name: 'Latest family followup' }).locator('..').boundingBox()
  const studentsPanel = await details.getByRole('region', { name: 'Family students' }).boundingBox()
  assert.ok(Math.abs(followupPanel.width - studentsPanel.width) <= 1, 'Followup and students should have equal widths')
  assert.ok(Math.abs(followupPanel.y - studentsPanel.y) <= 1 && studentsPanel.x >= followupPanel.x + followupPanel.width - 1, 'Followup should be left of students')
  assert.equal(await details.getByRole('columnheader', { name: 'Latest student followup' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Student followup / history', exact: true }).count(), 0)
  await details.getByRole('region', { name: 'Latest family followup' }).getByText('No answer', { exact: true }).waitFor()
  const options = await page.getByLabel('Class (keeps siblings together)').locator('option').allTextContents()
  assert.deepEqual(options, ['All classes', 'One - A', 'Two - B', 'Three - A'])
  await page.getByRole('button', { name: 'Select family Independent Student', exact: true }).click()
  await details.getByText('Independent Student', { exact: true }).first().waitFor()
  await details.getByText('No contact yet', { exact: true }).waitFor()
  assert.equal(await details.getByText('Ali Ahmed', { exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Select family Ahmed Khan', exact: true }).click()
  await page.getByLabel('Tuition period', { exact: true }).selectOption('all')
  await details.getByText('Rs 14,000', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Funds', exact: true }).click()
  await details.getByText('Rs 500', { exact: true }).first().waitFor()
  assert.equal(await page.getByLabel('Month', { exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Select family Independent Student', exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Tuition fee only', exact: true }).click()
  await page.getByLabel('Tuition period', { exact: true }).selectOption('month')
  await details.getByText('Rs 7,000', { exact: true }).waitFor()
  const anotherMonth = Number(today.slice(5, 7)) === 1 ? '02' : '01'
  await page.getByLabel('Month', { exact: true }).selectOption(anotherMonth)
  await details.getByText('Rs 3,500', { exact: true }).waitFor()
  await page.getByLabel('Year', { exact: true }).selectOption(String(Number(today.slice(0, 4)) - 1))
  await page.getByRole('button', { name: 'Family followup', exact: true }).waitFor()
  assert.equal(listRequests.at(-1).year, String(Number(today.slice(0, 4)) - 1))
  await page.getByLabel('Year', { exact: true }).selectOption(today.slice(0, 4))
  await page.getByRole('button', { name: 'Family followup', exact: true }).waitFor()
  await page.getByLabel('Month', { exact: true }).selectOption(today.slice(5, 7))
  await details.getByText('Rs 7,000', { exact: true }).waitFor()
  assert.equal(await page.getByText('Cleared Student', { exact: true }).count(), 0)
  await page.getByLabel('Class (keeps siblings together)').selectOption('One - A')
  await page.getByText('Sara Ahmed', { exact: true }).waitFor()
  assert.equal(await page.getByText('Independent Student', { exact: true }).count(), 0)
  await page.getByLabel('Class (keeps siblings together)').selectOption('')
  await page.getByLabel('Followup status').selectOption('overdue')
  await page.getByText('Ali Ahmed', { exact: true }).waitFor()
  assert.equal(await page.getByText('Independent Student', { exact: true }).count(), 0)
  await page.getByLabel('Followup status').selectOption('all')
  await page.getByRole('button', { name: 'Family followup', exact: true }).click()
  let dialog = page.getByRole('dialog')
  await dialog.getByText('Contact history', { exact: true }).waitFor()
  assert.equal(await dialog.getByLabel('Followup for').count(), 0)
  await dialog.getByText('Whole family · 2 students', { exact: true }).waitFor()
  await dialog.getByLabel(/^Outcome/).selectOption('Payment promised')
  await dialog.getByLabel('Followup notes').fill('Agreed to pay the remaining family dues.')
  await dialog.getByLabel('Commitment / next followup date').fill(today)
  await dialog.getByLabel('Promised amount (optional)').fill('7500')
  await page.screenshot({ path: path.join(output, 'family-followup-dialog.png'), fullPage: true })
  await dialog.getByRole('button', { name: 'Save followup', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  assert.equal(saved[0].familyId, 42)
  assert.equal(saved[0].studentId, null)
  assert.equal(saved[0].commitmentDate, today)
  assert.equal(saved[0].committedAmount, 7500)
  await page.getByText('Agreed to pay the remaining family dues.', { exact: true }).waitFor()
  await details.getByRole('region', { name: 'Latest family followup' }).getByText('Payment promised', { exact: true }).waitFor()
  await details.getByText(`Due today: ${new Date(`${today}T12:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} · Rs 7,500`, { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Select family Cleared Student', exact: true }).count(), 0)
  await page.getByLabel('Search', { exact: true }).fill('Independent')
  await page.getByRole('button', { name: 'Followup', exact: true }).click()
  dialog = page.getByRole('dialog')
  assert.equal(await dialog.getByLabel('Followup for').count(), 0)
  await dialog.getByLabel('Followup notes').fill('Contacted parent for this unlinked account.')
  await dialog.getByRole('button', { name: 'Save followup', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  assert.equal(saved[1].studentId, 13)
  assert.equal(saved[1].familyId, null)
  await details.getByRole('region', { name: 'Latest account followup' }).getByText('Contacted parent for this unlinked account.', { exact: true }).waitFor()
  await page.getByLabel('Search', { exact: true }).fill('')
  await page.screenshot({ path: path.join(output, 'desktop.png'), fullPage: true })
  await page.emulateMedia({ media: 'print' })
  const printedHeading = await details.locator('thead th').first().evaluate((node) => {
    const style = getComputedStyle(node)
    const head = getComputedStyle(node.closest('thead'))
    return { color: style.color, fill: style.backgroundColor, image: style.backgroundImage, headImage: head.backgroundImage, border: style.borderTopStyle }
  })
  assert.deepEqual(printedHeading, { color: 'rgb(0, 0, 0)', fill: 'rgb(229, 231, 235)', image: 'none', headImage: 'none', border: 'solid' })
  assert.equal(await page.getByRole('complementary', { name: 'Families', exact: true }).isVisible(), false)
  assert.equal(await page.locator('[data-sonner-toaster]').first().isVisible(), false)
  await page.screenshot({ path: path.join(output, 'print-preview.png'), fullPage: true })
  await page.pdf({ path: path.join(output, 'print-preview.pdf'), format: 'A4', preferCSSPageSize: true, printBackground: true })
  await page.emulateMedia({ media: 'screen' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(400) // Let the shared sidebar's responsive transition finish.
  const mobileList = await page.getByRole('complementary', { name: 'Families', exact: true }).boundingBox()
  const mobileDetails = await details.boundingBox()
  assert.ok(mobileDetails.y >= mobileList.y + mobileList.height, 'Mobile family details should stack below the list')
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Mobile page should not overflow horizontally')
  await page.screenshot({ path: path.join(output, 'mobile.png'), fullPage: true, animations: 'disabled' })
  await page.evaluate(() => localStorage.setItem('campusPermissions', '[]'))
  await page.reload()
  await page.getByRole('heading', { name: 'Access restricted', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Family followup', exact: true }).count(), 0)
  assert.deepEqual(errors, [])
  await fs.writeFile(path.join(output, 'ui-result.json'), JSON.stringify({ passed: true, checks: ['tuition default month/year', 'all-time tuition', 'funds only', 'month/year changes', 'class grade order', 'trailing class separator removed', 'equal followup/student columns', 'split pane family selection', 'grouping', 'class keeps siblings', 'commitment filters', 'family save', 'student controls hidden', 'visible family status and notes', 'no contact status', 'unlinked account save', 'cleared accounts excluded and checkbox removed', 'permission denied', 'desktop and mobile rendering', 'no mobile horizontal overflow', 'print preview'], requests: saved, listRequests }, null, 2))
  console.log('PASS: fee followup browser and grouping/filter checks. Screenshots and results saved in artifacts/fee-followup.')
} catch (error) {
  const page = browser.contexts()[0]?.pages()[0]
  if (page) await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {})
  throw error
} finally { await browser.close() }
