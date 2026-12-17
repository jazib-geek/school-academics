import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH || 'C:/Users/Lenovo/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/node_modules/playwright/index.mjs').href)
const output=process.env.COMPLAINT_SMOKE_OUTPUT || '../artifacts/complaint-timeline-actions'
await fs.mkdir(output,{recursive:true})
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets']})
const gates=new Set()
const hold=()=>{
  let release
  const promise=new Promise(resolve=>{release=resolve})
  const gate={promise,release:()=>{release();gates.delete(gate)}}
  gates.add(gate);return gate
}
const results=[],availabilityCalls=[],errors=[]
try {
  const page=await browser.newPage({viewport:{width:1513,height:1000}})
  let availabilityGate=hold(), summaryGate=hold(), failAvailability=false, failSummary=false, user='admin', allowed=true, sequence=0
  const rights=['view_parent_complaints','manage_parent_complaints','manage_campus_profile','list_std','rpt_std_profile']
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/api/**',async route=>{
    const request=route.request(),url=new URL(request.url()),path=url.pathname
    const campus=request.headers()['x-campus']||'local'
    let data=[]
    if(path.endsWith('/stream')) {await route.fulfill({status:200,contentType:'text/event-stream',body:': fixture\n\n'});return}
    if(['/api/auth/campus-login','/api/auth/switch-campus','/api/auth/login-as'].includes(path)) {
      const body=request.postDataJSON()
      if(path.endsWith('/campus-login')) user=body.username
      if(path.endsWith('/login-as')) user='viewer'
      data={token:'fixture-'+(++sequence),username:user,isSuperAdmin:false,grantedPermissionCodes:allowed?rights:['list_std'],
        campusProfile:{schoolName:'Test school',campusLabel:'Test campus'},fundTypes:[]}
    } else if(path==='/api/campus/complaints/availability') {
      availabilityCalls.push({campus,authorization:request.headers().authorization})
      if(availabilityGate) await availabilityGate.promise
      if(failAvailability){await route.fulfill({status:503,json:{message:'Optional feature unavailable'}});return}
      data={enabled:campus==='local',canManage:user==='admin'}
    } else if(path==='/api/campus/complaints/summary') {
      if(summaryGate) await summaryGate.promise
      if(failSummary){await route.fulfill({status:500,json:{message:'Temporary count error'}});return}
      if(campus!=='local'){await route.fulfill({status:404,json:{message:'Disabled'}});return}
      data={unreadCount:2,openCount:2,statuses:[]}
    } else if(path==='/api/campus/complaints/lookups') data={categories:[],statuses:[],classes:[],users:[]}
    else if(path==='/api/campus/complaints') data={total:0,items:[]}
    else if(path==='/api/campus/profile') data={schoolName:'Test school',campusLabel:'Test campus'}
    await route.fulfill({json:{success:true,data}})
  })
  await page.goto('http://127.0.0.1:5197/#/campus/complaints')
  await page.getByRole('heading',{name:'Campus sign in',exact:true}).waitFor()
  await page.locator('select[name="campus"]').selectOption('local')
  await page.getByLabel('Username',{exact:true}).fill('admin')
  await page.getByLabel('Password',{exact:true}).fill('fixture-password')
  const availableRequest=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/campus/complaints/availability')
  await page.getByRole('button',{name:'Login',exact:true}).click()
  await availableRequest
  assert.equal(new URL(page.url()).hash,'#/login')
  availabilityGate.release();availabilityGate=null
  await page.getByRole('button',{name:'Complaints',exact:true}).waitFor()
  assert.equal(availabilityCalls.length,1)
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('campusComplaintSession')).enabled),true)
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('campusComplaintSession')).unreadCount),0)
  results.push('Real login form preloads availability before navigating; sidebar appears while unread counts are still pending')
  summaryGate.release();summaryGate=null
  await page.getByRole('button',{name:'Complaints, 2 unread',exact:true}).waitFor()
  await page.getByRole('button',{name:'Family Portal',exact:true}).click()
  await page.getByRole('button',{name:'Family Portal',exact:true}).click()
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await page.waitForTimeout(400)
  assert.equal(availabilityCalls.length,1)
  summaryGate=hold()
  await page.reload()
  await page.getByRole('button',{name:'Complaints',exact:true}).waitFor()
  assert.equal(availabilityCalls.length,1)
  summaryGate.release();summaryGate=null
  await page.getByLabel('Unread only').waitFor()
  results.push('Collapse, expand, focus, refresh and full reload reuse cached availability without hiding the menu')
  failSummary=true
  const failedCount=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/campus/complaints/summary'&&response.status()===500)
  await page.evaluate(()=>window.dispatchEvent(new Event('campus-complaints-changed')))
  await failedCount
  assert.equal(await page.getByRole('button',{name:'Complaints',exact:true}).count(),1)
  assert.equal(availabilityCalls.length,1)
  failSummary=false
  results.push('Temporary unread-count failure leaves cached sidebar visibility intact')
  const times=await page.evaluate(async()=>{
    const {complaintTime}=await import('/src/components/campus/ComplaintControls.jsx')
    return ['2026-12-17T15:07:08','2026-12-17T10:07:08Z','2026-12-17T00:00:00','2026-12-17T12:00:00'].map(complaintTime)
  })
  assert.deepEqual(times,['17/12/2026, 03:07:08 PM PKT','17/12/2026, 03:07:08 PM PKT','17/12/2026, 12:00:00 AM PKT','17/12/2026, 12:00:00 PM PKT'])
  results.push('PKT timestamps use 12-hour AM/PM including UTC conversion, midnight and noon')
  await page.evaluate(async()=>{const auth=await import('/src/services/authService.js');await auth.switchCampusSession('dc')})
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('campusComplaintSession')).enabled),false)
  assert.equal(availabilityCalls.at(-1).campus,'dc')
  await page.getByRole('button',{name:'Complaints',exact:true}).waitFor({state:'hidden'})
  await page.evaluate(async()=>{const auth=await import('/src/services/authService.js');await auth.switchCampusSession('local')})
  await page.getByRole('button',{name:'Complaints',exact:true}).waitFor()
  await page.evaluate(async()=>{const auth=await import('/src/services/authService.js');await auth.loginAsCampusUser(2)})
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('campusComplaintSession')).username),'viewer')
  assert.equal(availabilityCalls.length,4)
  results.push('Campus switching and login-as preload a fresh cache scoped to the new campus/user')
  availabilityGate=hold()
  const staleRequest=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/campus/complaints/availability')
  await page.evaluate(async()=>{
    const session=await import('/src/services/campusComplaintSession.js')
    session.clearComplaintSession();window.fixtureStaleAvailability=session.ensureComplaintSession()
  })
  await staleRequest
  const oldGate=availabilityGate;availabilityGate=null
  await page.evaluate(async()=>{
    const auth=await import('/src/services/authService.js');auth.logout()
    await auth.loginWithCampus({campus:'dc',username:'new-admin',password:'fixture'})
  })
  oldGate.release()
  await page.evaluate(()=>window.fixtureStaleAvailability)
  assert.deepEqual(await page.evaluate(()=>{const cache=JSON.parse(localStorage.getItem('campusComplaintSession'));return [cache.campus,cache.username,cache.enabled]}),['dc','new-admin',false])
  results.push('Late availability responses from a logged-out user cannot overwrite the new session')
  failAvailability=true
  await page.evaluate(async()=>{
    const auth=await import('/src/services/authService.js');auth.logout()
    await auth.loginWithCampus({campus:'local',username:'admin',password:'fixture'})
  })
  assert.ok(await page.evaluate(()=>localStorage.getItem('token')))
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('campusComplaintSession')).enabled),false)
  results.push('Availability service failure leaves valid login intact and hides the optional feature')
  failAvailability=false;allowed=false
  const before=availabilityCalls.length
  await page.evaluate(async()=>{
    const auth=await import('/src/services/authService.js');auth.logout()
    await auth.loginWithCampus({campus:'local',username:'restricted',password:'fixture'})
  })
  assert.equal(availabilityCalls.length,before)
  assert.equal(await page.evaluate(()=>localStorage.getItem('campusComplaintSession')),null)
  await page.evaluate(async()=>{const auth=await import('/src/services/authService.js');auth.logout()})
  assert.equal(await page.evaluate(()=>localStorage.getItem('campusComplaintSession')),null)
  results.push('Staff without complaint permissions skip feature lookup; logout clears cached visibility')
  assert.deepEqual(errors,[])
  await fs.writeFile(output+'/session-smoke-results.json',JSON.stringify({passed:results,errors,availabilityCalls,times},null,2))
  console.log(results.map(result=>'PASS: '+result).join('\n'))
} finally {for(const gate of gates)gate.release();await browser.close()}
