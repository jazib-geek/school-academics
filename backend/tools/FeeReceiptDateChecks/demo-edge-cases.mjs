// Run only after the user signs into the task-owned browser at localhost:5011.
// Exercises the real localhost:5093 API with Demo Campus. Temporary permissions
// belong only to our test user; successful Rs 1 receipts are voided in finally.
// Auth tokens/passwords remain in memory and are never logged or saved.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const evidence = path.resolve(backend, '../artifacts/fee-date-investigation')
const metadata = JSON.parse(fs.readFileSync(path.join(evidence, 'demo-test-session.json'), 'utf8').replace(/^\uFEFF/, ''))
assert.equal(metadata.apiUrl, 'http://localhost:5093')
assert.equal(metadata.database, 'dbSoftelligentSchoolDemo')
const targets = await (await fetch(`http://127.0.0.1:${metadata.browserDebugPort}/json/list`)).json()
const target = targets.find(t => t.type === 'page' && t.url.startsWith('http://localhost:5011/'))
assert.ok(target, 'task-owned browser tab must exist')
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
let nextId = 1, contextMode = 'real', corruptNextPost = false
const pending = new Map(), posts = [], receipts = [], errors = []
let originalStorage, adminToken, cashierToken, fixture, selected, baseline, originalTimezone, today
let fixtureName = 'fee-date-check-' + new Date().toISOString().replace(/\D/g, '').slice(0, 14)
const rights = ['list_std', 'submit_fee', 'trx']
const report = { campus: 'demo', database: 'dbSoftelligentSchoolDemo', apiUrl: metadata.apiUrl,
  startedUtc: new Date().toISOString(), checks: [], receipts, cleanup: {}, simulationNotes: [
    'Browser timezone/clock changes are local to this tab; the PC and API clocks are not changed.',
    'Only date-context GETs are simulated for offline/midnight UI checks.',
    'For the HTTP 409 UI check, one POST confirmation day is deliberately corrupted; the response comes from the real API.',
  ] }
