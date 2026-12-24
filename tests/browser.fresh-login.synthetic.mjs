// Run from the repository root with locally installed playwright-core + Chrome.
// All flags and auth substitutions apply to this in-memory test bundle only.
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {compile} from '@tailwindcss/node';
import {mkdirSync,readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {startDemo} from './demo-emulator.mjs';
const date=new Date().toISOString().slice(0,10), createdAt=date+'T10:00:00Z';
const tx={type:'expense',date,createdAt,category:'Inne wydatki',amount:15,title:'Taksa demo',id:'X'};
const accounts=['synthetic-a','synthetic-b','synthetic-c','synthetic-d'];
const members=accounts.slice(0,2).map((id,i)=>({id,email:id+'@example.invalid',name:'Tester '+(i?'Beta':'Alfa'),joinedAt:createdAt,role:i?'member':'owner'}));
const house={id:'demo-home',name:'Dom testowy',createdBy:accounts[0],inviteCode:'DOM-0000-PL',members,createdAt,lastUpdatedAt:createdAt,
  transactions:[tx,{...tx,id:'Y',type:'income',title:'Pensja demo',category:'Gotówka',amount:700}],
  bills:[{id:'bill1',name:'Prąd demo',serviceType:'prąd',provider:'Demo',amount:30,dueDate:date,billingCycle:'miesięcznie',status:'pending',createdAt}],
  shoppingLists:[{id:'list1',name:'Spożywcze',category:'Spożywcze',icon:'ShoppingCart',color:'#16a34a',createdAt}],
  shoppingItems:[{id:'item1',listId:'list1',name:'Makaron demo',category:'Spożywcze',unit:'szt.',quantity:2,isCompleted:false,createdAt}],
  budgetLimits:[{id:'L1',category:tx.category,monthlyLimit:100,color:'#343434'}],
  debts:[{id:'debt1',name:'Pożyczka demo',counterparty:'Demo',type:'borrowed',category:'inne',initialAmount:500,paidAmount:20,initialPaidAmount:20,currentRemaining:480,startDate:date,status:'active',paymentsHistory:[],createdAt},
    {id:'debt2',name:'Kredyt bankowy demo',counterparty:'Bank demo',type:'borrowed',category:'inne',isBankLoan:true,initialAmount:5000,paidAmount:400,initialPaidAmount:400,currentRemaining:4600,monthlyPayment:100,interestRate:4,loanTermYears:5,rateType:'equal',paymentDayOfMonth:1,startDate:date,status:'active',paymentsHistory:[],createdAt}],
  mortgages:[{id:'m1',name:'Kredyt demo',bankName:'Demo',totalLoanAmount:20000,initialPaidPrincipal:500,remainingPrincipal:19500,monthlyPayment:250,interestRate:2,loanTermYears:9,startDate:date,paymentDayOfMonth:1,rateType:'equal',paymentsHistory:[],createdAt}],
  notifications:[{id:'n1',title:'Przypomnienie demo',message:'Demo',type:'info',date:createdAt,read:false}]};
const allUsers=[...members,...accounts.slice(2).map(id=>({id,email:id+'@example.invalid',name:'New '+id}))];
const proposal={schema:'planer-finansista-proposal-v1',proposalId:'5ca79660-a9a2-42f3-affa-189f718f0394',type:'expense',date,category:tx.category,cents:1990,title:'Zlecenie demo'};
const limit={schema:'planer-finansista-limit-v1',proposalId:'5ca79660-a9a2-42f3-affa-189f718f0395',category:tx.category,expectedCents:10000,newCents:12500};
const demo=await startDemo(18093,resolve("tests/demo-login.rules"));
let browser,server;
const failed=[],blocked=[];
try {
await demo.seed('households/demo-home',house);
for(const m of members)await demo.seed('users/'+m.id,{id:m.id,name:m.name,email:m.email,activeHouseholdId:house.id});
await demo.seed('users/synthetic-c',{id:'synthetic-c',name:'New synthetic-c',email:'synthetic-c@example.invalid',activeHouseholdId:null});
await demo.seed('users/synthetic-d',{id:'synthetic-d',name:'New synthetic-d',email:'synthetic-d@example.invalid',activeHouseholdId:'missing-home'});


const syntheticAuth=[
  'const members='+JSON.stringify(allUsers)+';',
  'const active=()=>{const m=members.find(x=>x.id===localStorage.demoUser);return m?{...m,uid:m.id,displayName:m.name,emailVerified:true,isAnonymous:false}:null};',
  'const auth={get currentUser(){return active()}}; const listeners=new Set();',
  'export function getAuth(){return auth} export class GoogleAuthProvider{setCustomParameters(){}}',
  'export function onAuthStateChanged(_,fn){listeners.add(fn);const timer=setTimeout(()=>fn(active()),60);return ()=>{clearTimeout(timer);listeners.delete(fn)}}',
  'export async function signOut(){localStorage.demoUser="";listeners.forEach(f=>f(null))}',
  'window.syntheticLogout=signOut;',
  'export async function signInWithPopup(){localStorage.demoUser=localStorage.nextUser||"synthetic-a";listeners.forEach(f=>f(active()));return {user:active()}}'
].join('\n');
const mock={
  INITIAL_CATEGORIES:['Inne wydatki','Jedzenie i artykuły spożywcze','Transport i paliwo','Zobowiązania i pożyczki'],
  INITIAL_INCOME_CATEGORIES:['Gotówka','Wypłata z etatu'],INITIAL_BUDGET_LIMITS:[],INITIAL_SHOPPING_LISTS:[],INITIAL_SHOPPING_ITEMS:[],INITIAL_BILLS:[],INITIAL_TRANSACTIONS:[],
  SAMPLE_RECEIPTS:[{storeName:'Sklep demo',date,totalAmount:18.5,currency:'PLN',dominantCategory:tx.category,summary:'Demo',items:[{name:'Herbata demo',category:tx.category,price:18.5,quantity:1}]}]
};
const read=p=>readFileSync(p,'utf8');
const env={};
const result=await build({entryPoints:['src/main.tsx'],bundle:true,format:'esm',write:false,outdir:'node_modules/.cache/planer-test',jsx:'automatic',
  define:{'import.meta.env':JSON.stringify(env),'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'demo-only',setup(b){
    b.onResolve({filter:/firebase-applet-config\.json$|\/mockData$|^firebase\/auth$/},args=>({path:args.path,namespace:'synthetic'}));
    b.onLoad({filter:/.*/,namespace:'synthetic'},({path})=>({contents:path==='firebase/auth'?syntheticAuth:path.endsWith('mockData')?
      Object.entries(mock).map(([k,v])=>'export const '+k+'='+JSON.stringify(v)+';').join('\n'):
      'export default '+JSON.stringify({apiKey:'demo-test',appId:'demo',authDomain:'127.0.0.1',projectId:demo.projectId})}));
    b.onLoad({filter:/[\\/]src[\\/]firebase\.ts$/},({path})=>{
      const source=read(path);
      assert.ok(source.includes('firestoreDbInstance = getFirestore(app);'));
      return {loader:'ts',contents:"import {connectFirestoreEmulator,disableNetwork,enableNetwork} from 'firebase/firestore';\n"+
        source.replace('const snap = strict ? await getDocFromServer(householdRef) : await getDoc(householdRef);', 'if(strict)await new Promise(r=>setTimeout(r,1400));const snap = strict ? await getDocFromServer(householdRef) : await getDoc(householdRef);').replace('firestoreDbInstance = getFirestore(app, config.firestoreDatabaseId);',"throw Error('unexpected database');")
          .replace('firestoreDbInstance = getFirestore(app);',[
            'if(app.options.projectId!=="demo-planer-audit")throw Error("demo only");',
            'firestoreDbInstance=getFirestore(app);',
            'connectFirestoreEmulator(firestoreDbInstance,"127.0.0.1",18093,{mockUserToken:{sub:localStorage.demoUser||localStorage.nextUser||"synthetic-a",email_verified:true,firebase:{sign_in_provider:"google.com"}}});',
            'if(localStorage.demoOffline==="yes")void disableNetwork(firestoreDbInstance);'
          ].join('\n'))};
    });
    b.onLoad({filter:/index\.css$/},()=>({contents:'',loader:'css'}));
  }}]});
