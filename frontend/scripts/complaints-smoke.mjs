import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH || 'C:/Users/Lenovo/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/node_modules/playwright/index.mjs').href)
const output=process.env.COMPLAINT_SMOKE_OUTPUT || '../artifacts/complaint-timeline-actions'
await fs.mkdir(output,{recursive:true})
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets']})
const results=[]
const heldRequests=new Set()
function holdRequest() {
  let unblock
  const gate={wait:new Promise(resolve=>{unblock=resolve}),release:()=>{unblock();heldRequests.delete(gate)}}
  heldRequests.add(gate)
  return gate
}
try {
  const page=await browser.newPage({viewport:{width:1513,height:1000}})
  const errors=[],reads=[],saves=[],listQueries=[],availabilityQueries=[]
  let enabled=true, canManage=true, unread=2, failNextSave=true, failProfile=false
  let listGate=holdRequest(), threadGate=null, failNextThread=false, failNextList=false
  let complaint={id:42,subject:'Transport safety concern',category:'transport',status:'submitted',isOpen:true,revision:1,lastEventId:123,createdAtPkt:'2026-12-17T12:00:00',updatedAtPkt:'2026-12-17T12:00:00',assignedUserId:null}
  const events=[{id:123,actorSide:'parent',actorName:'Ahmed Khan',kind:'created',body:'The school bus arrived late. Please investigate.',status:'submitted',createdAtPkt:'2026-12-17T12:00:00'}]
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(()=>{
    window.fixtureVisibility='visible'
    Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.fixtureVisibility})
    window.fixtureSources=[]
    window.EventSource=class {
      constructor(){this.listeners={};this.closed=false;window.fixtureSources.push(this)}
      addEventListener(type,listener){this.listeners[type]=listener}
      close(){this.closed=true}
    }
    window.fixtureNotification=(type,id)=>{
      for(const source of window.fixtureSources.filter(source=>!source.closed)) source.listeners.notification?.({data:JSON.stringify({id,type,title:'Fixture notification',message:'Activity received',link:'/campus/complaints?id=42'})})
    }
    if(localStorage.getItem('token')) return
    localStorage.setItem('token','fixture-only');localStorage.setItem('username','Complaint tester');localStorage.setItem('campus','local');localStorage.setItem('campusPermissions',JSON.stringify(['view_parent_complaints','manage_parent_complaints','manage_campus_profile','rpt_std_profile']))
  })
  await page.clock.install({time:new Date('2026-12-17T10:00:00Z')})
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url()),method=route.request().method(),path=url.pathname
    let data=[]
    if(path.endsWith('/stream')) {await route.fulfill({status:200,contentType:'text/event-stream',body:': fixture\n\n'});return}
    if(!enabled && path.startsWith('/api/campus/complaints') && !path.endsWith('/availability') && !path.endsWith('/settings')) {await route.fulfill({status:404,json:{message:'Complaints are not enabled for this campus.'}});return}
    if(path==='/api/campus/complaints/availability') availabilityQueries.push(url.toString())
    if(path==='/api/campus/complaints/availability') data={enabled,canManage,categories:[{code:'transport',label:'Transport'}],statuses:['submitted','in_progress','awaiting_parent','resolved','closed']}
    else if(path==='/api/campus/complaints/summary')data={unreadCount:unread,openCount:complaint.isOpen?2:1,statuses:[{status:complaint.status,count:1},{status:'submitted',count:1}]}
    else if(path==='/api/campus/complaints/lookups')data={users:[{id:1,name:'Complaint tester'}],classes:[{id:11,name:'Class 2'}],categories:[{code:'transport',label:'Transport'}],statuses:['submitted','in_progress','awaiting_parent','resolved','closed']}
    else if(path==='/api/campus/complaints/settings') {if(method==='POST')enabled=route.request().postDataJSON().enabled;data={enabled,activeCount:1}}
    else if(path==='/api/campus/complaints/42/read'){reads.push(route.request().postDataJSON());unread=1;data={read:true}}
    else if(path==='/api/campus/complaints/42/events'){
      const payload=route.request().postDataJSON();saves.push(payload)
      if(failNextSave){failNextSave=false;await route.fulfill({status:500,json:{success:false,message:'Fixture save failed. Retry your response.'}});return}
      unread=1
      const status=payload.action==='resolve'?'resolved':payload.action==='close'?'closed':complaint.status
      const eventTime=payload.action==='close'?'2026-12-17T12:30:00':'2026-12-17T12:10:00'
      complaint={...complaint,revision:complaint.revision+1,lastEventId:complaint.lastEventId+1,status,isOpen:status!=='closed',updatedAtPkt:eventTime}
      events.push({id:complaint.lastEventId,actorSide:'campus',actorName:'Complaint tester',kind:payload.action,body:payload.body,status:complaint.status,createdAtPkt:eventTime})
      data={complaint,child:{reg_Id:12,fullName:'Ali Ahmed',family_Code:101,className:'Class 2',fatherName:'Ahmed Khan',contact:'03001234567'},events,canManage}
    }
    else if(path==='/api/campus/complaints/42'){
      if(threadGate) await threadGate.wait
      if(failNextThread){failNextThread=false;await route.fulfill({status:500,json:{message:'Fixture thread unavailable. Please retry.'}});return}
      data={complaint,child:{reg_Id:12,fullName:'Ali Ahmed',family_Code:101,className:'Class 2',fatherName:'Ahmed Khan',contact:'03001234567'},events,canManage}
    }
    else if(path==='/api/campus/complaints'){
      if(listGate) await listGate.wait
      if(failNextList){failNextList=false;await route.fulfill({status:500,json:{message:'Fixture roster unavailable. Please retry.'}});return}
      listQueries.push(Object.fromEntries(url.searchParams));data={total:1,items:[{...complaint,studentId:12,studentName:'Ali Ahmed',className:'Class 2',familyId:101,unread:unread===2}]}
    }
    else if(path==='/api/student/12/admission'){
      if(failProfile){await route.fulfill({status:500,json:{message:'Fixture profile unavailable. Please retry.'}});return}
      data={regId:12,fullName:'Ali Ahmed',fatherName:'Ahmed Khan',familyCode:101,className:'Class 2',isActive:true,gender:'Male'}
    }
    else if(path==='/api/campus/profile') data={schoolName:'Science Base School',campusLabel:'DC Road Campus'}
    await route.fulfill({json:{success:true,data}})
  })
  await page.goto('http://127.0.0.1:5197/#/campus/complaints')
  await page.getByRole('heading',{name:'Parent complaints',exact:true}).waitFor()
  await page.getByRole('status',{name:'Loading complaints',exact:true}).waitFor()
  assert.equal(await page.locator('.complaint-spinner svg.animate-spin').count(),1)
  assert.equal(await page.getByLabel('Complaint roster',{exact:true}).count(),0)
  await page.screenshot({path:output+'/portal-initial-spinner.png',fullPage:true})
  listGate.release();listGate=null
  await page.getByLabel('Unread only').waitFor()
  await page.getByRole('status',{name:'Loading complaints',exact:true}).waitFor({state:'hidden'})
  results.push('Mount shows animated page loader until initial roster requests finish')
  const icon=page.getByRole('button',{name:'Complaints, 2 unread',exact:true})
  await icon.waitFor();assert.match(await icon.getAttribute('class'),/bg-rose-50/)
  await page.waitForTimeout(500)
  assert.equal(await page.getByLabel('Unread only').isChecked(),false)
  assert.equal(await page.getByLabel('Status',{exact:true}).inputValue(),'')
  assert.equal(listQueries.at(-1).from,'2026-12-01')
  assert.equal(listQueries.at(-1).to,'2026-12-31')
  assert.equal(listQueries.at(-1).unread,undefined)
  const filterRow=await page.locator('section[aria-label="Complaint filters"]').evaluate(section=>{
    const controls=[...section.querySelectorAll('input,select')]
    return controls.map(control=>{const box=control.getBoundingClientRect();return box.y+box.height/2})
  })
  assert.ok(Math.max(...filterRow)-Math.min(...filterRow)<8,'All filter controls fit on one desktop row')
  const compactLayout=await page.evaluate(()=>({
    header:document.querySelector('.complaint-page-header').getBoundingClientRect().height,
    kpi:document.querySelector('.complaint-kpi').getBoundingClientRect().height,
    filters:document.querySelector('.complaint-filters').getBoundingClientRect().height,
  }))
  assert.ok(compactLayout.header<85&&compactLayout.kpi<80&&compactLayout.filters<125,JSON.stringify(compactLayout))
  assert.equal(reads.length,0,'Opening reception does not mark all read')
  await page.screenshot({path:`${output}/portal-unread-complaints.png`,fullPage:true})
  results.push('Current PKT month / all statuses / unread off by default; all desktop filters fit one row')
  assert.equal(availabilityQueries.length,1,'Existing session bootstraps availability once, sharing page and shell request')
  await page.getByRole('button',{name:'Family Portal',exact:true}).click()
  await page.getByRole('button',{name:'Family Portal',exact:true}).click()
  assert.equal(availabilityQueries.length,1)
  results.push('Sidebar collapse/expand uses cached availability with no new availability request')
  await icon.click()
  assert.equal(new URL(page.url()).hash,'#/campus/complaints')
  results.push('Dedicated red icon opens normal monthly roster without forcing unread filter')
  threadGate=holdRequest()
  await page.getByRole('button',{name:/Transport safety concern/}).click()
  await page.getByRole('status',{name:'Loading complaint thread',exact:true}).waitFor()
  listGate=holdRequest()
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await page.getByRole('status',{name:'Loading complaint roster',exact:true}).waitFor()
  await page.getByRole('status',{name:'Loading complaint thread',exact:true}).waitFor()
  assert.equal(await page.getByRole('button',{name:/Transport safety concern/}).count(),1)
  await page.screenshot({path:output+'/portal-section-spinners.png',fullPage:true})
  listGate.release();listGate=null
  threadGate.release();threadGate=null
  await page.getByText('The school bus arrived late. Please investigate.',{exact:true}).waitFor()
  await page.getByRole('button',{name:'Open student record'}).waitFor()
  await page.waitForTimeout(600)
  await page.getByRole('button',{name:'Complaints, 2 unread',exact:true}).waitFor()
  assert.equal(reads.length,0)
  results.push('Opening and rendering thread preserves unread icon and never calls read endpoint')
  results.push('Left and right sections show independent spinners; roster rows remain visible during refresh')
  await page.waitForFunction(()=>document.querySelector('section[aria-label="Complaint roster"]').getAttribute('aria-busy')==='false')
  const idleRequests=listQueries.length
  await page.clock.fastForward(65000)
  await page.waitForTimeout(500)
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await page.waitForTimeout(400)
  assert.equal(listQueries.length,idleRequests,'Elapsed time and focus must not reload the roster')
  await page.evaluate(()=>window.fixtureNotification('fee_received','fixture-other-notification'))
  await page.waitForTimeout(400)
  assert.equal(listQueries.length,idleRequests,'Unrelated notifications must not reload complaints')
  await page.evaluate(()=>window.fixtureNotification('parent_complaint','fixture-visible-complaint'))
  await page.waitForTimeout(600)
  assert.equal(listQueries.length,idleRequests+1,'Complaint SSE triggers a visible roster refresh')
  const visibleRequests=listQueries.length
  await page.evaluate(()=>{
    window.fixtureVisibility='hidden';document.dispatchEvent(new Event('visibilitychange'))
    window.fixtureNotification('parent_complaint','fixture-hidden-complaint-1')
    window.fixtureNotification('parent_complaint','fixture-hidden-complaint-2')
  })
  await page.waitForTimeout(500)
  assert.equal(listQueries.length,visibleRequests,'Hidden page must defer roster requests')
  await page.evaluate(()=>{window.fixtureVisibility='visible';document.dispatchEvent(new Event('visibilitychange'))})
  await page.waitForTimeout(600)
  assert.equal(listQueries.length,visibleRequests+1,'Returning coalesces pending notifications into one refresh')
  await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
  await page.waitForTimeout(400)
  assert.equal(listQueries.length,visibleRequests+1,'Visibility alone causes no further refresh')
  results.push('Roster has no timer/focus refresh; only complaint SSE refreshes it, with hidden events coalesced on return')
  // Preview cleanup only: dismiss captured test toasts without racing their exit animation.
  await page.getByRole('button',{name:'Dismiss',exact:true}).evaluateAll(buttons=>buttons.forEach(button=>button.click()))
  await page.waitForTimeout(400)
  await page.getByLabel('Message or reason').fill('Reply draft survives closing dialog.')
  await page.getByRole('button',{name:'Close complaint',exact:true}).click()
  const closeDialog=page.getByRole('dialog',{name:'Close complaint #42',exact:true})
  await closeDialog.waitFor()
  assert.equal(await closeDialog.getByRole('button',{name:'Confirm closure',exact:true}).isDisabled(),true)
  await closeDialog.getByLabel('Closure reason').fill('  ')
  assert.equal(await closeDialog.getByRole('button',{name:'Confirm closure',exact:true}).isDisabled(),true)
  await closeDialog.getByRole('button',{name:'Cancel',exact:true}).click()
  assert.equal(saves.length,0)
  assert.equal(await page.getByLabel('Message or reason').inputValue(),'Reply draft survives closing dialog.')
  results.push('Dedicated close dialog requires a reason; cancel preserves the reply draft without saving')
  await page.getByLabel('Message or reason').fill('Draft stays while refreshing.')
  threadGate=holdRequest()
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await page.getByRole('status',{name:'Refreshing complaint thread',exact:true}).waitFor()
  assert.equal(await page.getByLabel('Message or reason').inputValue(),'Draft stays while refreshing.')
  threadGate.release();threadGate=null
  await page.getByRole('status',{name:'Refreshing complaint thread',exact:true}).waitFor({state:'hidden'})
  failNextThread=true
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await page.getByText('Fixture thread unavailable. Please retry.',{exact:false}).waitFor()
  assert.equal(await page.getByRole('status',{name:'Loading complaint thread',exact:true}).count(),0)
  await page.getByRole('button',{name:'Retry thread',exact:true}).click()
  await page.getByText('The school bus arrived late. Please investigate.',{exact:true}).waitFor()
  assert.equal(await page.getByLabel('Message or reason').inputValue(),'Draft stays while refreshing.')
  failNextList=true
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await page.getByText('Fixture roster unavailable. Please retry.',{exact:true}).waitFor()
  await page.getByRole('status',{name:'Loading complaint roster',exact:true}).waitFor({state:'hidden'})
  assert.equal(await page.getByRole('button',{name:/Transport safety concern/}).count(),1)
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await page.getByText('Fixture roster unavailable. Please retry.',{exact:true}).waitFor({state:'hidden'})
  results.push('Refresh preserves drafts; failed roster/thread requests stop spinners and recover on retry')
  const complaintUrl=page.url()
  await page.getByRole('button',{name:'Open student record'}).click()
  await page.getByRole('dialog').getByText('Ali Ahmed',{exact:true}).first().waitFor()
  assert.equal(page.url(),complaintUrl,'Student profile stays over the same complaint URL')
  await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click()
  await page.getByText('The school bus arrived late. Please investigate.',{exact:true}).waitFor()
  assert.equal(await page.getByRole('dialog').count(),0)
  results.push('Profile-only permission opens existing student profile in-place, closes back to same thread')
  failProfile=true
  await page.getByRole('button',{name:'Open student record'}).click()
  await page.getByRole('dialog').getByText('Fixture profile unavailable. Please retry.').waitFor()
  await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click()
  failProfile=false
  results.push('Profile request failure remains in the complaint and can be closed / retried')
  await page.getByLabel('Complaint action').selectOption('resolve')
  await page.getByLabel('Message or reason').fill('Transport supervisor contacted the family and corrected the route.')
  await page.getByRole('button',{name:'Save update',exact:true}).click()
  await page.getByText('Fixture save failed. Retry your response.').waitFor()
  assert.equal(await page.getByLabel('Message or reason').inputValue(),'Transport supervisor contacted the family and corrected the route.')
  await page.getByRole('button',{name:'Complaints, 2 unread',exact:true}).waitFor()
  await page.getByRole('button',{name:'Save update',exact:true}).click()
  await page.getByText('Transport supervisor contacted the family and corrected the route.',{exact:true}).waitFor()
  assert.equal(saves.length,2);assert.equal(saves[0].revision,1);assert.match(saves[0].requestId,/^[a-f0-9-]{36}$/)
  assert.equal(saves[0].requestId,saves[1].requestId)
  await page.getByRole('button',{name:'Complaints, 1 unread',exact:true}).waitFor()
  await page.getByText('Complaint tester',{exact:true}).last().waitFor()
  await page.waitForTimeout(600)
  assert.match(await page.getByLabel('Complaint timeline').locator('article').first().innerText(),/Transport supervisor/)
  await page.evaluate(() => window.scrollTo(0,0))
  await page.screenshot({path:`${output}/portal-complaint-thread.png`,fullPage:true})
  results.push('Failed response preserves unread and draft; retry reuses UUID; saved resolution updates badge and timeline with campus username')
  unread=2
  complaint={...complaint,revision:3,lastEventId:125,status:'in_progress'}
  events.push({id:125,actorSide:'parent',actorName:'Ahmed Khan',kind:'reopen',body:'The bus was late again today.',status:'in_progress',createdAtPkt:'2026-12-17T12:20:00'})
  await page.evaluate(()=>window.dispatchEvent(new Event('campus-complaints-changed')))
  await page.getByRole('button',{name:'Complaints, 2 unread',exact:true}).waitFor()
  await page.getByText('The bus was late again today.',{exact:true}).waitFor()
  assert.equal(reads.length,0)
  results.push('New parent follow-up restores red unread badge even while thread is open')
  assert.match(await page.getByLabel('Complaint timeline').locator('article').first().innerText(),/The bus was late again today/)
  assert.match(await page.getByLabel('Complaint timeline').locator('article').last().innerText(),/The school bus arrived late/)
  results.push('Timeline shows latest parent or campus activity first, leaving original complaint last')
  await page.getByLabel('Category',{exact:true}).selectOption('transport')
  await page.waitForTimeout(600);assert.equal(listQueries.at(-1).category,'transport')
  canManage=false;await page.reload();await page.getByText('The school bus arrived late. Please investigate.',{exact:true}).waitFor();assert.equal(await page.getByLabel('Complaint action').count(),0)
  assert.equal(await page.getByRole('button',{name:'Close complaint',exact:true}).count(),0)
  results.push('Backend filters are applied and view-only staff have no mutation controls')
  canManage=true
  await page.reload()
  await page.getByRole('button',{name:'Close complaint',exact:true}).click()
  await closeDialog.getByLabel('Closure reason').fill('The family confirmed the matter is resolved.')
  await page.screenshot({path:output+'/portal-close-dialog.png',fullPage:true})
  failNextSave=true
  await closeDialog.getByRole('button',{name:'Confirm closure',exact:true}).click()
  await closeDialog.getByText('Fixture save failed. Retry your response.',{exact:true}).waitFor()
  assert.equal(await closeDialog.getByLabel('Closure reason').inputValue(),'The family confirmed the matter is resolved.')
  const closeRetryId=saves.at(-1).requestId
  await closeDialog.getByRole('button',{name:'Confirm closure',exact:true}).click()
  await page.getByText('Closed. This thread is read-only.').waitFor()
  await closeDialog.waitFor({state:'hidden'})
  assert.equal(saves.at(-1).action,'close')
  assert.equal(saves.at(-1).requestId,closeRetryId)
  assert.equal(saves.at(-1).revision,3)
  assert.equal(await page.getByRole('button',{name:'Close complaint',exact:true}).count(),0)
  assert.match(await page.getByLabel('Complaint timeline').locator('article').first().innerText(),/The family confirmed/)
  await page.getByRole('button',{name:'Complaints, 1 unread',exact:true}).waitFor()
  assert.equal(await page.getByLabel('Complaint action').count(),0)
  await page.screenshot({path:output+'/portal-complaint-closed.png',fullPage:true})
  results.push('Dedicated closure retries safely with preserved reason and UUID, then shows latest closure with no mutation controls')
  await page.evaluate(()=>localStorage.setItem('campusPermissions',JSON.stringify(['view_parent_complaints'])))
  await page.reload();await page.getByRole('button',{name:'Open student record'}).waitFor()
  assert.equal(await page.getByRole('button',{name:'Open student record'}).isDisabled(),true)
  results.push('Staff without student-profile rights cannot open student details')
  await page.setViewportSize({width:390,height:844})
  await page.waitForTimeout(500) // Let the shared shell's sidebar finish its responsive transition.
  await page.screenshot({path:output+'/portal-complaints-mobile.png',fullPage:true})
  const overflow=await page.locator('main').last().evaluate(main=>main.scrollWidth>main.clientWidth+1)
  assert.equal(overflow,false,'Complaint page does not overflow at mobile width')
  results.push('Compact reception stacks without horizontal overflow at 390px')
  enabled=false;await page.reload();await page.getByText('Complaints are disabled for this campus or your account does not have complaint access.').waitFor();assert.equal(await page.getByRole('button',{name:/Complaints, \d+ unread/}).count(),0)
  results.push('Disabled campus hides dedicated icon and reception contents')
  assert.deepEqual(errors,[])
  assert.equal(availabilityQueries.length,1,'Filters, polling, reloads and complaint updates reuse login availability')
  await fs.writeFile(`${output}/portal-smoke-results.json`,JSON.stringify({passed:results,errors,reads,saves,availabilityQueries},null,2))
  console.log(results.map(r=>`PASS: ${r}`).join('\n'))
} finally {for(const gate of heldRequests)gate.release();await browser.close()}
