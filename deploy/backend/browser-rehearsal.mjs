// SPDX-License-Identifier: Apache-2.0
// Drives a real browser through sign-in, browsing, renewal and sign-out against
// the isolated rehearsal. Started by rehearse.sh.
// Usage: node browser-rehearsal.mjs ADDRESS SPKI_PIN
import {spawn} from "node:child_process";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";

const [address,pin]=process.argv.slice(2);
if(!/^[0-9.]+$/.test(address??"")||!/^[A-Za-z0-9+/]{43}=$/.test(pin??""))throw Error("usage: browser-rehearsal.mjs ADDRESS SPKI_PIN");
const origin="https://drive.fixture.test",app=origin+"/explorer.html",provider="https://id.fixture.test:8443";
const profile=await mkdtemp(join(tmpdir(),"drive-rehearsal-"));
// The pin admits only the throwaway certificate of this rehearsal.
const browser=spawn(process.env.GC_CHROME_BIN||"google-chrome",["--headless=new","--disable-gpu","--disable-dev-shm-usage","--disable-background-networking",
  "--no-proxy-server","--no-first-run","--no-default-browser-check","--disable-extensions","--remote-debugging-port=0","--user-data-dir="+profile,
  "--host-resolver-rules=MAP *.fixture.test "+address+", MAP * ~NOTFOUND, EXCLUDE 127.0.0.1","--ignore-certificate-errors-spki-list="+pin,"about:blank"],{stdio:"ignore"});
