// Actual built React modal in isolated headless Chrome. All API requests are
// intercepted; no production/local database or API application is contacted.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { spawn, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const scratch = path.join(backend, '.codex-build')
const build = path.join(scratch, 'fee-date-frontend')
const evidence = path.resolve(backend, '../artifacts/fee-date-investigation')
const profile = path.join(scratch, `fee-date-browser-${process.pid}`)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
fs.mkdirSync(profile, { recursive: true })
fs.mkdirSync(evidence, { recursive: true })
let today = '2026-12-16', canBackdate = false, offline = false, rejectNextPost = false
const posts = [], failures = [], checks = []
let chrome, socket, cdp
const server = http.createServer((req, res) => {
  const filename = path.resolve(build, '.' + new URL(req.url, 'http://localhost').pathname)
  if (!filename.startsWith(build + path.sep) && filename !== build) { res.writeHead(403).end(); return }
  const target = filename === build || !fs.existsSync(filename) ? path.join(build, 'index.html') : filename
  const ext = path.extname(target)
  res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' })[ext] || 'application/octet-stream')
  fs.createReadStream(target).pipe(res)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`
try {
  chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' })
  const portFile = path.join(profile, 'DevToolsActivePort')
  for (let i = 0; !fs.existsSync(portFile) && i < 100; i++) await sleep(100)
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0]
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  let nextId = 1
  const pending = new Map()
  cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++, timeout = setTimeout(() => { pending.delete(id); reject(new Error('CDP timed out: ' + method)) }, 20_000)
    pending.set(id, { resolve, reject, timeout }); socket.send(JSON.stringify({ id, method, params }))
  })
  socket.onmessage = async ({ data }) => {
    const event = JSON.parse(data)
    if (event.id) {
      const p = pending.get(event.id)
      if (p) { clearTimeout(p.timeout); pending.delete(event.id); event.error ? p.reject(new Error(event.error.message)) : p.resolve(event.result) }
    }
    if (event.method === 'Runtime.exceptionThrown') failures.push(event.params.exceptionDetails.exception?.description || event.params.exceptionDetails.text)
    if (event.method !== 'Fetch.requestPaused') return
    const { requestId, request } = event.params
    try {
      const url = new URL(request.url)
      if (!url.pathname.startsWith('/api/')) {
        if (url.origin === origin) await cdp('Fetch.continueRequest', { requestId })
        else await cdp('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
        return
      }
      let responseCode = 200, result = []
      if (url.pathname === '/api/student') result = { items: [{ reg_Id: 359, fullName: 'Fee date browser fixture', className: 'Six Blue', familyID: 214, isActive: true }], totalCount: 1, totalPages: 1, pageNumber: 1, pageSize: 20 }
      if (url.pathname.endsWith('/fee-balance')) result = { familyCode: 214, totalGenerated: 10000, totalReceived: 0, totalDue: 10000, items: [{ studentId: 359, studentName: 'Fee date browser fixture', className: 'Six Blue', fundTypeId: 1, fundTypeName: 'Tuition Fee', month: 12, year: 2026, generated: 10000, received: 0, due: 10000 }] }
      if (url.pathname.endsWith('/date-context')) {
        result = { today, canReceivePreviousDate: canBackdate, millisecondsUntilMidnight: 60_000 }
        if (offline) { responseCode = 503; result = null }
      }
      if (url.pathname === '/api/student/receive-fee' && request.method === 'POST') {
        const body = JSON.parse(request.postData); posts.push(body)
        if (rejectNextPost) { rejectNextPost = false; today = '2026-12-17'; responseCode = 409; result = { code: 'fee_date_invalid', today } }
        else result = { transactionId: 3092, date: body.date, receipts: [{ receiptId: 5031, studentId: 359, studentName: 'Fee date browser fixture', date: body.date, time: '8:11 AM', totalReceived: 10000, totalRemaining: 0, receivedBy: 'Sufyan', lines: [] }] }
      }
      await cdp('Fetch.fulfillRequest', { requestId, responseCode,
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: origin },
          { name: 'Access-Control-Allow-Headers', value: 'Authorization, Content-Type, X-Campus' }, { name: 'Access-Control-Allow-Methods', value: 'GET,POST,OPTIONS' }],
        body: Buffer.from(JSON.stringify({ success: responseCode === 200, message: responseCode === 409 ? 'Pakistan date changed. Confirm again.' : '', data: result })).toString('base64') })
    } catch (error) { failures.push(error.message); await cdp('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {}) }
  }
  await cdp('Page.enable'); await cdp('Runtime.enable')
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 1, mobile: false })
  await cdp('Emulation.setTimezoneOverride', { timezoneId: 'America/Los_Angeles' })
  await cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `
    localStorage.setItem('token','browser-fixture'); localStorage.setItem('username','Sufyan'); localStorage.setItem('campus','gt');
    localStorage.setItem('campusPermissions',JSON.stringify(['list_std','submit_fee'])); localStorage.setItem('campusIsSuperAdmin','0');
    const NativeDate=Date; window.Date=class extends NativeDate { constructor(...args){super(...(args.length?args:['2000-01-01T00:00:00Z']))} static now(){return new NativeDate('2000-01-01T00:00:00Z').getTime()} };
    window.__printedHtml=''; window.open=()=>({document:{write:html=>{window.__printedHtml=html},close:()=>{}}});
  ` })
  const evaluate = async (expression) => {
    const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result.value
  }
  const waitFor = async (expression, description) => {
    for (let i = 0; i < 150; i++) { if (await evaluate(expression)) return; await sleep(100) }
    throw new Error('Timed out: ' + description + '\n' + await evaluate('document.body.innerText.slice(-1800)'))
  }
  const clickText = (label) => evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});if(!b||b.disabled)throw Error('Button unavailable: '+${JSON.stringify(label)});b.click()})()`)
  const open = async () => {
    await waitFor(`!!document.querySelector('[aria-label="Receive Fee (Family)"]')`, 'student listing')
    await evaluate(`document.querySelector('[aria-label="Receive Fee (Family)"]').click()`)
    await waitFor(`document.querySelector('[aria-label="Receipt date (Pakistan)"]')?.value===${JSON.stringify(today)}`, 'verified receipt date')
    await clickText('Pay all')
  }
  const verify = (ok, description) => { assert.ok(ok, description); checks.push(description); console.log('PASS: ' + description) }
  await cdp('Page.navigate', { url: origin + '/#/campus/students' })
  await open()
  verify(await evaluate(`document.querySelector('[aria-label="Receipt date (Pakistan)"]').disabled`), 'cashier textbox is disabled and prefilled with server 16 Dec despite wrong browser clock and UTC-8 timezone')
  await clickText('Submit')
  await waitFor(`document.body.textContent.includes('Confirm Receive Fee')`, 'confirmation')
  verify(await evaluate(`document.body.innerText.includes('16/12/2026')`), 'confirmation displays exact textbox date')
  await clickText('Yes')
  await waitFor(`window.__printedHtml.includes('16/12/2026')`, 'receipt print HTML')
  verify(posts[0].date === '2026-12-16' && posts[0].confirmedPakistanToday === '2026-12-16', 'POST preserves textbox calendar date and verified Pakistan confirmation day')
  verify(await evaluate(`window.__printedHtml.includes('8:11 AM')`), 'printed receipt date and clock match successful response')

  await open(); await clickText('Submit')
  await waitFor(`document.body.textContent.includes('Confirm Receive Fee')`, 'second confirmation')
  today = '2026-12-17'
  const before = posts.length
  await clickText('Yes')
  await waitFor(`document.querySelector('[aria-label="Receipt date (Pakistan)"]')?.value==='2026-12-17'&&!document.body.textContent.includes('Confirm Receive Fee')`, 'midnight reconfirmation')
  verify(posts.length === before, 'midnight after confirmation refreshes textbox and requires confirmation without posting')

  await clickText('Submit'); await waitFor(`document.body.textContent.includes('Confirm Receive Fee')`, 'third confirmation')
  rejectNextPost = true
  await clickText('Yes')
  await waitFor(`!document.body.textContent.includes('Confirm Receive Fee')`, '409 dismissal')
  await sleep(250)
  verify(posts.length === before + 1, 'API date rejection closes confirmation and never automatically retries payment')

  canBackdate = true
  await evaluate(`window.dispatchEvent(new Event('focus'))`)
  await waitFor(`!document.querySelector('[aria-label="Receipt date (Pakistan)"]').disabled`, 'fresh backdating permission')
  await evaluate(`(()=>{let input=document.querySelector('[aria-label="Receipt date (Pakistan)"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'2026-12-15');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  await clickText('Submit'); await waitFor(`document.body.textContent.includes('Confirm Receive Fee')`, 'backdate confirmation')
  verify(await evaluate(`document.body.innerText.includes('15/12/2026')`), 'authorized explicitly chosen backdate remains visible in confirmation')
  await clickText('Cancel')
  offline = true
  await evaluate(`window.dispatchEvent(new Event('focus'))`)
  await waitFor(`document.body.innerText.includes('Pakistan date could not be verified')`, 'offline protection')
  verify(await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Submit').disabled`), 'failed date lookup disables submitting instead of guessing the computer date')
  offline = false
  canBackdate = false
  await clickText('Retry')
  await waitFor(`document.querySelector('[aria-label="Receipt date (Pakistan)"]').disabled&&document.querySelector('[aria-label="Receipt date (Pakistan)"]').value==='2026-12-17'`, 'permission revocation')
  verify(true, 'permission revocation resets historical selection to server today')
  const shot = await cdp('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(path.join(evidence, 'cashier-date-browser.png'), Buffer.from(shot.data, 'base64'))
  assert.deepEqual(failures, [], 'no unhandled browser errors')
  fs.writeFileSync(path.join(evidence, 'browser-checks.json'), JSON.stringify({ checks, posts, failures, externalApiAccess: false }, null, 2))
  fs.rmSync(path.join(evidence, 'browser-failure.txt'), { force: true })
} catch (error) {
  fs.writeFileSync(path.join(evidence, 'browser-failure.txt'), error.stack + '\n' + failures.join('\n'))
  throw error
} finally {
  if (cdp) await cdp('Browser.close').catch(() => {})
  socket?.close()
  if (chrome) {
    const exited = await Promise.race([new Promise((resolve) => { if (chrome.exitCode !== null) resolve(true); else chrome.once('exit', () => resolve(true)) }), sleep(3000).then(() => false)])
    if (!exited) { try { execFileSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }) } catch {} }
  }
  await new Promise((resolve) => server.close(resolve))
  // Exact task-owned directory only; never shared browser profiles or temp files.
  assert.equal(path.dirname(path.resolve(profile)), scratch)
  assert.ok(path.basename(profile).startsWith('fee-date-browser-'))
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