const js=result.outputFiles.find(x=>x.path.endsWith('.js')).contents;
const compiler=await compile(read('src/index.css'),{base:resolve('src'),onDependency:()=>{}});
const classes=readdirSync('src',{recursive:true}).filter(x=>x.endsWith('.tsx')).flatMap(x=>read('src/'+x).split(/[\s"'<>{}\x60]+/));
const css=compiler.build([...new Set(classes)]);
server=createServer((req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.url==='/sw.js'){res.setHeader('Content-Type','text/javascript');return res.end(read('public/sw.js'))}
  if(req.url==='/')res.setHeader('Content-Type','text/html');
  if(req.url==='/')return res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/assets/main-demo2026.css"><div id="root"></div><script type="module" src="/assets/main-demo2026.js"></script>');
  if(req.url==='/assets/main-demo2026.js'){res.setHeader('Content-Type','text/javascript');return res.end(js)}
  if(req.url==='/assets/main-demo2026.css'){res.setHeader('Content-Type','text/css');return res.end(css)}
  res.writeHead(404);res.end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const pageFor=async(index,cached=false)=>{
 const c=await browser.newContext({viewport:{width:1510,height:940},serviceWorkers:'block',locale:'pl-PL'});
 await c.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.origin===origin&&url.pathname.startsWith('/api/'))return route.fulfill({status:404,body:''});
   if([origin,'http://127.0.0.1:18093'].includes(url.origin))return route.continue();
   blocked.push(url.protocol+url.pathname.split('/')[1]);return route.abort();
 });
 await c.addInitScript(({id,cached})=>{
   if(!('demoUser' in localStorage))localStorage.demoUser=id=== 'guest'?'':id;
   if(cached){localStorage.setItem('budget_planner_user_v1',JSON.stringify({id:'synthetic-a',name:'Old',email:'synthetic-a@example.invalid',isLoggedIn:true}));localStorage.setItem('budget_planner_transactions_v1',JSON.stringify([{id:'cached-private',title:'Old cache'}]));}
   Object.defineProperty(navigator,'onLine',{get:()=>localStorage.demoOffline!=='yes'});
 },{id:typeof index==='number'?accounts[index]:index,cached});
 const p=await c.newPage();p.setDefaultTimeout(7500);
 p.on('pageerror',e=>{failed.push(e.message);console.log('page error',e.message.slice(0,120),e.stack?.split('\n').slice(1,3))});
 p.on('dialog',d=>d.accept());
 p.on('console',m=>{if(m.type()==='warning' && /sync|Firestore|SYNC|synchron/i.test(m.text()))console.log('warn',m.text().split('\n')[0].slice(0,150))});
 await p.goto(origin);
 return p;
};
const exact=(p,text)=>p.getByText(text,{exact:true}).filter({visible:true}).first();
const tap=(p,t)=>exact(p,t).click();
const dump=async p=>console.log((await p.locator('body').innerText()).slice(0,1150),await p.locator('button:visible').evaluateAll(bs=>bs.slice(0,28).map(b=>(b.getAttribute('title')||b.innerText).slice(0,44))));
const shots='node_modules/.cache/planer-audit/';
mkdirSync(shots,{recursive:true});
const shot=async(p,name)=>{
 await p.waitForTimeout(500);
 await p.screenshot({path:shots+name+'.png',animations:'disabled'});
};


const rawURL='http://127.0.0.1:18093/v1/projects/'+demo.projectId+'/databases/(default)/documents/households/demo-home';
const readDemo=async()=>{const r=await fetch(rawURL,{headers:{Authorization:'Bearer owner'},redirect:'error'});assert.ok(r.ok);return r.json()};
const baseline=await readDemo();
const dataKeys=['transactions','bills','limits','shopping_lists','shopping_items','notifications','mortgages','debts'];
const a=await pageFor(0);
await a.getByRole('status').filter({hasText:'Wczytuj'}).waitFor();
await a.waitForTimeout(800);
assert.equal(await a.locator('#global-quick-add-fab').count(),0);
assert.deepEqual(await readDemo(),baseline);
await a.getByRole('alert').filter({hasText:'Nie udało'}).waitFor({timeout:15000});
assert.equal(await a.locator('#global-quick-add-fab').count(),0);
assert.equal(await a.evaluate(keys=>keys.filter(k=>localStorage.getItem('budget_planner_'+k+'_v1')).length,dataKeys),0);
await a.getByRole('button',{name:'Ponów'}).click();
await a.getByRole('status').filter({hasText:'Wczytuj'}).waitFor();
await a.getByRole('alert').filter({hasText:'Nie udało'}).waitFor({timeout:15000});
assert.deepEqual(await readDemo(),baseline);
console.log('PASS denied read, retry, no editable dashboard/local finance writes/server writes');

const b=await pageFor(1);
await b.getByRole('status').filter({hasText:'Wczytuj'}).waitFor();
await b.waitForTimeout(800);
assert.equal(await b.locator('#global-quick-add-fab').count(),0);
assert.deepEqual(await readDemo(),baseline);
await b.locator('#global-quick-add-fab').waitFor({timeout:15000});
const counts=await b.evaluate(keys=>keys.map(k=>JSON.parse(localStorage.getItem('budget_planner_'+k+'_v1')||'[]').length),dataKeys);
assert.deepEqual(counts,[2,1,1,1,1,1,1,2]);
assert.deepEqual(await readDemo(),baseline);
console.log('PASS delayed fresh read, complete eight collections incl debt/mortgage, no automatic financial write');

const c=await pageFor(2);
await c.locator('#global-quick-add-fab').waitFor({timeout:15000});
assert.deepEqual(await c.evaluate(keys=>keys.map(k=>JSON.parse(localStorage.getItem('budget_planner_'+k+'_v1')||'[]').length),dataKeys),[0,0,0,0,0,0,0,0]);
console.log('PASS confirmed truly new account');
const d=await pageFor(3);
await d.getByRole('alert').filter({hasText:'Nie udało'}).waitFor({timeout:15000});
assert.equal(await d.locator('#global-quick-add-fab').count(),0);
console.log('PASS missing linked household fails closed');

const stale=await pageFor(1);
await stale.getByRole('status').filter({hasText:'Wczytuj'}).waitFor();
await stale.evaluate(()=>window.syntheticLogout());
await stale.waitForTimeout(2200);
assert.equal(await stale.locator('#global-quick-add-fab').count(),0);
assert.equal(await stale.evaluate(keys=>keys.filter(k=>localStorage.getItem('budget_planner_'+k+'_v1')).length,dataKeys),0);
assert.deepEqual(await readDemo(),baseline);
console.log('PASS stale account read after signout cannot hydrate/write');
const guest=await pageFor('guest');
await guest.getByText('Wypróbuj w trybie Gościa (Offline / Lokalnie)',{exact:true}).click();
await guest.locator('#global-quick-add-fab').waitFor();
assert.deepEqual(await readDemo(),baseline);
console.log('PASS guest UI without household writes');
const cached=await pageFor('guest',true);
await cached.getByText('Wypróbuj w trybie Gościa (Offline / Lokalnie)',{exact:true}).click();
await cached.getByRole('alert').filter({hasText:'zachowano kopię'}).waitFor();
assert.equal(await cached.locator('#global-quick-add-fab').count(),0);
assert.deepEqual(await cached.evaluate(()=>JSON.parse(localStorage.getItem('budget_planner_transactions_v1'))),[{id:'cached-private',title:'Old cache'}]);
console.log('PASS blocked guest protects previous account cache');

await b.locator('#global-quick-add-fab').click();
await b.getByPlaceholder('0.00',{exact:true}).filter({visible:true}).first().fill('19.90');
await b.getByPlaceholder('np. Zakupy w sklepie').fill('Hotfix synthetic entry');
await b.getByText('Zapisz',{exact:true}).filter({visible:true}).first().click();
let changed;
for(let i=0;i<60;i++){
  changed=await readDemo();
  if(changed.fields.transactions.arrayValue.values.some(v=>v.mapValue.fields.title.stringValue==='Hotfix synthetic entry'))break;
  await new Promise(r=>setTimeout(r,200));
}
assert.equal(changed.fields.transactions.arrayValue.values.length,3);
assert.equal(changed.fields.transactions.arrayValue.values.filter(v=>v.mapValue.fields.title.stringValue==='Hotfix synthetic entry').length,1);
for(const key of ['bills','budgetLimits','shoppingLists','shoppingItems','mortgages','debts']){
  assert.deepEqual(changed.fields[key],baseline.fields[key],key+' changed unexpectedly after a normal post-ready entry');
}
assert.equal(changed.fields.notifications.arrayValue.values.length,2);
assert.deepEqual(changed.fields.notifications.arrayValue.values[1],baseline.fields.notifications.arrayValue.values[0]);
assert.equal(changed.fields.notifications.arrayValue.values[0].mapValue.fields.type.stringValue,'transaction_added');
console.log('PASS normal post-ready transaction writes exactly once, expected notification only, and preserves six other sections');
assert.deepEqual(failed,[]);assert.deepEqual(blocked,[]);
} finally { await browser?.close();server?.closeAllConnections();server?.close();await demo.close(); }
