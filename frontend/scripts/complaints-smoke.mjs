import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH || 'C:/Users/Lenovo/AppData/Local/npm-cache/_npx/bbb8a2c4738e2b0c/node_modules/playwright/index.mjs').href)
const output='../artifacts/parents-app-1.0.3-build13'
await fs.mkdir(output,{recursive:true})
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets']})
const results=[]
try {
  const page=await browser.newPage({viewport:{width:1513,height:1000}})
  const errors=[],reads=[],saves=[],listQueries=[]
  let enabled=true, canManage=true, unread=2
  let complaint={id:42,subject:'Transport safety concern',category:'transport',status:'submitted',isOpen:true,revision:1,lastEventId:123,createdAtPkt:'2026-12-17T12:00:00',updatedAtPkt:'2026-12-17T12:00:00',assignedUserId:null}
  const events=[{id:123,actorSide:'parent',actorName:'Ahmed Khan',kind:'created',body:'The school bus arrived late. Please investigate.',status:'submitted',createdAtPkt:'2026-12-17T12:00:00'}]
  page.on('pageerror',e=>errors.push(e.message))
  await page.addInitScript(()=>{
    localStorage.setItem('token','fixture-only');localStorage.setItem('username','Complaint tester');localStorage.setItem('campus','local');localStorage.setItem('campusPermissions',JSON.stringify(['view_parent_complaints','manage_parent_complaints','manage_campus_profile','list_std']))
  })
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url()),method=route.request().method(),path=url.pathname
    let data=[]
    if(path.endsWith('/stream')) {await route.fulfill({status:200,contentType:'text/event-stream',body:': fixture\n\n'});return}
    if(path==='/api/campus/complaints/availability') data={enabled,canManage,categories:[{code:'transport',label:'Transport'}],statuses:['submitted','in_progress','awaiting_parent','resolved','closed']}
    else if(path==='/api/campus/complaints/summary')data={unreadCount:unread,openCount:1,statuses:[{status:complaint.status,count:1}]}
    else if(path==='/api/campus/complaints/lookups')data={users:[{id:1,name:'Complaint tester'}],classes:[{id:11,name:'Class 2'}],categories:[{code:'transport',label:'Transport'}],statuses:['submitted','in_progress','awaiting_parent','resolved','closed']}
    else if(path==='/api/campus/complaints/settings') {if(method==='POST')enabled=route.request().postDataJSON().enabled;data={enabled,activeCount:1}}
    else if(path==='/api/campus/complaints/42/read'){reads.push(route.request().postDataJSON());unread=1;data={read:true}}
    else if(path==='/api/campus/complaints/42/events'){
      const payload=route.request().postDataJSON();saves.push(payload)
      complaint={...complaint,revision:complaint.revision+1,lastEventId:124,status:payload.action==='resolve'?'resolved':complaint.status}
      events.push({id:124,actorSide:'campus',actorName:'Complaint tester',kind:payload.action,body:payload.body,status:complaint.status,createdAtPkt:'2026-12-17T12:10:00'})
      data={complaint,child:{reg_Id:12,fullName:'Ali Ahmed',family_Code:101,className:'Class 2',fatherName:'Ahmed Khan',contact:'03001234567'},events,canManage}
    }
    else if(path==='/api/campus/complaints/42')data={complaint,child:{reg_Id:12,fullName:'Ali Ahmed',family_Code:101,className:'Class 2',fatherName:'Ahmed Khan',contact:'03001234567'},events,canManage}
    else if(path==='/api/campus/complaints'){
      listQueries.push(Object.fromEntries(url.searchParams));data={total:1,items:[{...complaint,studentId:12,studentName:'Ali Ahmed',className:'Class 2',familyId:101,unread:true}]}
    }
    else if(path==='/api/campus/profile') data={schoolName:'Science Base School',campusLabel:'DC Road Campus'}
    await route.fulfill({json:{success:true,data}})
  })
  await page.goto('http://127.0.0.1:5197/#/campus/complaints')
  await page.getByRole('heading',{name:'Parent complaints',exact:true}).waitFor()
  const icon=page.getByRole('button',{name:'Complaints, 2 unread',exact:true})
  await icon.waitFor();assert.match(await icon.getAttribute('class'),/bg-rose-50/)
  assert.equal(reads.length,0,'Opening reception does not mark all read')
  await page.screenshot({path:`${output}/portal-unread-complaints.png`,fullPage:true})
  results.push('Dedicated complaint icon is soft red with unread badge; opening reception preserves unread states')
  await page.getByRole('button',{name:/#42 Transport safety concern/}).click()
  await page.getByText('The school bus arrived late. Please investigate.',{exact:true}).waitFor()
  await page.waitForFunction(()=>!!document.querySelector('a[href*="profile=12"]'))
  await page.getByRole('button',{name:'Complaints, 1 unread',exact:true}).waitFor()
  assert.deepEqual(reads[0],{throughEventId:123})
  assert.equal(await page.getByRole('link',{name:'Open student record'}).getAttribute('href'),'#/campus/students?profile=12')
  results.push('Opening exact thread marks only its displayed event boundary and retains another unread complaint')
  await page.getByLabel('Complaint action').selectOption('resolve')
  await page.getByLabel('Message or reason').fill('Transport supervisor contacted the family and corrected the route.')
  await page.getByRole('button',{name:'Save update',exact:true}).click()
  await page.getByText('Transport supervisor contacted the family and corrected the route.',{exact:true}).waitFor()
  assert.equal(saves.length,1);assert.equal(saves[0].revision,1);assert.match(saves[0].requestId,/^[a-f0-9-]{36}$/)
  await page.waitForTimeout(600)
  await page.evaluate(() => window.scrollTo(0,0))
  await page.screenshot({path:`${output}/portal-complaint-thread.png`,fullPage:true})
  results.push('Staff resolution saves with revision and retry identity, then appears in shared timeline')
  await page.getByLabel('Category',{exact:true}).selectOption('transport')
  await page.waitForTimeout(600);assert.equal(listQueries.at(-1).category,'transport')
  canManage=false;await page.reload();await page.getByText('The school bus arrived late. Please investigate.',{exact:true}).waitFor();assert.equal(await page.getByLabel('Complaint action').count(),0)
  results.push('Backend filters are applied and view-only staff have no mutation controls')
  enabled=false;await page.reload();await page.getByText('Complaints are disabled for this campus or your account does not have complaint access.').waitFor();assert.equal(await page.getByRole('button',{name:/Complaints, \d+ unread/}).count(),0)
  results.push('Disabled campus hides dedicated icon and reception contents')
  assert.deepEqual(errors,[])
  await fs.writeFile(`${output}/portal-smoke-results.json`,JSON.stringify({passed:results,errors,reads,saves},null,2))
  console.log(results.map(r=>`PASS: ${r}`).join('\n'))
} finally {await browser.close()}