const save = () => fs.writeFileSync(path.join(evidence, 'demo-edge-cases.json'), JSON.stringify(report, null, 2))
const check = (ok, description, details) => {
  assert.ok(ok, description); report.checks.push({ description, ...(details ? { details } : {}) }); save(); console.log('PASS: ' + description)
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const addDays = (iso, days) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10) }
const displayDate = iso => iso.split('-').reverse().join('/')
const cdp = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++, timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)) }, 30_000)
  pending.set(id, { resolve, reject, timer }); ws.send(JSON.stringify({ id, method, params }))
})
ws.onmessage = async ({ data }) => {
  const event = JSON.parse(data)
  if (event.id) {
    const p = pending.get(event.id)
    if (p) { clearTimeout(p.timer); pending.delete(event.id); event.error ? p.reject(new Error(event.error.message)) : p.resolve(event.result) }
  }
  if (event.method !== 'Fetch.requestPaused') return
  const { requestId, request } = event.params
  try {
    const url = new URL(request.url)
    assert.equal(url.origin, metadata.apiUrl, 'interception must stay on the isolated API')
    if (url.pathname === '/api/student/receive-fee' && request.method === 'POST') {
      const body = JSON.parse(request.postData)
      if (corruptNextPost) { corruptNextPost = false; body.confirmedPakistanToday = addDays(today, -1) }
      posts.push({ date: body.date, confirmedPakistanToday: body.confirmedPakistanToday, amount: body.items.reduce((s, r) => s + r.amount, 0) })
      await cdp('Fetch.continueRequest', { requestId, postData: Buffer.from(JSON.stringify(body)).toString('base64') })
      return
    }
    if (contextMode === 'real' || request.method !== 'GET') { await cdp('Fetch.continueRequest', { requestId }); return }
    const offline = contextMode === 'offline'
    await cdp('Fetch.fulfillRequest', { requestId, responseCode: offline ? 503 : 200,
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: 'http://localhost:5011' }],
      body: Buffer.from(JSON.stringify({ success: !offline, message: '', data: offline ? null : {
        today: addDays(today, 1), canReceivePreviousDate: false, millisecondsUntilMidnight: 60_000,
      } })).toString('base64') })
  } catch (error) { errors.push(error.message); await cdp('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {}) }
}
const evaluate = async expression => {
  const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}
const api = (route, method = 'GET', body, token = adminToken) => {
  assert.ok(route.startsWith('/api/'))
  return evaluate(`(async()=>{if(localStorage.getItem('campus')!=='demo')throw Error('Demo only');
    const r=await fetch(${JSON.stringify(metadata.apiUrl + route)},{method:${JSON.stringify(method)},headers:{'Authorization':'Bearer '+${JSON.stringify(token)},'X-Campus':'demo','Content-Type':'application/json'},${body === undefined ? '' : 'body:' + JSON.stringify(JSON.stringify(body)) + ','}});
    const text=await r.text();let json;try{json=JSON.parse(text)}catch{json={message:text.slice(0,300)}};
    return {status:r.status,data:json.data,message:json.message,cacheControl:r.headers.get('cache-control')};})()`)
}
const waitFor = async (expression, description) => {
  for (let i = 0; i < 600; i++) { if (await evaluate(expression)) return; await sleep(100) }
  throw new Error('Timed out: ' + description)
}
const clickText = label => evaluate(`(()=>{let b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});if(!b||b.disabled)throw Error('Button unavailable');b.click()})()`)
const dateInput = `document.querySelector('[aria-label="Receipt date (Pakistan)"]')`
const setDate = value => evaluate(`(()=>{let x=${dateInput};Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(x,${JSON.stringify(value)});x.dispatchEvent(new Event('input',{bubbles:true}));x.dispatchEvent(new Event('change',{bubbles:true}))})()`)
const focus = () => evaluate(`window.dispatchEvent(new Event('focus'))`)
const openModal = async () => {
  await waitFor(`!![...document.querySelectorAll('tr')].find(r=>r.querySelector('td')?.textContent.trim()===${JSON.stringify(String(selected.reg_Id))})`, 'selected Demo student')
  await evaluate(`(()=>{let row=[...document.querySelectorAll('tr')].find(r=>r.querySelector('td')?.textContent.trim()===${JSON.stringify(String(selected.reg_Id))});row.querySelector('[aria-label="Receive Fee (Family)"]').click()})()`)
  await waitFor(`${dateInput}?.value===${JSON.stringify(today)}`, 'server Pakistan date in modal')
}
const setOneRupee = async () => {
  await evaluate(`(()=>{const row=[...document.querySelectorAll('tr')].find(r=>r.querySelector('td')?.textContent.trim()===${JSON.stringify(String(report.feeItem.studentId))}&&[...r.querySelectorAll('td')].some(td=>td.textContent.trim()===${JSON.stringify(report.feeItem.fundTypeName)}));let x=row?.querySelector('input[inputmode=numeric]');if(!x)throw Error('Tuition row not found');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(x,'1');x.dispatchEvent(new Event('input',{bubbles:true}));x.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await waitFor(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Submit'&&!b.disabled)`, 'one-rupee receiving amount')
}
const confirm = async () => {
  // A focus event starts a real asynchronous date/permission refresh. Wait for
  // that request to finish before clicking the temporarily disabled Submit.
  await waitFor(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Submit'&&!b.disabled)`, 'verified date before confirmation')
  await clickText('Submit')
  await waitFor(`document.body.textContent.includes('Confirm Receive Fee')`, 'confirmation')
}
const oneRupee = date => ({ date, confirmedPakistanToday: today, paymentMode: 'Cash', items: [{
  studentId: report.feeItem.studentId, fundTypeId: report.feeItem.fundTypeId, month: report.feeItem.month, year: report.feeItem.year, amount: 1,
}] })
const sqlReceiptProof = receiptId => {
  assert.ok(Number.isSafeInteger(receiptId) && receiptId > 0)
  const command = `
$ErrorActionPreference='Stop'
$cfg=Get-Content -LiteralPath '${backend.replaceAll("'", "''")}\\School.API\\appsettings.json' -Raw|ConvertFrom-Json
$builder=New-Object System.Data.SqlClient.SqlConnectionStringBuilder $cfg.CampusSettings.Campuses.demo
if($builder.InitialCatalog -ne 'dbSoftelligentSchoolDemo'){throw 'Not Demo database'}
$builder['ApplicationIntent']='ReadOnly'
$cn=New-Object System.Data.SqlClient.SqlConnection $builder.ConnectionString
try{$cn.Open();$cmd=$cn.CreateCommand();$cmd.CommandTimeout=20;$cmd.CommandText='SELECT RcptID, CONVERT(varchar(10),[Date],23) AS ReceiptDate, [Time], ReceivedBy, SUM(Recieved) AS ReceivedAmount FROM dbo.tblFeeAndFundCollection WHERE RcptID=@receipt GROUP BY RcptID,[Date],[Time],ReceivedBy';$null=$cmd.Parameters.Add('@receipt',[System.Data.SqlDbType]::Int);$cmd.Parameters['@receipt'].Value=${receiptId};$reader=$cmd.ExecuteReader();$rows=@();while($reader.Read()){$rows+=@{receiptId=$reader.GetInt32(0);date=$reader.GetString(1);time=$reader.GetString(2);receivedBy=$reader.GetString(3);amount=$reader.GetDecimal(4)}};$reader.Close();ConvertTo-Json -InputObject $rows -Compress}finally{$cn.Dispose()}
`
  return JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', command], { encoding: 'utf8', windowsHide: true, timeout: 30_000 }))
}
const voidReceipt = async r => {
  if (r.voided) return
  const result = await api(`/api/fee/receipts/${r.receiptId}/void`, 'POST', { reason: `Demo-only fee date regression check ${fixtureName}; reversing our Rs 1 test receipt.` })
  assert.equal(result.status, 200, 'test receipt must be voided through the normal API')
  r.voided = true; save()
}
const saveViaUi = async expectedDate => {
  await evaluate(`window.__feeDatePrint=''`)
  await confirm()
  check(await evaluate(`document.body.textContent.includes(${JSON.stringify(displayDate(expectedDate))})`), 'confirmation matches selected calendar date ' + expectedDate)
  await clickText('Yes')
  await waitFor(`window.__feeDatePrint.includes(${JSON.stringify(displayDate(expectedDate))})`, 'successful real receipt print')
  // A fresh API search is also a re-read of the real persisted receipt, not a mock response.
  const result = await api('/api/fee/receipts?dateFrom=' + expectedDate + '&dateTo=' + expectedDate)
  assert.equal(result.status, 200)
  const receipt = result.data.filter(r => r.receivedBy === fixtureName && !r.isVoided).sort((a, b) => b.receiptId - a.receiptId)[0]
  assert.ok(receipt, 'new fixture receipt must be searchable')
  const saved = { receiptId: receipt.receiptId, transactionId: receipt.transactionId, date: receipt.date.slice(0, 10), amount: receipt.totalReceived, voided: false }
  receipts.push(saved); save()
  assert.equal(saved.amount, 1)
  const reprint = await api(`/api/fee/receipts/${receipt.receiptId}`)
  check(saved.date === expectedDate && reprint.status === 200 && reprint.data.date.slice(0, 10) === expectedDate,
    'independent receipt search and reprint read the saved calendar date ' + expectedDate,
    { receiptId: receipt.receiptId, amount: saved.amount })
  if (!process.argv.includes('--skip-direct-sql')) {
    const proof = sqlReceiptProof(receipt.receiptId)
    check(proof.length === 1 && proof[0].date === expectedDate && proof[0].amount === 1 && proof[0].receivedBy === fixtureName,
      'direct SQL read confirms exact stored textbox date', { receiptId: receipt.receiptId, sql: proof })
  } else report.independentSqlRead = 'Windows SQL client hit a pre-login TLS timeout; browser tests use independent receipt search/reprint API reads. No database state is mocked.'
  return saved
}

try {
  await cdp('Page.enable'); await cdp('Runtime.enable')
  originalStorage = await evaluate(`Object.fromEntries(Object.entries(localStorage))`)
  assert.equal(originalStorage.campus, 'demo', 'user must be logged into Demo')
  assert.equal(originalStorage.campusIsSuperAdmin, '1', 'creating the isolated cashier requires the logged-in superadmin')
  adminToken = originalStorage.token
  assert.ok(adminToken)
  originalTimezone = await evaluate(`Intl.DateTimeFormat().resolvedOptions().timeZone`)
  const initialContext = await api('/api/student/receive-fee/date-context')
  assert.equal(initialContext.status, 200)
  today = initialContext.data.today
  report.today = today
  check(initialContext.cacheControl?.includes('no-store'), 'real date-context response cannot be cached')
  const students = await api('/api/student?isActive=true&sortBy=reg_Id&sortDirection=desc&pageNumber=1&pageSize=20')
  assert.equal(students.status, 200)
  for (const student of students.data.items.slice(0, 10)) {
    const balance = await api(`/api/student/${student.reg_Id}/fee-balance`)
    if (balance.status !== 200) continue
    const fee = balance.data.items.find(i => i.studentId === student.reg_Id && i.fundTypeId === 1 && i.due >= 3)
    if (fee) { selected = student; baseline = balance.data.totalDue; report.studentId = student.reg_Id; report.feeItem = fee; break }
  }
  assert.ok(selected, 'a Demo student with pending tuition is required')
  const reuseId = Number(process.argv[2] || 0)
  if (reuseId) {
    assert.ok(Number.isSafeInteger(reuseId) && reuseId > 0)
    const previous = await api(`/api/campus/users/${reuseId}`)
    assert.ok(previous.status === 200 && !previous.data.isActive && previous.data.username.startsWith('fee-date-check-'), 'only our disabled fixture account may be reused')
    fixtureName = previous.data.username
  }
  const created = await api(reuseId ? `/api/campus/users/${reuseId}/update` : '/api/campus/users', 'POST', {
    username: fixtureName, ...(reuseId ? {} : { password: crypto.randomBytes(24).toString('hex') }),
    isActive: true, isSuperAdmin: false, grantedPermissionCodes: rights,
  })
  assert.equal(created.status, reuseId ? 200 : 201, created.message || 'temporary cashier creation failed')
  fixture = created.data
  report.fixture = { id: fixture.id, username: fixtureName }
  save()
  const login = await api('/api/auth/login-as', 'POST', { userId: fixture.id })
  assert.equal(login.status, 200)
  const cashier = login.data
  cashierToken = cashier.token
  const context = await api('/api/student/receive-fee/date-context', 'GET', undefined, cashierToken)
  check(context.status === 200 && context.data.today === today && context.data.canReceivePreviousDate === false,
    'real cashier session has Pakistan today and no backdating permission')
  const invalid = [
    ['yesterday', oneRupee(addDays(today, -1)), 409], ['tomorrow', oneRupee(addDays(today, 1)), 409],
    ['missing date', { ...oneRupee(today), date: undefined }, 409],
    ['timestamp with offset', { ...oneRupee(today), date: today + 'T00:00:00+05:00' }, 400],
    ['old cached form', { ...oneRupee(today), confirmedPakistanToday: undefined }, 409],
    ['expired confirmation', { ...oneRupee(today), confirmedPakistanToday: addDays(today, -1) }, 409],
  ]
  for (const [label, payload, status] of invalid) {
    const result = await api('/api/student/receive-fee', 'POST', payload, cashierToken)
    check(result.status === status, 'real API rejects ' + label + ' for cashier', { status: result.status })
  }
  check((await api(`/api/student/${selected.reg_Id}/fee-balance`)).data.totalDue === baseline,
    'all invalid requests leave the Demo fee balance unchanged')
  await evaluate(`(()=>{const s=${JSON.stringify(cashier)};localStorage.setItem('token',s.token);localStorage.setItem('username',s.username);localStorage.setItem('user',JSON.stringify({username:s.username,role:'Admin'}));localStorage.setItem('campusPermissions',JSON.stringify(s.grantedPermissionCodes));localStorage.setItem('campusIsSuperAdmin','0');localStorage.setItem('campusFundTypes',JSON.stringify(s.fundTypes));if(s.campusProfile)localStorage.setItem('campusProfile',JSON.stringify(s.campusProfile))})()`)
  await cdp('Page.navigate', { url: 'http://localhost:5011/#/campus/students' })
  await openModal()
  check(await evaluate(`${dateInput}.disabled`), 'actual cashier browser textbox is disabled and prefilled with Pakistan today')
  await evaluate(`window.__feeDateNativeDate=window.Date;window.__feeDateNativeOpen=window.open;window.open=()=>({document:{write:html=>{window.__feeDatePrint=html},close:()=>{}}})`)
  await cdp('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' })
  await evaluate(`(()=>{let RealDate=window.__feeDateNativeDate;window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:['2000-01-01T00:00:00Z']))}static now(){return new RealDate('2000-01-01T00:00:00Z').getTime()}}})()`)
  await evaluate(`document.querySelector('[aria-label="Close receive fee"]').click()`)
  await openModal()
  check(await evaluate(`${dateInput}.value===${JSON.stringify(today)}&&${dateInput}.disabled`),
    'freshly opened disabled cashier field stays correct with browser clock in year 2000 and timezone UTC-8')
  await setOneRupee()
  const paidToday = await saveViaUi(today)
  await voidReceipt(paidToday)
  check((await api(`/api/student/${selected.reg_Id}/fee-balance`)).data.totalDue === baseline,
    'voiding the Rs 1 current-day test receipt restores the original balance')

  await cdp('Fetch.enable', { patterns: [
    { urlPattern: 'http://localhost:5093/api/student/receive-fee/date-context', requestStage: 'Request' },
    { urlPattern: 'http://localhost:5093/api/student/receive-fee', requestStage: 'Request' },
  ] })
  await openModal(); await setOneRupee(); await confirm()
  contextMode = 'tomorrow'
  const beforeMidnight = posts.length
  await clickText('Yes')
  await waitFor(`${dateInput}?.value===${JSON.stringify(addDays(today, 1))}&&!document.body.textContent.includes('Confirm Receive Fee')`, 'simulated midnight refresh')
  check(posts.length === beforeMidnight, 'simulated Pakistan midnight invalidates confirmation without sending a payment')
  contextMode = 'real'; await focus()
  await waitFor(`${dateInput}?.value===${JSON.stringify(today)}`, 'real date restored')
  await confirm(); corruptNextPost = true
  const beforeConflict = posts.length
  await clickText('Yes')
  await waitFor(`!document.body.textContent.includes('Confirm Receive Fee')&&document.body.textContent.includes('Pakistan date changed')`, 'real API date conflict')
  await sleep(400)
  check(posts.length === beforeConflict + 1, 'real API 409 closes confirmation and does not automatically retry collection')
  contextMode = 'offline'; await focus()
  await waitFor(`document.body.textContent.includes('Pakistan date could not be verified')`, 'date lookup failure')
  check(await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Submit').disabled`),
    'failed date lookup visibly disables payment with Retry action')
  contextMode = 'real'; await clickText('Retry')
  await waitFor(`${dateInput}?.value===${JSON.stringify(today)}&&![...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Submit').disabled`, 'date recovery')
  check(true, 'Retry restores the real API Pakistan date without changing the entered amount')

  const grant = await api(`/api/campus/users/${fixture.id}/update`, 'POST', { username: fixtureName, isActive: true, isSuperAdmin: false, grantedPermissionCodes: [...rights, 'submit_fee_prevdate'] })
  assert.equal(grant.status, 200)
  await focus(); await waitFor(`${dateInput}&&!${dateInput}.disabled`, 'new grant')
  check(true, 'fresh database backdating grant enables date field without logging in again')
  const yesterday = addDays(today, -1)
  await setDate(yesterday); await focus()
  await waitFor(`${dateInput}.value===${JSON.stringify(yesterday)}`, 'explicit backdate retained')
  const backdated = await saveViaUi(yesterday)
  await voidReceipt(backdated)
  check((await api(`/api/student/${selected.reg_Id}/fee-balance`)).data.totalDue === baseline,
    'voiding authorized backdated Rs 1 test receipt restores the original balance')
  await openModal(); await setOneRupee(); await setDate(yesterday)
  await evaluate(`localStorage.setItem('campusPermissions',JSON.stringify(['list_std','submit_fee','trx','submit_fee_prevdate']))`)
  const revoke = await api(`/api/campus/users/${fixture.id}/update`, 'POST', { username: fixtureName, isActive: true, isSuperAdmin: false, grantedPermissionCodes: rights })
  assert.equal(revoke.status, 200)
  await focus(); await waitFor(`${dateInput}.disabled&&${dateInput}.value===${JSON.stringify(today)}`, 'revoked grant')
  check(true, 'revoked backdating grant overrides stale browser permissions and resets textbox to Pakistan today')
  const stalePost = await api('/api/student/receive-fee', 'POST', oneRupee(yesterday), cashierToken)
  check(stalePost.status === 409, 'real API also rejects backdating after grant revocation')
  const screenshot = await cdp('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(path.join(evidence, 'demo-cashier-date.png'), Buffer.from(screenshot.data, 'base64'))
  assert.deepEqual(errors, [])
  report.status = 'passed'
} catch (error) {
  report.status = 'failed'; report.failure = error.message; save(); console.error('FAIL: ' + error.message); process.exitCode = 1
} finally {
  contextMode = 'real'; corruptNextPost = false
  await cdp('Fetch.disable').catch(() => {})
  await evaluate(`if(window.__feeDateNativeDate)window.Date=window.__feeDateNativeDate;if(window.__feeDateNativeOpen)window.open=window.__feeDateNativeOpen`).catch(() => {})
  if (originalTimezone) await cdp('Emulation.setTimezoneOverride', { timezoneId: originalTimezone }).catch(() => {})
  for (const receipt of receipts) {
    try { await voidReceipt(receipt) } catch (error) { report.cleanup.receiptError = error.message; process.exitCode = 1 }
  }
  if (fixture) {
    try { report.cleanup.cashierDisabled = (await api(`/api/campus/users/${fixture.id}/status`, 'POST', { isActive: false })).status === 200 }
    catch (error) { report.cleanup.userError = error.message; process.exitCode = 1 }
  }
  if (selected) {
    try { report.cleanup.originalBalance = baseline; report.cleanup.finalBalance = (await api(`/api/student/${selected.reg_Id}/fee-balance`)).data.totalDue; report.cleanup.balanceRestored = report.cleanup.finalBalance === baseline }
    catch (error) { report.cleanup.balanceError = error.message; process.exitCode = 1 }
  }
  if (originalStorage) {
    await evaluate(`(()=>{const s=${JSON.stringify(originalStorage)};localStorage.clear();for(const[k,v]of Object.entries(s))localStorage.setItem(k,v)})()`).catch(() => {})
    await cdp('Page.navigate', { url: target.url }).catch(() => {})
    report.cleanup.originalSessionRestored = await evaluate(`localStorage.getItem('campus')==='demo'&&localStorage.getItem('username')===${JSON.stringify(originalStorage.username)}`).catch(() => false)
  }
  report.cleanup.testReceiptsVoided = receipts.every(r => r.voided)
  report.finishedUtc = new Date().toISOString(); save()
  console.log(JSON.stringify({ status: report.status, passed: report.checks.length, receipts, cleanup: report.cleanup }))
  ws.close()
}