let failures=0,socket;
const check=(name,ok,detail="")=>{console.log((ok?"ok   ":"FAIL ")+"browser: "+name+(ok?"":" "+JSON.stringify(detail)));if(!ok)failures++;};
try{
  let page;
  for(let i=0;i<150&&!page;i++){
    if(browser.exitCode!==null)throw Error("browser exited");
    try{
      const port=Number((await readFile(join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0]);
      page=(await (await fetch("http://127.0.0.1:"+port+"/json/list")).json()).find(p=>p.type==="page");
    }catch{}
    await delay(100);
  }
  socket=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail;});
  let id=0;const pending=new Map(),problems=[];
  socket.onmessage=({data})=>{
    const m=JSON.parse(data);
    if(m.method==="Runtime.exceptionThrown")problems.push(m.params.exceptionDetails.exception?.description??m.params.exceptionDetails.text);
    const p=pending.get(m.id);if(!p)return;pending.delete(m.id);m.error?p.fail(Error(m.error.message)):p.ok(m.result);
  };
  const cdp=(method,params={})=>new Promise((ok,fail)=>{pending.set(++id,{ok,fail});socket.send(JSON.stringify({id,method,params}));});
  const evaluate=async expression=>{
    const r=await cdp("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);
    return r.result.value;
  };
  // Navigations destroy the evaluation context, so failures are retried until the deadline.
  const until=async(name,expression,seconds=20)=>{
    let last;
    for(const end=Date.now()+seconds*1000;Date.now()<end;await delay(100)){
      try{last=await evaluate(expression);if(last){check(name,true);return true;}}catch(error){last=error.message;}
    }
    let screen="";try{screen=await evaluate('location.href+" | "+(document.getElementById("graph-status")?.textContent??document.body.innerText).slice(0,200)');}catch{}
    check(name,false,[last,screen]);return false;
  };
  const text='document.getElementById("graph-status")?.textContent';
  const visible=element=>`(e=>!!e&&e.getClientRects().length>0)(document.getElementById("${element}"))`;
  const open=url=>cdp("Page.navigate",{url});
  const entries='[...document.querySelectorAll("#entries .drive-entry")].map(e=>e.firstChild.textContent)';
  const enter=name=>evaluate(`[...document.querySelectorAll("#entries .drive-entry-button")].find(b=>b.textContent===${JSON.stringify(name)}).click()`);
  const signIn=async(user,name)=>{
    await evaluate('document.getElementById("signin").click()');
    if(!await until(name+": provider page",`location.origin==="${provider}"&&!!document.querySelector('button[value="${user}"]')`))return;
    await evaluate(`document.querySelector('button[value="${user}"]').click()`);
  };
  await cdp("Page.enable");await cdp("Runtime.enable");

  await open(origin+"/");
  await until("start page offers sign-in",`location.href==="${app}"&&${visible("signin")}&&${text}==="Not signed in."`);
  check("test token form is hidden",!await evaluate(visible("connect-panel")));
  check("secure context",await evaluate("isSecureContext"));
  const policy=await evaluate(`fetch("${app}").then(r=>r.headers.get("content-security-policy"))`);
  check("policy names only this origin and the provider",policy?.includes("connect-src 'self' "+provider+";")&&policy.includes("frame-ancestors 'none'"),policy);
  check("other origins are blocked",await evaluate('fetch("https://other.fixture.test/").then(()=>false,()=>true)'));

  await signIn("","cancel");
  await until("cancelled sign-in is explained",`${text}?.includes("cancelled or refused")&&${visible("signin")}`);

  await signIn("norole","no role");
  await until("identity without a role sees no files",`${text}?.includes("access denied")&&(${entries}).length===0`);
  check("address holds no code",await evaluate("location.href")===app);
  await evaluate('document.getElementById("disconnect").click()');
  await until("sign-out returns to Drive",`location.href==="${app}"&&${visible("signin")}&&${text}==="Not signed in."`);

  // Observe the response address to replay it later.
  await cdp("Page.setLifecycleEventsEnabled",{enabled:true});
  let answer=null;
  const earlier=socket.onmessage;
  socket.onmessage=event=>{
    const m=JSON.parse(event.data);
    if(m.method==="Network.requestWillBeSent"&&m.params.request.url.startsWith(app+"?"))answer=m.params.request.url;
    earlier(event);
  };
  await cdp("Network.enable");
  await signIn("alice","alice");
  await until("alice sees her space",`(${entries}).includes("Fixture Alice")`);
  check("address holds no code",await evaluate("location.href")===app);
  check("nothing is stored in the browser",await evaluate('localStorage.length===0&&sessionStorage.length===0&&document.cookie===""'));
  check("history holds no code",!(await cdp("Page.getNavigationHistory")).entries.some(e=>e.url.startsWith(app+"?")));
  await enter("Fixture Alice");
  await until("alice opens her space",`(${entries}).includes("folder")`);
  await enter("folder");
  await until("alice sees the uploaded file",`(${entries}).includes("report.txt")`);

  // Access tokens of the fixture live 20 seconds: this needs at least two renewals.
  await delay(45000);
  await evaluate('document.getElementById("refresh-folder").click()');
  await delay(300);
  await until("session continues after renewal",`${text}==="1 entries"&&(${entries}).includes("report.txt")&&!${visible("signin")}`);

  check("sign-in response was observed",!!answer,answer);
  await open(answer??app);
  await until("replayed response is refused",`location.href==="${app}"&&${text}?.includes("not started here")&&${visible("signin")}`);

  await signIn("bob","bob");
  await until("bob sees his space",`(${entries}).includes("Fixture Bob")`);
  // The backend adds a virtual space that collects what others shared.
  const spaces=await evaluate(entries);
  check("bob sees no space of another user",spaces.every(name=>["Fixture Bob","Shares"].includes(name)),spaces);
  await evaluate('document.getElementById("disconnect").click()');
  await until("bob signs out",`${visible("signin")}&&${text}==="Not signed in."&&(${entries}).length===0`);
  check("no script errors",problems.length===0,problems);
}catch(error){check("completed",false,error.message);}
finally{
  socket?.close();
  if(browser.exitCode===null){const gone=new Promise(ok=>browser.once("exit",ok));browser.kill();await gone;}
  await rm(profile,{recursive:true,force:true,maxRetries:5});
}
if(failures){console.error("error: "+failures+" browser checks failed");process.exit(1);}
