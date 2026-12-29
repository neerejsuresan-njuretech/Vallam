// Drives the real screens in a browser. Needs Playwright ("npm i --no-save playwright" and a Chromium).
// Start an empty ERP first: PORT=8091 DATA=/tmp/erp-test SIGNUP=open npm start
// Then: node test/screens/sales.mjs (and buying, staff, books, access). CHROMIUM can name a browser to use.
import { chromium as pw } from 'playwright';
import { existsSync } from 'node:fs';
export const B = process.env.ERP_URL || 'http://localhost:8091';
export async function start({phone=false,dark=false,state}={}){
  const b=await pw.launch({...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),args:['--no-sandbox','--headless=new','--disable-gpu','--no-proxy-server'],headless:true});
  const c=await b.newContext({viewport:phone?{width:390,height:844}:{width:1360,height:860},deviceScaleFactor:1,hasTouch:phone,isMobile:phone,colorScheme:dark?'dark':'light',locale:'en-IN',timezoneId:'Asia/Kolkata',acceptDownloads:true,...(state&&existsSync(state)?{storageState:state}:{})});
  const g=await c.newPage(); g.errs=[]; g.on('pageerror',e=>g.errs.push('PAGE '+e.message+' '+(e.stack||'').split('\n').slice(1,4).join('|'))); g.on('console',m=>{ if(['error','warning'].includes(m.type())) g.errs.push('CON '+m.text()+' '+(m.location()?.url||'')); }); g.setDefaultTimeout(8000);
  g.idle=async()=>{ await g.waitForTimeout(60); await g.waitForFunction(()=>!document.querySelector('.load')&&!/^Loading…$/m.test(document.body.innerText),null,{timeout:8000}).catch(()=>g.errs.push('STILL LOADING '+g.url())); await g.waitForTimeout(40); };
  g.to=async(r)=>{ await g.goto(B+'/#/'+r); await g.idle(); };
  return {b,c,g};
}
export async function kit(name,{company,base=true}={}){
  const x=await start({}); const {b,c,g}=x; g.setDefaultTimeout(4000);
  const T={...x,fails:0};
  T.api=(p,body)=>g.evaluate(async([p,body])=>{const r=await fetch('/api/'+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw new Error(d.error);return d;},[p,body]);
  await g.goto(B); await g.waitForTimeout(300);
  await T.api('auth/register',{email:`asha-${Date.now().toString(36)}${Math.random().toString(36).slice(2,6)}@example.com`,name:'Asha Menon',password:'tall green coconut'}); // a new owner each time
  if(company){ T.cid=(await T.api('auth/createCompany',{company:{name:company,address:'1 Test Road',gstin:'32AAAAA0000A1ZB'}})).id; await g.evaluate(id=>localStorage.setItem('erp-company',id),T.cid); }
  T.op=(op,args={})=>T.api('op',{company:T.cid,op,args});
  if(company&&base){ T.cust=(await T.op('parties.save',{name:'Ravi Stores',is_customer:1,gstin:'32BBBBB1111B1ZB'.slice(0,14)+'X',terms_days:15}).catch(()=>T.op('parties.save',{name:'Ravi Stores',is_customer:1,state:'32',terms_days:15}))).id; T.supp=(await T.op('parties.save',{name:'Metal Works',is_supplier:1,state:'33',terms_days:30})).id;
    T.wh=(await T.op('lists')).warehouses[0].id; T.chair=(await T.op('items.save',{name:'Steel chair',sku:'CH1',kind:'stock',unit:'NOS',hsn:'9401',gst:1800,sale_price:100000,buy_price:60000,reorder_level:5000})).id; T.fit=(await T.op('items.save',{name:'Fitting',sku:'FT1',kind:'service',unit:'NOS',hsn:'9987',gst:1800,sale_price:20000})).id;
    await T.op('stock.entry',{type:'opening',warehouse_id:T.wh,date:(await T.op('session')).fy,lines:[{item_id:T.chair,qty:20000,rate:60000}]}); T.acc=Object.fromEntries((await T.op('lists')).accounts.map(a=>[a.name,a.id])); }
  if(company){ await g.reload(); await g.waitForSelector('.shell'); await g.idle(); }
  g.errs.length=0;
  T.S=async(n,f)=>{ try{ await f(); console.log('ok  ',n);}catch(e){ T.fails++; const t=(await g.locator('.toast,.note.bad').allInnerTexts().catch(()=>[])).join(' / '); console.log('FAIL',n,'::',String(e.message).split('\n').slice(0,2).join(' '),t&&('['+t+']')); await g.screenshot({path:`/tmp/fail-${name}-${n.replace(/\W+/g,'-')}.png`}); await g.keyboard.press('Escape').catch(()=>{}); await g.keyboard.press('Escape').catch(()=>{}); } if(g.errs.length)console.log('   errs',g.errs.splice(0).join(' | ').slice(0,500)); };
  const scope=()=>g.locator('.modal').count().then(n=>n?g.locator('.modal').last():g.locator('main').first());
  T.L=async(t)=>(await scope()).getByLabel(t,{exact:true}).first();
  T.fill=async(t,v)=>{ await (await T.L(t)).fill(String(v)); };
  T.combo=async(t,v)=>{ const i=await T.L(t); await i.click(); await i.fill(v); await g.locator('.combo .drop button[role=option]').first().click(); };
  T.sel=async(t,o)=>(await T.L(t)).selectOption(typeof o==='string'?{label:o}:o);
  T.chk=async(t,on=true)=>(await T.L(t)).setChecked(on);
  T.btn=async(t)=>{ await (await scope()).getByRole('button',{name:t,exact:true}).first().click(); await g.idle(); };
  T.lnk=async(t)=>{ await (await scope()).getByRole('link',{name:t,exact:true}).first().click(); await g.idle(); };
  T.menu=async(t)=>{ await g.locator('.head .menu button.ic').click(); await g.locator('.pop').getByText(t,{exact:true}).click(); await g.idle(); };
  T.has=async(t)=>{ const l=g.locator('body').getByText(t).first(); await l.waitFor(); };
  T.h1=()=>g.locator('h1').first().innerText(); T.id=()=>+g.url().split('/').pop().split('?')[0];
  T.eq=(a,b,m='')=>{ if(JSON.stringify(a)!==JSON.stringify(b)) throw new Error(`${m} expected ${JSON.stringify(b)} got ${JSON.stringify(a)}`); };
  T.sound=async()=>{ const r=await T.op('books.check'); if(!r.ok) throw new Error('BOOKS '+JSON.stringify(r.checks.filter(x=>!x.ok))); };
  T.end=async()=>{ await T.S('books agree at the end',T.sound); console.log(name,T.fails?`${T.fails} FAILED`:'all passed'); await b.close(); if (T.fails) process.exitCode = 1; };
  return T;
}
