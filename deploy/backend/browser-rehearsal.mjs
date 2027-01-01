// SPDX-License-Identifier: Apache-2.0
// Drives a real browser through sign-in, browsing, changes, renewal and sign-out against
// the isolated rehearsal. Started by rehearse.sh.
// With "recovered" it only checks that the uploaded file is still intact.
// Usage: node browser-rehearsal.mjs ADDRESS SPKI_PIN [recovered]
import {execFile,spawn,spawnSync} from "node:child_process";
import {promisify} from "node:util";
import {mkdir,mkdtemp,readdir,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";

const [address,pin,phase]=process.argv.slice(2);
if(!/^[0-9.]+$/.test(address??"")||!/^[A-Za-z0-9+/]{43}=$/.test(pin??"")||![undefined,"recovered"].includes(phase))throw Error("usage: browser-rehearsal.mjs ADDRESS SPKI_PIN [recovered]");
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
  const entries='[...document.querySelectorAll("#entries .drive-entry")].map(e=>e.querySelector(".drive-name").textContent)';
  const title='document.getElementById("files-title").textContent';
  const enter=name=>evaluate(`[...document.querySelectorAll("#entries button.drive-open")].find(b=>b.querySelector(".drive-name").textContent===${JSON.stringify(name)}).click()`);
  // The dashboard comes first. Most of what follows is about the files.
  const toFiles=async name=>{if(await until(name+": the dashboard",`${visible("dash")}&&${ready}`))await click("go-home");};
  // The trash is a page of the settings; leaving them shows the files again.
  const binEmpty='document.querySelector(".drive-bin .drive-empty")!==null',inTrash=(n,more="true")=>`document.getElementById("trash-count")?.textContent.startsWith("${n} item")&&${ready}&&(${more})`;
  const openTrash=async()=>{if(!await evaluate(visible("settings")))await click("settings-open");await click("settings-go-trash");await until("the trash is read",`(document.getElementById("trash-count")!==null||${binEmpty})&&${ready}`);};
  const goBack=async()=>{const left=await evaluate(visible("settings"));await click(left?"settings-open":"back");if(left){await delay(150);await until("the files again",`${ready}&&!${visible("settings")}`);}};
  const signIn=async(user,name)=>{
    await evaluate('document.getElementById("signin").click()');
    if(!await until(name+": provider page",`location.origin==="${provider}"&&!!document.querySelector('button[value="${user}"]')`))return;
    await evaluate(`document.querySelector('button[value="${user}"]').click()`);
  };
  const ready='document.getElementById("file-panel").getAttribute("aria-busy")==="false"&&!document.getElementById("spaces").disabled';
  // Synthetic content which any run of this script can recalculate.
  const size=8*1024*1024+3,content='Uint8Array.from({length:SIZE},(_,i)=>(i*31+(i>>8))&255)';
  const digestOf=length=>createHash("sha256").update(Uint8Array.from({length},(_,i)=>(i*31+(i>>8))&255)).digest("hex");
  // Drive looks once a minute if the open folder changed, and takes no clicks while it reads it again.
  const manage=async(name,button)=>{
    // A page that still moves closes a menu at once, as it should. Nobody clicks that fast.
    await evaluate(`(async()=>{let last=null;for(let n=0,still=0;n<120&&still<4;n++){await new Promise(requestAnimationFrame);const now=[scrollY,document.getElementById("file-panel").scrollTop,document.getElementById("entries").offsetHeight].join();still=now===last?still+1:0;last=now;}})()`);
    for(let n=0;n<50&&!await evaluate(`!(${`document.getElementById("file-panel").getAttribute("aria-busy")==="true"`})&&!![...document.querySelectorAll("#entries .drive-manage")].find(b=>b.getAttribute("aria-label")===${JSON.stringify("Actions for "+name)}&&!b.disabled)`);n++)await delay(100);
    await evaluate(`[...document.querySelectorAll("#entries .drive-manage")].find(b=>b.getAttribute("aria-label")===${JSON.stringify("Actions for "+name)}).click()`);
    const seen=await evaluate(`JSON.stringify([document.getElementById("item-menu").matches(":popover-open"),document.querySelector('#item-menu [data-act="${button}"]').hidden,document.getElementById("file-panel").getAttribute("aria-busy"),document.getElementById("upload-panel").hidden])`);
    if(!seen.startsWith("[true,false"))console.log("note: the menu of "+name+" for "+button+": "+seen);
    await evaluate(`document.querySelector('#item-menu [data-act="${button}"]').click()`);
  };
  const rename=async(name,next)=>{await manage(name,"rename");await evaluate(`document.getElementById("rename-name").value=${JSON.stringify(next)};document.getElementById("rename-form").requestSubmit()`);};
  const restore=name=>evaluate(`[...document.querySelectorAll("#trash-entries button")].find(b=>b.getAttribute("aria-label")===${JSON.stringify("Bring back "+name)}).click()`);
  const says=(message,more="true")=>`${text}===${JSON.stringify(message)}&&${ready}&&(${more})`;
  const upload=(name,length)=>evaluate(`(()=>{const d=new DataTransfer();d.items.add(new File([${content.replace("SIZE",length)}],${JSON.stringify(name)}));
    document.getElementById("upload-file").files=d.files;document.getElementById("upload-file").dispatchEvent(new Event("change"));})()`);
  // There is no Refresh button: Drive looks by itself when somebody comes back to the page.
  const comeBack=()=>evaluate('dispatchEvent(new Event("focus"))');
  const click=element=>evaluate(`document.getElementById("${element}").click()`);
  const speed=(uploadThroughput)=>cdp("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput});
  const folderName="From the browser",fileName="R\u00e9sum\u00e9.bin";
  // Only a mark that this tab was signed in, no token and no name; and which steps of the
  // guide and which tips an account saw, without naming the account.
  const stored='Object.entries(localStorage).every(([k,v])=>/^drive-first-(guide|tips)-[0-9a-f]{12}$/.test(k)&&/^[a-z0-9 ]*$/.test(v)||k==="drive-opened"&&/^[{}0-9a-f$!:",-]*$/.test(v))&&document.cookie===""&&JSON.stringify({...sessionStorage})===\'{"drive-returning":"1"}\'';
  // Earlier versions of a file: what the dialog lists, and a new version of a file.
  const versions=async(name,sizes)=>{await manage(name,"versions");await until("versions of "+name,`document.getElementById("versions-dialog").open&&!document.getElementById("versions-dialog").hasAttribute("aria-busy")&&[...document.querySelectorAll("#versions-list .drive-quiet")].map(e=>e.textContent).join()==="Present version · "+${JSON.stringify(sizes)}`);};
  const versionPress=(n,what)=>evaluate(`document.querySelectorAll("#versions-list li")[${n}].querySelector('button[aria-label^="${what}"]').click()`);
  const versionSays=start=>`document.getElementById("versions-status").textContent.startsWith(${JSON.stringify(start)})&&!document.getElementById("versions-dialog").hasAttribute("aria-busy")`;
  const versionsDone=async()=>{await evaluate('document.querySelector("#versions-dialog [data-close]").click()');await delay(300);await until("versions are closed",`!document.getElementById("versions-dialog").open&&${ready}`);};
  const replaceWith=async(name,length)=>{
    await evaluate('void(document.getElementById("replace-file").click=()=>{})');await manage(name,"replace");
    await evaluate(`(()=>{const d=new DataTransfer();d.items.add(new File([${content.replace("SIZE",length)}],"other name"+${JSON.stringify(name)}.slice(${JSON.stringify(name)}.lastIndexOf("."))));const i=document.getElementById("replace-file");i.files=d.files;i.dispatchEvent(new Event("change"));})()`);
  };
  const downloadAndCompare=async label=>{
    await enter(fileName);
    await click("download-plain");
    await until(label+": download has the uploaded content",`document.getElementById("download-digest").textContent==="${digestOf(size)}"&&${text}?.startsWith("Downloaded ")`);
    await click("download-clear");
  };
  await cdp("Page.enable");await cdp("Runtime.enable");
  await cdp("Browser.setDownloadBehavior",{behavior:"deny"});

  if(phase==="recovered"){
    await open(origin+"/");
    await until("start page offers sign-in",visible("signin"));
    await signIn("alice","alice");await toFiles("alice");
    await until("the created folder is still there",`(${entries}).includes("${folderName}")&&${ready}`);
    await until("a new browser shows the guide",'document.getElementById("guide").open');await click("guide-skip");await delay(700);await click("tip-off");
    await enter(folderName);
    await until("the uploaded file is still there",`(${entries}).join()==="${fileName}"&&${ready}`);
    await downloadAndCompare("recovered");
    // The page asked for these addresses itself.
    const lastId=pattern=>evaluate(`performance.getEntriesByType("resource").map(e=>${pattern}.exec(decodeURIComponent(e.name))?.[1]).filter(Boolean).at(-1)`);
    const fileId=await lastId("/\\/dav\\/spaces\\/([0-9a-f-]{36}\\$[0-9a-f-]{36}![0-9a-f-]{36})$/");
    // The other one was deleted by age. This one is what the restore replaced.
    await versions(fileName,"8.4 MB,6 KB");
    await versionPress(1,"Download");await until("an earlier version is still there",versionSays("Downloaded: "));await versionsDone();
    await openTrash();
    await until("the trash is still there",inTrash(2));
    await restore("Case");
    await until("a deleted folder can still be restored",says("Restored: Case"));
    await goBack();
    await until("the restored folder is listed",`(${entries}).includes("Case")&&${ready}`);
    await enter("Case");
    await until("the restored folder has its content",`document.getElementById("files-title").textContent==="Case"&&(${entries}).join()==="Final é.txt"&&${ready}`);
    const folderId=await lastId("/\\/items\\/([0-9a-f-]{36}\\$[0-9a-f-]{36}![0-9a-f-]{36})\\/children/");
    await goBack();await until("the folder of the link is listed",`(${entries}).includes("Case")&&${ready}`);
    await rename("Case","Case renamed");await until("it has another name",`(${entries}).includes("Case renamed")&&${ready}`);
    // A link opens a new page, which goes to the sign-in page and back by itself.
    const follow=async(name,path)=>{await open(origin+path);await until(name+": provider page",`location.origin==="${provider}"&&!!document.querySelector('button[value="alice"]')`);await evaluate(`document.querySelector('button[value="alice"]').click()`);};
    const clean=`location.href==="${app}"&&sessionStorage.length===1`;
    await follow("link to a renamed folder","/f/"+folderId);
    await until("a link opens a folder which has another name now",`${title}==="Case renamed"&&(${entries}).join()==="Final é.txt"&&${ready}&&${clean}`);
    await follow("link to a file","/f/"+fileId.replace("!","%21"));
    await until("a link opens the folder of a file, and the file",`${title}==="${folderName}"&&(${entries}).includes("${fileName}")&&${visible("download-panel")}&&document.getElementById("download-name").textContent==="${fileName}"&&${clean}`);
    await follow("link to nothing","/f/"+fileId.slice(0,-12)+"000000000000");
    await until("a link to nothing is explained",`${text}?.startsWith("This link leads to something")&&${ready}&&${clean}`);
    await follow("link to another space","/f/"+fileId.replace(/\$.{36}/,"$$00000000-0000-4000-8000-000000000000"));
    await until("a link to a space of somebody else is explained",`${text}?.startsWith("This link leads to something")&&${ready}&&${clean}`);
    check("an address that is no link is not found",await evaluate('fetch("/f/not-an-id").then(r=>r.status===404&&!r.redirected)'));
  }else{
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
  let asked=null,bearer=null,aliceId=null;
  const earlier=socket.onmessage;
  socket.onmessage=event=>{
    const m=JSON.parse(event.data);
    if(m.method==="Network.requestWillBeSent"&&m.params.request.url.startsWith(app+"?"))answer=m.params.request.url;
    // Kept in this process only: the address of a preview, and who asks at the moment.
    if(m.method==="Network.requestWillBeSent"){
      const {url,headers}=m.params.request;
      if(url.includes("preview=1"))asked=url;
      if(headers.Authorization)bearer=headers.Authorization;
    }
    earlier(event);
  };
  // Without copies of the content, which would fill the memory of the browser.
  await cdp("Network.enable",{maxPostDataSize:0,maxTotalBufferSize:1000000,maxResourceBufferSize:1000000});
  await signIn("alice","alice");await toFiles("alice");
  await until("alice opens her files at once",`${title}==="My files"&&(${entries}).includes("folder")&&${ready}`);
  check("address holds no code",await evaluate("location.href")===app);
  check("nothing is stored in the browser",await evaluate(stored+"&&localStorage.length===0"));
  const atStep=n=>`document.getElementById("guide").open&&document.getElementById("guide").dataset.at==="${n}"`;
  await until("the setup guide opens by itself",atStep(1));
  await click("guide-next");await until("the second step",atStep(2));await click("guide-next");await until("the third step",atStep(3));
  // Interrupted: the guide goes on where it was.
  await evaluate("location.reload()");
  await until("after a reload the provider is asked",`location.origin==="${provider}"&&!!document.querySelector('button[value="alice"]')`);await evaluate(`document.querySelector('button[value="alice"]').click()`);await toFiles("alice after a reload");
  await until("the guide goes on at the third step",`${title}==="My files"&&${ready}&&${atStep(3)}`);
  await click("guide-next");await until("the last step",atStep(4));await click("guide-next");await until("the guide is finished",'!document.getElementById("guide").open');
  await until("the first tip is at New",'document.getElementById("tip").matches(":popover-open")&&document.getElementById("new-button").getAttribute("aria-describedby")==="tip-text"');
  await click("tip-off");await delay(800);check("no more tips",!await evaluate('document.getElementById("tip").matches(":popover-open")'));
  check("what was seen does not name the account",await evaluate(stored+"&&localStorage.length===2"));
  check("history holds no code",!(await cdp("Page.getNavigationHistory")).entries.some(e=>e.url.startsWith(app+"?")));
  check("the used space is shown",await evaluate(`/ of 300 MB used$/.test(document.querySelector(".drive-side .drive-quota p").textContent)&&${visible("go-home")}&&${visible("settings-open")}&&${visible("go-dash")}`),await evaluate('document.querySelector(".drive-side .drive-quota").textContent'));
  await enter("folder");
  await until("alice sees the uploaded file",`(${entries}).includes("report.txt")`);

  // Access tokens of the fixture live 20 seconds: this needs at least two renewals.
  await delay(45000);
  await comeBack();
  await delay(1500);
  await until("session continues after renewal",`${text}==="1 item in folder"&&(${entries}).includes("report.txt")&&!${visible("signin")}`);

  await evaluate("history.back()");
  await until("the Back button of the browser opens the folder before",`${title}==="My files"&&(${entries}).includes("folder")&&${ready}`);
  // The look of a folder and the pinned folders are kept on the server.
  const lookOf=(name,root="entries")=>`[...document.querySelectorAll("#${root} button")].find(b=>b.querySelector(".drive-name,strong")?.textContent===${JSON.stringify(name)})?.querySelector(".drive-icon")?.dataset.look`;
  const setLook=async(name,color,sign)=>{await manage(name,"color");await until("the look of "+name,'document.getElementById("look-dialog").open');await evaluate(`document.querySelector('#look-colors input[value="${color}"]').click();document.querySelector('#look-signs input[value="${sign}"]').click()`);await click("look-save");await until("it is saved",says("Saved: the look of "+name));await delay(200);};
  await setLook("folder","violet","plane");await click("go-recent");await until("elsewhere",`${title}==="Recent"&&${ready}`);await click("go-home");await until("the look comes from the server",`${lookOf("folder")}==="violet"&&${ready}`);
  await manage("folder","pin");await until("pinned",says("On your dashboard: folder"));await click("go-dash");await until("it is on the dashboard, with its look",`${lookOf("folder","dash")}==="violet"&&${ready}`);
  await evaluate('document.querySelector(".drive-pin").click()');await until("it opens from there",`${title}==="folder"&&document.querySelectorAll("#folder-crumbs li").length===2&&${ready}`);await click("go-home");await until("the files after that",`${title}==="My files"&&${ready}`);
  await manage("folder","pin");await until("not pinned any more",says("Off your dashboard: folder"));await manage("folder","color");await click("look-plain");await until("plain again",`${says("Saved: the look of folder")}&&!${lookOf("folder")}`);await delay(200);
  // A photo of her own: cut in the browser, and drawn anew by the server.
  const photoOf=(path,options="{}")=>evaluate(`fetch("/graph/v1.0/${path}/photo/$value",Object.assign({headers:{Authorization:${JSON.stringify(bearer)}}},${options})).then(async r=>[r.status,r.headers.get("content-type"),(await r.arrayBuffer()).byteLength>0])`);
  await click("settings-open");await click("settings-go-profile");await until("the profile",`document.querySelector('[data-value="letters"][aria-checked="true"]')!==null`);
  await evaluate('(async()=>{const c=document.createElement("canvas");c.width=400;c.height=300;c.getContext("2d").fillRect(0,0,200,300);const b=await new Promise(r=>c.toBlob(r,"image/png")),d=new DataTransfer(),i=document.querySelector("#settings-body input[type=file]");d.items.add(new File([b],"me.png",{type:"image/png"}));i.files=d.files;i.dispatchEvent(new Event("change"));})()');
  await until("the photo can be cut",'document.getElementById("photo-dialog").open');await delay(300);await evaluate('document.querySelector("#photo-form [type=submit]").click()');await until("the photo is at the top",'document.querySelector("#account img")!==null&&document.querySelector(\'[data-value="own"][aria-checked="true"]\')!==null');
  aliceId=await evaluate(`fetch("/graph/v1.0/me",{headers:{Authorization:${JSON.stringify(bearer)}}}).then(r=>r.json()).then(u=>u.id)`);
  check("the server has the photo",JSON.stringify(await photoOf("me"))==='[200,"image/jpeg",true]');
  check("something that is no picture is refused",(await photoOf("me",'{method:"PUT",body:"no picture"}'))[0]===400);check("a photo that is too large is refused",[413,null].includes(await photoOf("me",'{method:"PUT",body:new Uint8Array(1100000)}').then(r=>r[0],()=>null)));
  check("the photo is still the one from before",(await photoOf("me"))[0]===200);
  await click("settings-open");await delay(200);await click("go-home");await until("the files after the photo",`${title}==="My files"&&${ready}`);
  await enter("folder");
  await until("the folder is open again",`(${entries}).join()==="report.txt"&&${ready}`);

  // Changes: always new items, never replacements.
  await goBack();
  await until("alice can create folders and upload",`(${entries}).includes("folder")&&${visible("new-button")}&&${ready}`);
  const create=name=>evaluate(`document.getElementById("new-folder-name").value=${JSON.stringify(name)};document.getElementById("folder-create-form").requestSubmit()`);
  await create(folderName);
  await until("folder is created",`${text}==="Folder created: ${folderName}"&&(${entries}).includes("${folderName}")&&${ready}`);
  await create(folderName);
  await until("existing folder name is refused",`${text}?.includes("already listed")&&${visible("folder-error")}&&${ready}`);
  await evaluate('document.getElementById("folder-dialog").close()');
  await enter(folderName);
  await until("the new folder is empty",`document.getElementById("files-title").textContent==="${folderName}"&&(${entries}).length===0&&${ready}`);

  const partial='(p=>!p.hidden&&p.value>0&&p.value<p.max)(document.getElementById("upload-progress"))';
  await speed(6*1024*1024);
  // The server gets the request that starts an upload, but its answer is lost.
  let dropped=0;const before=socket.onmessage;
  socket.onmessage=event=>{
    const m=JSON.parse(event.data);
    if(m.method==="Fetch.requestPaused"){
      const {requestId,request}=m.params;
      if(request.method==="POST"&&m.params.responseStatusCode===200&&dropped<2){dropped++;cdp("Fetch.failRequest",{requestId,errorReason:"ConnectionReset"});}else cdp("Fetch.continueRequest",{requestId});
    }
    before(event);
  };
  await cdp("Fetch.enable",{patterns:[{urlPattern:"*createUploadSession",requestStage:"Response"}]});
  await upload("started again.txt",700);
  await until("an upload whose start got lost is started again by itself",says("Uploaded and verified: started again.txt",`(${entries}).filter(n=>n==="started again.txt").length===1`),40);
  check("two answers were lost",dropped===2,dropped);
  await cdp("Fetch.disable");socket.onmessage=before;
  await manage("started again.txt","delete");await until("it is moved away again",says("Moved to trash: started again.txt"));
  await openTrash();await until("it is in the trash alone",inTrash(1));
  await evaluate(`document.querySelector('#trash-entries button[aria-label^="Delete forever"]').click()`);await click("trash-purge");await until("and gone for good",says("Deleted forever: started again.txt",binEmpty));
  await goBack();await until("the folder is open again",`${title}==="${folderName}"&&${ready}`);
  await upload("cancelled.bin",size);
  await until("upload reports progress",partial);
  await click("upload-pause");
  await until("upload pauses",`${visible("upload-cancel")}&&!document.getElementById("upload-cancel").disabled`);
  check("folders stay locked while an upload is open",await evaluate('document.getElementById("spaces").disabled'));
  await click("upload-cancel");
  await until("cancelled upload leaves nothing",`${text}==="Upload cancelled."&&(${entries}).length===0&&${ready}`);

  // As a system with decomposed file names would hand it over.
  await upload(fileName.normalize("NFD"),size);
  await until("second upload reports progress",partial);
  await click("upload-pause");
  await until("second upload pauses",`${visible("upload-resume")}&&!document.getElementById("upload-resume").disabled`);
  await speed(-1);
  await click("upload-resume");
  await until("resumed upload is stored and verified",`${text}==="Uploaded and verified: ${fileName}"&&(${entries}).join()==="${fileName}"&&${ready}`,40);
  // A name that exists already. First with the choice to leave such a file out.
  const setting=async(name,value)=>{
    await click("settings-open");await until("the settings are open",visible("settings"));await click("settings-go-files");
    await evaluate(`(()=>{const e=document.querySelector('[data-row="${name}"] :is(select,input)');if(e.type==="checkbox")e.click();else{e.value="${value}";e.dispatchEvent(new Event("change",{bubbles:true}));}})()`);
    await click("settings-open");await until("the settings are closed",`!${visible("settings")}`);await delay(200);
  };
  await setting("same","skip");await upload(fileName,10);
  await until("a file whose name exists is left out",`${text}==="Left out: this name is already there."&&(${entries}).join()==="${fileName}"&&${ready}`);
  await setting("same","both");await upload(fileName,10);const second=fileName.replace(".bin"," (2).bin");
  await until("both files are kept",`${text}===${JSON.stringify("Uploaded and verified as “"+second+"”.")}&&(${entries}).length===2&&(${entries}).includes(${JSON.stringify(second)})&&${ready}`,40);
  await setting("same","version");await upload(second,10);await until("the same content is not sent again",`${text}===${JSON.stringify("Already there, with the same content: "+second)}&&(${entries}).length===2&&${ready}`,40);
  await upload(second,20);await until("other content becomes a new version",`${text}===${JSON.stringify("New version uploaded: "+second+". The earlier one is kept.")}&&(${entries}).length===2&&${ready}`,40);
  check("usual settings leave nothing in the browser",await evaluate('localStorage.getItem("drive-settings")===null'));
  await setting("ask");await manage(second,"delete");await until("it asks before the trash",`document.getElementById("trash-ask").open&&document.getElementById("ask-title").textContent===${JSON.stringify("Move “"+second+"” to the trash?")}`);await evaluate('document.getElementById("trash-ask").close()');await delay(300);check("nothing was moved",(await evaluate(entries)).length===2);
  await manage(second,"delete");await until("asked again",'document.getElementById("trash-ask").open');await click("ask-run");await until("moved after the yes",says("Moved to trash: "+second));await setting("ask");
  await openTrash();await until("the second file is in the trash",`document.querySelectorAll("#trash-entries .drive-entry").length>=1&&${ready}`);await evaluate(`document.querySelector('#trash-entries button[aria-label=${JSON.stringify("Delete forever: "+second)}]').click()`);await click("trash-purge");await until("the second file is gone",says("Deleted forever: "+second));
  await goBack();await until("back at the file",`(${entries}).join()==="${fileName}"&&${ready}`);
  await downloadAndCompare("alice");
  // Several files at once, in a folder of their own.
  const parts=list=>list.map(([name,length])=>`d.items.add(new File([${content.replace("SIZE",length)}],${JSON.stringify(name)}));`).join("");
  const uploadAll=list=>evaluate(`(()=>{const d=new DataTransfer();${parts(list)}
    document.getElementById("upload-file").files=d.files;document.getElementById("upload-file").dispatchEvent(new Event("change"));})()`);
  const queue='[...document.querySelectorAll("#upload-list li")].map(e=>e.dataset.state).join()';
  const atRoot=`document.getElementById("back").disabled&&${ready}`;
  await goBack();
  await until("the space is open",atRoot);
  await create("Many");
  await until("a folder for several files",says("Folder created: Many"));
  await enter("Many");
  await until("it is open",`document.getElementById("files-title").textContent==="Many"&&${ready}`);
  await uploadAll([["one.txt",10],["two.txt",20],["one.txt",30],["empty.txt",0],["three.bin",2*1024*1024+5]]);
  await until("a refused file does not stop the others",says("4 of 5 files uploaded and verified. The upload list shows what happened to the others.",`${queue}==="done,done,done,failed,done"&&document.querySelectorAll("#upload-list li")[2].lastChild.textContent==="Added as a new version"&&(${entries}).length===3`),40);
  await speed(1.5*1024*1024);
  await uploadAll([["four.bin",4*1024*1024],["five.txt",50],["six.txt",60]]);
  await until("the second batch is running",'document.getElementById("upload-progress").value>0');
  await click("upload-pause");
  await until("a batch pauses",`!document.getElementById("upload-resume").hidden&&!document.getElementById("upload-resume").disabled&&${queue}==="held,waiting,waiting"`);
  check("the folder stays locked while files wait",await evaluate('document.getElementById("spaces").disabled&&document.getElementById("new-button").disabled'));
  await speed(-1);
  await click("upload-resume");
  await until("a resumed batch finishes",says("3 files uploaded and verified.",`(${entries}).length===6`),40);
  await evaluate(`(()=>{const d=new DataTransfer();${parts([["dropped 1.txt",11],["dropped 2.txt",12]])}
    const e=new DragEvent("drop",{dataTransfer:d,bubbles:true,cancelable:true});document.getElementById("entries").dispatchEvent(e);window.__prevented=e.defaultPrevented;})()`);
  await until("dropped files are uploaded",says("2 files uploaded and verified.",`(${entries}).length===8&&window.__prevented`),40);
  // A file that does not fit in memory at once, with the connection cut twice.
  const large=100*1024*1024+7,online=on=>cdp("Network.emulateNetworkConditions",{offline:!on,latency:0,downloadThroughput:on?60*1024*1024:0,uploadThroughput:on?60*1024*1024:0});
  await evaluate(`(()=>{const block=Uint8Array.from({length:1048573},(_,i)=>(i*131+(i>>7))&255);
    window.__large=n=>new Blob([...Array(Math.floor(n/block.length)).fill(block),block.subarray(0,n%block.length)]);
    window.__send=(name,n)=>{const d=new DataTransfer();d.items.add(new File([__large(n)],name));document.getElementById("upload-file").files=d.files;document.getElementById("upload-file").dispatchEvent(new Event("change"));};})()`);
  await online(true);
  await evaluate(`__send("Large.mp4",${large})`);
  await until("a large upload is running",'document.getElementById("upload-progress").value>20000000',40);
  await online(false);
  await until("a lost connection is noticed",`${text}?.startsWith("Connection lost. Trying again")`,40);
  check("nothing has to be tapped",await evaluate('document.getElementById("upload-resume").hidden&&!document.getElementById("upload-pause").hidden'));
  await delay(1500);await online(true);
  await until("a large upload goes on by itself",says("Uploaded and verified: Large.mp4",`(${entries}).length===9`),90);
  await evaluate('(()=>{const make=URL.createObjectURL;URL.createObjectURL=blob=>{window.__saved=blob;return make.call(URL,blob);};})()');
  await cdp("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:12*1024*1024,uploadThroughput:-1});
  await enter("Large.mp4");
  await click("download-plain");
  await until("a large download is running",`/^Downloading… [2-9][0-9]%/.test(${text})`,40);
  check("a large download can be cancelled",await evaluate(visible("download-cancel")));
  // A running download is not cut by the simulated outage above.
  const cut=promisify(execFile)("docker",["restart","--time","0",process.env.DRIVE_WEB_CONTAINER]);
  await until("a lost download is noticed",`${text}?.startsWith("Connection lost at")`,40);
  await cut;
  await until("a large download goes on by itself",`${text}?.startsWith("Downloaded 105 MB")`,90);
  await cdp("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  check("the large file came back unchanged",await evaluate(`(async()=>{const a=__saved,b=__large(${large});if(a.size!==b.size)return false;
    for(let i=0;i<a.size;i+=16777216){const [x,y]=await Promise.all([a,b].map(f=>f.slice(i,i+16777216).arrayBuffer().then(v=>crypto.subtle.digest("SHA-256",v))));if(new Uint8Array(x).join()!==new Uint8Array(y).join())return false;}return true;})()`));
  await evaluate('delete window.__saved;document.getElementById("download-clear").click()');
  await evaluate('__send("Too much.mp4",400000000)');
  await until("a file beyond the space limit is refused",`${text}==="There is not enough space left."&&${ready}&&(${entries}).length===9`);
  // Content that the page shows by itself.
  await evaluate(`(async()=>{const c=document.createElement("canvas");c.width=40;c.height=30;const b=await new Promise(r=>c.toBlob(r,"image/png"));
    const d=new DataTransfer();d.items.add(new File([b],"Photo.png"));d.items.add(new File(["<b>Milk</b> and bread"],"List.txt"));
    document.getElementById("upload-file").files=d.files;document.getElementById("upload-file").dispatchEvent(new Event("change"));})()`);
  await until("a photo and a text are uploaded",says("2 files uploaded and verified."),40);
  // The server makes a small preview, which shows up in the list and in the tiles.
  const small='document.querySelector("#entries .drive-icon img")?.naturalWidth';
  const look=()=>evaluate(`[...document.querySelectorAll("#entries .drive-entry")].find(e=>e.querySelector(".drive-name").textContent==="Photo.png").scrollIntoView({block:"center"})`);
  await delay(500);
  check("what is not on the screen is not loaded",await evaluate('document.querySelectorAll("#entries .drive-icon img").length')===0);
  await look();
  await until("the list shows a small preview",`${small}===128`);
  await click("view-toggle");await look();
  await until("tiles show a larger preview",`${small}===448`);
  await click("view-toggle");
  await until("the list is back",`document.getElementById("entries").dataset.view==="list"&&${ready}`);
  // Stars are kept on the server, for this person.
  await manage("Photo.png","star");
  await until("a photo is starred",says("Starred: Photo.png",'document.querySelectorAll("#entries .drive-star").length===1'));
  await click("go-starred");
  await until("it is among the starred items",`${title}==="Starred"&&(${entries}).join()==="Photo.png"&&document.querySelector("#entries .drive-when").textContent==="in My files / Many"&&${ready}`);
  await until("with its preview",`${small}===128`);
  // The search of the server learns about it by itself: forget what this page knows.
  await click("go-home");await until("home again",atRoot);
  await manage("folder","star");await until("a folder is starred",says("Starred: folder"));
  await enter("Many");await until("back among the files",`${title}==="Many"&&${ready}`);
  await enter("Photo.png");
  await until("a photo is shown",'document.querySelector("#viewer img")?.naturalWidth===40');
  await evaluate("history.back()");
  await until("Back closes the photo and stays in the folder",`!document.getElementById("download-panel").open&&${title}==="Many"&&${ready}`);
  await enter("List.txt");
  await until("a text is shown as it is",'document.querySelector("#viewer pre")?.textContent==="<b>Milk</b> and bread"');
  await click("download-clear");
  await until("the preview is closed",`!document.getElementById("download-panel").open&&document.getElementById("viewer").children.length===0&&${ready}`);
  await goBack();
  await until("back from several files",atRoot);
  await manage("Many","delete");
  await until("the folder with several files is deleted",says("Moved to trash: Many"));
  await openTrash();
  await until("it is in the trash",inTrash(1));
  await restore("Many");
  await until("it is restored",says("Restored: Many"));
  await goBack();
  await until("it is listed again",`(${entries}).includes("Many")&&${ready}`);
  await enter("Many");
  await until("all files came back",`document.getElementById("files-title").textContent==="Many"&&(${entries}).length===11&&${ready}`);
  await goBack();
  await until("back in the space",atRoot);
  // A real folder from the disk, chosen and then dropped.
  const trip=join(profile,"Trip");
  await mkdir(join(trip,"Day 1"),{recursive:true});await mkdir(join(trip,"Nothing"));
  await writeFile(join(trip,"one.txt"),"one");await writeFile(join(trip,"Day 1",".DS_Store"),"x");await writeFile(join(trip,"Day 1","two.bin"),Buffer.alloc(3*1024*1024+1,7));
  const {root}=await cdp("DOM.getDocument"),{nodeId}=await cdp("DOM.querySelector",{nodeId:root.nodeId,selector:"#upload-folder"});
  await cdp("DOM.setFileInputFiles",{nodeId,files:[trip]});
  await until("a chosen folder is uploaded",says("2 files uploaded and verified.",`(${entries}).includes("Trip")`),40);
  check("the list shows where each file is",await evaluate('[...document.querySelectorAll("#upload-list li")].map(e=>e.firstChild.textContent).sort().join("|")==="Trip / Day 1 / two.bin|Trip / one.txt"'));
  await writeFile(join(trip,"three.txt"),"three");
  const drag=type=>cdp("Input.dispatchDragEvent",{type,x:300,y:300,data:{items:[],files:[trip],dragOperationsMask:1}});
  for(const type of ["dragEnter","dragOver","drop"])await drag(type);
  await until("a dropped folder is filled up, and what is there already is not sent again",says("2 items uploaded and verified. 2 were already there, with the same content."),40);
  await enter("Trip");
  await until("the folder has its structure",`document.getElementById("files-title").textContent==="Trip"&&(${entries}).slice().sort().join("|")==="Day 1|Nothing|one.txt|three.txt"&&${ready}`);
  await goBack();await until("the space is shown again",atRoot);
  // Deleting for good.
  await enter("Many");
  await until("the large file is there",`(${entries}).includes("Large.mp4")&&${ready}`);
  await manage("Large.mp4","delete");await until("the large file goes to the trash",says("Moved to trash: Large.mp4"));
  await manage("one.txt","delete");await until("a small one too",says("Moved to trash: one.txt"));
  await goBack();await until("the space is open again",atRoot);
  await manage("Trip","delete");await until("and a folder",says("Moved to trash: Trip"));
  await openTrash();await until("three items are in the trash",inTrash(3));
  const forever=name=>evaluate(`[...document.querySelectorAll("#trash-entries button")].find(b=>b.getAttribute("aria-label")===${JSON.stringify("Delete forever: "+name)}).click()`);
  await forever("Large.mp4");
  await until("deleting for good is asked first",`${visible("trash-confirm")}&&document.getElementById("trash-question").textContent==="Delete “Large.mp4” forever?"&&document.activeElement.id==="trash-keep"`);
  await click("trash-keep");
  await until("nothing is deleted without a yes",`!${visible("trash-confirm")}&&document.querySelectorAll("#trash-entries .drive-entry").length===3`);
  await forever("Large.mp4");await click("trash-purge");
  await until("one item is deleted for good",says("Deleted forever: Large.mp4",'document.querySelectorAll("#trash-entries .drive-entry").length===2'));
  await click("trash-all");
  await until("emptying is asked first",`document.getElementById("trash-question").textContent==="Delete all 2 items listed here forever?"`);
  await click("trash-purge");
  await until("the trash is emptied",says("2 items deleted forever.",binEmpty));
  await goBack();await until("the files are shown again",`${atRoot}&&!(${entries}).includes("Trip")`);
  await enter(folderName);
  await until("the first folder is open again",`document.getElementById("files-title").textContent==="${folderName}"&&${ready}`);
  // Rename, move, delete and restore, in the folder that holds the uploaded file.
  await create("Box");
  await until("a second folder is created",says("Folder created: Box"));
  await upload("draft.txt",20);
  await until("a second file is uploaded",says("Uploaded and verified: draft.txt"));
  await rename("draft.txt",fileName);
  await until("renaming to an existing name is refused",`${text}?.includes("already there")&&${ready}&&(${entries}).includes("draft.txt")&&(${entries}).includes("${fileName}")`);
  await rename("draft.txt","Final é.txt".normalize("NFD"));
  await until("the file is renamed",says("Renamed to: Final é.txt",`(${entries}).includes("Final é.txt")&&!(${entries}).includes("draft.txt")`));
  await manage("Final é.txt","move");
  await until("a move waits for its destination",`${visible("move-panel")}&&document.getElementById("move-here").disabled`);
  await enter("Box");
  await until("the destination is open",`document.getElementById("files-title").textContent==="Box"&&${ready}&&!document.getElementById("move-here").disabled`);
  await click("move-here");
  await until("the file is moved",says("Moved here: Final é.txt",`(${entries}).join()==="Final é.txt"&&!${visible("move-panel")}`));
  await goBack();
  await until("the file left its old folder",`document.getElementById("files-title").textContent==="${folderName}"&&${ready}&&!(${entries}).includes("Final é.txt")`);
  await rename("Box","Case");
  await until("a folder is renamed",says("Renamed to: Case"));
  await enter("Case");
  await until("a renamed folder keeps its content",`document.getElementById("files-title").textContent==="Case"&&(${entries}).join()==="Final é.txt"&&${ready}`);
  await manage("Final é.txt","delete");
  await until("the file is deleted",says("Moved to trash: Final é.txt",`(${entries}).length===0`));
  await goBack();
  await until("back in the parent folder",`document.getElementById("files-title").textContent==="${folderName}"&&${ready}`);
  await manage("Case","delete");
  await until("the folder is deleted",says("Moved to trash: Case",`(${entries}).join()==="${fileName}"`));
  await openTrash();
  await until("the trash lists both",inTrash(2,`document.getElementById("trash-entries").textContent.includes("${folderName}")&&!${visible("entries")}`));
  await restore("Final é.txt");
  await until("a restore without its folder is refused",`${text}?.startsWith("Not restored: its folder")&&${ready}`);
  await restore("Case");
  await until("the folder is restored",says("Restored: Case",'document.querySelectorAll("#trash-entries .drive-entry").length===1'));
  await restore("Final é.txt");
  await until("the file is restored",says("Restored: Final é.txt",binEmpty));
  await goBack();
  await until("the folder is back",`(${entries}).includes("Case")&&${ready}&&${visible("entries")}`);
  await upload("Final é.txt",30);
  await until("a file with a used name exists elsewhere",says("Uploaded and verified: Final é.txt"));
  await manage("Final é.txt","move");
  await enter("Case");
  await until("the restored file is in its folder",`document.getElementById("files-title").textContent==="Case"&&(${entries}).join()==="Final é.txt"&&${ready}`);
  await click("move-here");
  await until("a move onto an existing name is refused",`${text}?.includes("already there")&&${ready}&&(${entries}).join()==="Final é.txt"`);
  await click("move-cancel");
  await goBack();
  await until("the refused file is where it was",`document.getElementById("files-title").textContent==="${folderName}"&&(${entries}).includes("Final é.txt")&&${ready}`);
  await manage("Final é.txt","delete");
  await until("it is deleted",says("Moved to trash: Final é.txt"));
  await manage("Case","delete");
  await until("the folder with content is deleted",says("Moved to trash: Case",`(${entries}).join()==="${fileName}"`));
  check("nothing is stored in the browser after changes",await evaluate(stored));

  // Sign in again: the stars must come from the server.
  await click("disconnect");
  await until("alice signs out",`location.href==="${app}"&&${visible("signin")}&&${text}==="Not signed in."`);
  await signIn("alice","alice");await toFiles("alice");
  await delay(400);check("alice sees no guide again",!await evaluate('document.getElementById("guide").open'));
  await until("alice is back",`${title}==="My files"&&(${entries}).includes("folder")&&${ready}&&document.querySelectorAll("#entries .drive-star").length===1`);
  for(let i=0;i<30&&!await evaluate(`${title}==="Starred"&&(${entries}).join()==="folder,Photo.png"`);i++){await click("go-starred");await delay(700);}
  await until("the stars are still there after signing out",`${title}==="Starred"&&(${entries}).join()==="folder,Photo.png"&&${ready}`);
  await enter("folder");
  await until("a starred folder opens with its path",`${title}==="folder"&&(${entries}).join()==="report.txt"&&!document.getElementById("back").hidden&&${ready}`);
  await click("go-starred");await until("the starred items are listed again",`${title}==="Starred"&&(${entries}).length===2&&${ready}`);
  await manage("Photo.png","show");
  await until("a starred photo leads to its folder",`${title}==="Many"&&(${entries}).includes("Photo.png")&&${ready}`);
  await click("go-starred");await until("starred again",`${title}==="Starred"&&(${entries}).length===2&&${ready}`);
  await manage("Photo.png","star");
  await until("a star is removed",says("Star removed: Photo.png",`(${entries}).join()==="folder"`));
  // Several items at once. One of them cannot go to the other folder.
  const sendNames=names=>evaluate(`(()=>{const d=new DataTransfer();for(const n of ${JSON.stringify(names)})d.items.add(new File([n+" in the test"],n));
    const input=document.getElementById("upload-file");input.files=d.files;input.dispatchEvent(new Event("change"));})()`);
  const choose=async names=>{await click("select-start");for(const name of names)await enter(name);};
  await click("go-home");await until("home before several items",atRoot);
  await create("Bulk");await until("a folder for them",says("Folder created: Bulk"));await enter("Bulk");await until("it is open",`${title}==="Bulk"&&${ready}`);
  await create("Target");await until("a folder inside",says("Folder created: Target"));await enter("Target");await until("that is open",`${title}==="Target"&&${ready}`);
  await sendNames(["B.txt"]);await until("a name is taken there",says("Uploaded and verified: B.txt"),40);
  await goBack();await until("back in the folder",`${title}==="Bulk"&&${ready}`);
  await sendNames(["A.txt","B.txt","C.txt"]);await until("three files",says("3 files uploaded and verified.",`(${entries}).length===4`),40);
  // Together with a folder they arrive as one ZIP file, which Python has to accept.
  const saved=await mkdtemp(join(tmpdir(),"drive-saved-"));
  try{
    const archive=async name=>{
      for(let i=0;i<150;i++){if((await readdir(saved)).join()===name)break;await delay(100);}
      const r=spawnSync("python3",["-I","-c",`import sys,json,zipfile,hashlib
z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None
print(json.dumps([[i.filename,hashlib.sha256(z.read(i)).hexdigest()] for i in z.infolist()]))`,join(saved,name)],{encoding:"utf8"});
      await rm(join(saved,name),{force:true});return r.status===0?JSON.parse(r.stdout):r.stderr;
    };
    const hash=s=>createHash("sha256").update(s).digest("hex");
    await cdp("Browser.setDownloadBehavior",{behavior:"allow",downloadPath:saved});
    await click("select-start");await click("select-all");await click("select-download");
    await until("four items are downloaded together",`${text}?.startsWith("Downloaded: Bulk - 4 items.zip (4 files, ")&&${ready}`);
    const first=await archive("Bulk - 4 items.zip");
    check("the archive has every file with its content",JSON.stringify([...first].sort())===JSON.stringify([["A.txt",hash("A.txt in the test")],["B.txt",hash("B.txt in the test")],["C.txt",hash("C.txt in the test")],["Target/",hash("")],["Target/B.txt",hash("B.txt in the test")]]),first);
    await click("go-home");await until("home for a folder",atRoot);await manage("folder","download");
    await until("a folder with a larger file",`${text}?.startsWith("Downloaded: folder.zip (1 file, ")&&${ready}`,60);
    const second=await archive("folder.zip");check("it is complete as well",second.length===2&&second[0][0]==="folder/"&&second[1][0]==="folder/report.txt",second);
    await enter("Bulk");await until("back in the folder of the three",`${title}==="Bulk"&&(${entries}).length===4&&${ready}`);
  }finally{await cdp("Browser.setDownloadBehavior",{behavior:"deny"});await rm(saved,{recursive:true,force:true});}
  await choose(["A.txt","B.txt","C.txt"]);
  await until("three are chosen",'document.getElementById("select-count").textContent==="3 selected"&&!document.getElementById("select-delete").disabled');
  await click("select-star");await until("three stars at once",says("Starred: 3 items",'document.querySelectorAll("#entries .drive-star").length===3'));
  await choose(["A.txt","B.txt","C.txt"]);await click("select-move");await enter("Target");
  await until("the target is open",`${title}==="Target"&&!document.getElementById("move-here").disabled&&${ready}`);await click("move-here");
  await until("two are moved, one is left",says("2 of 3 items moved here. Left: “B.txt”. An item with this name is already there.",`(${entries}).join()==="A.txt,B.txt,C.txt"`));
  // The search of the server follows a moment later.
  const place=name=>`[...document.querySelectorAll("#entries .drive-entry")].find(e=>e.querySelector(".drive-name").textContent==="${name}")?.querySelector(".drive-when").textContent`;
  for(let i=0;i<40&&!await evaluate(`${title}==="Recent"&&(${entries}).slice(0,4).sort().join()==="A.txt,B.txt,B.txt,C.txt"&&!!${place("A.txt")}?.endsWith("My files / Bulk / Target")`);i++){await click("go-recent");await delay(700);}
  await until("recent files come first, with their place",`${title}==="Recent"&&(${entries}).slice(0,4).sort().join()==="A.txt,B.txt,B.txt,C.txt"&&${place("A.txt")}.endsWith("My files / Bulk / Target")&&${ready}`);
  await manage("A.txt","show");await until("a recent file leads to its folder",`${title}==="Target"&&(${entries}).length===3&&${ready}`);
  await goBack();await until("the folder of the rest",`${title}==="Bulk"&&(${entries}).join()==="Target,B.txt"&&${ready}`);
  await click("select-start");await click("select-all");await click("select-delete");
  await until("a folder and a file are deleted at once",says("2 items moved to trash.",`(${entries}).length===0`));
  for(let i=0;i<40&&!await evaluate(`${title}==="Recent"&&!(${entries}).includes("A.txt")`);i++){await click("go-recent");await delay(700);}
  await until("deleted files are not recent",`${title}==="Recent"&&!(${entries}).some(n=>["A.txt","B.txt","C.txt"].includes(n))&&${ready}`);
  await click("go-home");await until("home after several items",atRoot);await manage("Bulk","delete");await until("the folder goes too",says("Moved to trash: Bulk"));
  await openTrash();await until("the trash has them",`document.getElementById("trash-count")!==null&&${ready}`);
  // Several items in the trash. Two of them need the third, their folder.
  const mark=async names=>{await evaluate('document.querySelector("#settings-tools button").click()');for(const name of names)await evaluate(`[...document.querySelectorAll("#trash-entries [role=checkbox]")].find(b=>b.querySelector(".drive-name").textContent===${JSON.stringify(name)}).click()`);};
  const binned=await evaluate('document.querySelectorAll("#trash-entries .drive-entry").length');
  await mark(["B.txt","Target"]);await click("trash-restore");
  await until("without their folder they stay",`${text}?.startsWith("0 of 2 items restored. Left: ")&&${text}.includes("no longer exists")&&${ready}`);
  await mark(["B.txt","Target","Bulk"]);await click("trash-restore");await until("together they all go back",says("3 items restored."));
  await click("go-home");await until("the folder is back",`${atRoot}&&(${entries}).includes("Bulk")`);await enter("Bulk");
  await until("with everything that was in it",`${title}==="Bulk"&&(${entries}).join()==="Target,B.txt"&&${ready}`);
  await click("select-start");await click("select-all");await click("select-delete");await until("deleted once more",says("2 items moved to trash."));
  await click("go-home");await until("home once more",atRoot);await manage("Bulk","delete");await until("and the folder",says("Moved to trash: Bulk"));
  await openTrash();await until("the trash as before",`document.querySelectorAll("#trash-entries .drive-entry").length===${binned}&&${ready}`);
  await mark(["B.txt","Target","Bulk"]);await click("trash-kill");
  await until("deleting for good is asked first",'document.getElementById("trash-confirm").open&&document.getElementById("trash-question").textContent==="Delete '+(binned===3?"all 3 items listed here":"3 items")+' forever?"&&["B.txt","Target","Bulk"].every(n=>document.getElementById("trash-names").textContent.includes(n))&&document.activeElement.id==="trash-keep"');
  await click("trash-keep");await until("nothing happened",`!document.getElementById("trash-confirm").open&&document.querySelector(".drive-bin__bar p").textContent==="3 selected"`);
  await click("trash-kill");await click("trash-purge");
  await until("several items are gone for good",says("3 items deleted forever.",`document.querySelectorAll("#trash-entries .drive-entry").length===${binned-3}`));
  // Two folders side by side. Only the real server shows what a copy does to a file with
  // the same name, to an empty file and to folders inside folders.
  const paneOf=n=>`document.querySelectorAll(".drive-pane")[${n}]`,paneTitle=n=>`document.getElementById("pair-title-${n}").textContent`,paneList=n=>`[...${paneOf(n)}.querySelectorAll(".drive-name")].map(e=>e.textContent)`;
  const inPane=(n,name,what)=>evaluate(`[...${paneOf(n)}.querySelectorAll(".drive-entry")].find(e=>e.querySelector(".drive-name").textContent===${JSON.stringify(name)}).querySelector(".drive-${what}").click()`);
  const wide=on=>on?cdp("Emulation.setDeviceMetricsOverride",{width:1280,height:900,deviceScaleFactor:1,mobile:false}):cdp("Emulation.clearDeviceMetricsOverride");
  const go=async name=>{await enter(name);await until("in "+name,`${title}===${JSON.stringify(name)}&&${ready}`);},up=async name=>{await goBack();await until("up in "+name,`${title}===${JSON.stringify(name)}&&${ready}`);};
  const folders=async(...names)=>{for(const name of names){await create(name);await until("folder "+name,says("Folder created: "+name));}};
  await click("go-home");await until("home before two folders",atRoot);await folders("Pair");await go("Pair");await folders("To","From");
  await go("To");await sendNames(["Plan.txt","Side.txt"]);await until("the older files",says("2 files uploaded and verified."),40);await up("Pair");
  await go("From");await upload("Plan.txt",6000);await until("the newer one",says("Uploaded and verified: Plan.txt"),40);await sendNames(["Side.txt"]);await until("another one",says("Uploaded and verified: Side.txt"),40);
  // Drive uploads no empty files, but other programs do.
  check("an empty one from another program",await evaluate(`(async()=>{
    const headers={Authorization:${JSON.stringify(bearer)}},get=async path=>(await (await fetch("/graph/v1.0"+path,{headers})).json()).value,e=encodeURIComponent;
    const home=(await get("/me/drives")).find(d=>d.driveType==="personal");let id=home.root.id;
    for(const name of ["Pair","From"])id=(await get("/drives/"+e(home.id)+"/items/"+e(id)+"/children")).find(i=>i.name===name).id;
    return (await fetch("/dav/spaces/"+e(id)+"/Empty.txt",{method:"PUT",headers,body:""})).status;
  })()`)===201);
  await comeBack();await until("it is listed",`(${entries}).join()==="Empty.txt,Plan.txt,Side.txt"&&${ready}`);await folders("Tree");await go("Tree");await sendNames(["One.txt"]);await until("inside",says("Uploaded and verified: One.txt"),40);
  await folders("Deep");await go("Deep");await upload("Two.bin",2*1024*1024+5);await until("deeper inside",says("Uploaded and verified: Two.bin"),40);await up("Tree");await up("From");
  await wide(true);await until("two folders are offered",visible("pair-toggle"));await click("pair-toggle");await until("they are there",`${visible("pair")}&&${paneTitle(1)}==="My files"&&${ready}`);
  for(const name of ["Tree","Empty.txt","Plan.txt"])await inPane(0,name,"check");
  await inPane(1,"Pair","open");await until("one step to the place",`${paneTitle(1)}==="Pair"&&${ready}`);await inPane(1,"To","open");await until("the place",`${paneTitle(1)}==="To"&&${paneList(1)}.join()==="Plan.txt,Side.txt"&&${ready}`);
  check("what will happen is said",await evaluate('document.getElementById("pair-note-text").textContent')==="To already has an older Plan.txt. Yours is added as a new version. The older one is kept for 90 days.",await evaluate('document.getElementById("pair-note-text").textContent'));
  await click("pair-copy");await until("all of it is copied and compared",says("3 items copied to To. What “Plan.txt” had there is kept as an earlier version.",`${paneList(1)}.join()==="Tree,Empty.txt,Plan.txt,Side.txt"&&${paneList(0)}.length===4`),60);
  await inPane(0,"Tree","check");await until("a folder is not put over another one",`document.getElementById("pair-copy").disabled&&document.getElementById("pair-note-text").textContent==="Tree stays where it is: a folder with this name is already in To."`);await inPane(0,"Tree","check");
  await inPane(0,"Side.txt","check");await click("pair-move");await until("a move onto a file keeps what was there",says("1 item moved to To. What “Side.txt” had there is kept as an earlier version.",`${paneList(0)}.join()==="Tree,Empty.txt,Plan.txt"`),40);
  await inPane(0,"Tree","open");await until("the left one goes on",`${paneTitle(0)}==="Tree"&&${ready}`);await inPane(0,"One.txt","check");await click("pair-move");await until("a plain move",says("1 item moved to To.",`${paneList(1)}.includes("One.txt")&&${paneList(0)}.join()==="Deep"`),40);
  await inPane(1,"Tree","open");await until("without a choice the right one is active",`${paneTitle(1)}==="Tree"&&${title}==="Tree"&&${paneList(1)}.join()==="Deep,One.txt"&&${ready}`);await inPane(1,"Deep","open");await until("the copy is whole",`${paneList(1)}.join()==="Two.bin"&&${ready}`);
  await click("pair-toggle");await until("one folder again",`${visible("entries")}&&${title}==="Deep"&&(${entries}).join()==="Two.bin"`);await wide(false);
  await enter("Two.bin");await click("download-plain");await until("the copy has the content",`document.getElementById("download-digest").textContent==="${digestOf(2*1024*1024+5)}"&&${text}?.startsWith("Downloaded ")`,40);await click("download-clear");
  await up("Tree");await up("To");await versions("Plan.txt","6 KB,20 bytes");await versionsDone();await versions("Side.txt","20 bytes,20 bytes");await versionsDone();
  // Compared: the same content with another date is no difference, because the server keeps checksums.
  await sendNames(["Twin.txt"]);await until("a twin",says("Uploaded and verified: Twin.txt"),40);await up("Pair");await go("From");await delay(2500);await sendNames(["Twin.txt"]);await until("and the other one",says("Uploaded and verified: Twin.txt"),40);
  await wide(true);await click("pair-toggle");await until("two folders again",`${visible("pair")}&&${ready}`);
  await evaluate(`${paneOf(1)}.querySelector(".drive-pane__way button")?.click()`);await until("somewhere on the right",ready);if(await evaluate(`${paneTitle(1)}!=="My files"`)){await evaluate(`${paneOf(1)}.querySelector(".drive-pane__way button").click()`);await until("the top on the right",`${paneTitle(1)}==="My files"&&${ready}`);}
  await inPane(0,"Plan.txt","check");await inPane(1,"Pair","open");await until("a step",`${paneTitle(1)}==="Pair"&&${ready}`);await inPane(1,"To","open");await until("the other folder",`${paneTitle(1)}==="To"&&${ready}`);
  const differ='[...document.querySelectorAll("#compare-groups section")].map(s=>s.querySelector("h3").textContent+": "+[...s.querySelectorAll(".drive-diff__name")].map(e=>e.textContent).join()).join(" | ")',counted='document.getElementById("compare-count").textContent+", "+document.getElementById("compare-same-text").textContent';
  await click("pair-compare");await until("the differences on the real server",`${visible("compare")}&&${ready}`,40);
  check("what differs",await evaluate(differ)==="In both, but different: Tree | Only in To: One.txt,Side.txt"&&await evaluate(counted)==="3 differences, 3 items are the same on both sides",[await evaluate(differ),await evaluate(counted)]);
  await evaluate('document.querySelector(\'#compare [aria-label="Copy One.txt to From"]\').click()');await click("compare-back");await until("copied from the comparison",says("1 item copied to From.",`${counted}==="2 differences, 4 items are the same on both sides"`),40);
  await evaluate('document.querySelector("#compare .drive-diff__in").click()');await until("inside of both",`${visible("compare")}&&${ready}&&${differ}==="Only in Tree: One.txt"&&${counted.split("+")[0]}==="1 difference"`,40);
  await click("compare-end");await until("the comparison is closed",`!${visible("compare")}&&${visible("pair-compare")}`);await evaluate(`${paneOf(0)}.querySelectorAll(".drive-pane__way button")[2].click()`);await until("up on the left",`${paneTitle(0)}==="From"&&${ready}`);
  // Several new names at once
  await inPane(0,"Plan.txt","check");await inPane(0,"Twin.txt","check");await click("pair-rename");await evaluate(`document.querySelector('#rename-many input[value="number"]').click();document.getElementById("rename-base").value="Note";document.getElementById("rename-base").dispatchEvent(new Event("input",{bubbles:true}))`);
  await click("rename-many-run");await until("both are renamed",says("2 items renamed.",`${paneList(0)}.join()==="Tree,Empty.txt,Note 1.txt,Note 2.txt,One.txt"`),40);
  await click("pair-toggle");await until("one folder at the end",`${visible("entries")}&&${title}==="From"&&${ready}`);await wide(false);
  await up("Pair");await up("My files");await manage("Pair","delete");await until("the folder for this goes",says("Moved to trash: Pair"));
  await openTrash();await until("in the trash",`document.querySelectorAll("#trash-entries .drive-entry").length===${binned-1}&&${ready}`);await mark(["Pair","Side.txt"]);await click("trash-kill");await click("trash-purge");await until("and gone for good, as before",says("2 items deleted forever.",`document.querySelectorAll("#trash-entries .drive-entry").length===${binned-3}`));
  // What happened is recorded by the server, which writes it down after some seconds.
  for(let n=0;n<30&&!await evaluate(`document.querySelector(".drive-dash__side h2")?.textContent==="What happened"`);n++){await click("go-dash");await until("the dashboard once more",`${visible("dash")}&&${ready}`);await delay(1500);}
  await until("the dashboard tells what happened",`(l=>l.length>0&&l.some(t=>t.startsWith("You added")))([...document.querySelectorAll(".drive-dash__side .drive-lately strong")].map(e=>e.textContent))`);
  await evaluate('document.querySelector(".drive-dash__side .drive-dash__more")?.click()');await until("the whole list, where the top is called My files",'(l=>l.length>6&&l.some(t=>t.endsWith(", in My files"))&&!l.some(t=>t.endsWith(", in Fixture Alice")))([...document.querySelectorAll("#happened-list .drive-quiet")].map(e=>e.textContent))');await evaluate('document.getElementById("happened-dialog").close()');await delay(200);
  // The server counts the files; the month was noted when Drive was opened.
  check("two files with the same content",(await evaluate(`(async()=>{
    const headers={Authorization:${JSON.stringify(bearer)}},home=(await (await fetch("/graph/v1.0/me/drives",{headers})).json()).value.find(d=>d.driveType==="personal"),sent=[];
    for(const name of ["Same A.txt","Same B.txt"])sent.push((await fetch("/dav/spaces/"+encodeURIComponent(home.root.id)+"/"+name,{method:"PUT",headers,body:"the same in both"})).status);return sent.join();
  })()`))==="201,201");
  await click("settings-open");await click("settings-go-analytics");await until("the files are counted",`/in [\\d,]+ files and [\\d,]+ folders?$/.test([...document.querySelectorAll(".drive-count__sum > *")].map(e=>e.textContent).join(" "))`,60);
  check("kinds, the largest files and this month are shown",await evaluate('document.querySelectorAll(".drive-count__kinds tr").length>1&&document.querySelectorAll(".drive-count__files > li").length===5&&[...document.querySelectorAll(".drive-count__plot li")].map(e=>e.tabIndex).join().endsWith("-1,0")'));
  const sums=await evaluate(`fetch("/graph/v1beta1/me/drive/analytics",{headers:{Authorization:${JSON.stringify(bearer)}}}).then(r=>r.json())`);
  check("the numbers belong together",sums.state==="done"&&!sums.incomplete&&sums.files>9&&sums.ends.reduce((n,e)=>n+e.files,0)===sums.files&&sums.ends.reduce((n,e)=>n+e.bytes,0)===sums.bytes&&sums.largest.every((f,i,l)=>!i||l[i-1].size>=f.size),sums.files);
  check("files with the same content are found",sums.groups.some(g=>g.copies===2&&g.size===16&&g.items.map(f=>f.name).join()==="Same A.txt,Same B.txt"),sums.repeated);
  await click("settings-repeated");await until("they are shown",'[...document.querySelectorAll(".drive-count__file strong")].map(e=>e.textContent).join().includes("Same A.txt,Same B.txt")');
  check("nobody else can ask",await evaluate('fetch("/graph/v1beta1/me/drive/analytics").then(r=>r.status)')===401);
  await click("settings-open");await until("the files after counting",`!${visible("settings")}&&${ready}`);
  // A text is written here: a file that is there gets a new version, a new one is stored.
  const written='document.getElementById("writer-text")',type=words=>evaluate(`(e=>{e.focus();e.value+=${JSON.stringify(words)};e.dispatchEvent(new Event("input",{bubbles:true}));})(${written})`),noted=`document.getElementById("writer-state").textContent.startsWith("Saved, ")&&${ready}`;
  const contentOf=name=>evaluate(`(async()=>{const headers={Authorization:${JSON.stringify(bearer)}},home=(await (await fetch("/graph/v1.0/me/drives",{headers})).json()).value.find(d=>d.driveType==="personal");return (await fetch("/dav/spaces/"+encodeURIComponent(home.root.id)+"/"+${JSON.stringify(name)},{headers})).text();})()`);
  const keep=()=>evaluate(`${written}.dispatchEvent(new KeyboardEvent("keydown",{key:"s",ctrlKey:true,bubbles:true,cancelable:true}))`);
  await click("go-home");await until("home before writing",atRoot);await manage("Same B.txt","write");await until("the text is open",`${visible("writer")}&&${written}.value==="the same in both"&&${ready}`);
  await type(", until now");await keep();await until("it is saved",noted,40);await type("\nand once more");await click("writer-leave");await until("leaving saves too",`!${visible("writer")}&&${ready}&&${title}==="My files"`,40);
  check("the server has what was written",await contentOf("Same B.txt")==="the same in both, until now\nand once more");
  await until("the list is read again",`(${entries}).includes("Same B.txt")&&${ready}`);await manage("Same B.txt","versions");await until("both versions before are kept",'document.querySelectorAll("#versions-list > li").length>=2');await evaluate('document.getElementById("versions-dialog").close()');await delay(200);
  await click("new-button");await delay(200);await evaluate('document.querySelector(\'#new-menu [data-act="text"]\').click()');await until("a name is asked for",'document.getElementById("text-dialog").open');
  await evaluate('document.querySelector("#text-form input[value=markdown]").click();document.getElementById("text-name").value="Written here";document.getElementById("text-form").requestSubmit()');await until("a new page",`${visible("writer")}&&document.querySelector(".mark-edit textarea")!==null`);await evaluate('document.querySelector("#writer-mode [data-mode=source]").click()');await until("its source",`${written}.checkVisibility()`);
  await type("- one");await click("writer-leave");await until("the new file is in the list",`!${visible("writer")}&&(${entries}).includes("Written here.md")&&${ready}`,40);check("the new file is stored",await contentOf("Written here.md")==="# Written here\n\n- one");
  // A GoreeMark document: the engine runs under the rules of this deployment.
  await delay(200);await click("new-button");await delay(200);await evaluate('document.querySelector(\'#new-menu [data-act="mark"]\').click()');await until("a name for a document",'document.getElementById("mark-dialog").open');
  await evaluate('document.getElementById("mark-name").value="Plan";document.getElementById("mark-form").requestSubmit()');const field='document.querySelector(".mark-edit textarea")';await until("the page of a document",`${field}!==null&&document.querySelector("#writer-page h1")?.textContent==="Plan"`);
  await evaluate(`(e=>{e.focus();e.value="- [ ] one";e.dispatchEvent(new Event("input"));e.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));})(${field})`);await until("a tick box",'document.querySelector("#writer-page .mark-tick")!==null');
  await evaluate('document.querySelector("#writer-page .mark-tick").click()');await until("it is ticked",'document.querySelector("#writer-page .mark-tick").getAttribute("aria-checked")==="true"');await click("writer-leave");await until("the document is in the list",`!${visible("writer")}&&(${entries}).includes("Plan.gmd")&&${ready}`,40);
  check("the document is stored as written",await contentOf("Plan.gmd")==="<!-- goreemark:0.1 -->\n# Plan\n\n- [x] one\n");
  // Refused to everyone else, and to nobody at all.
  // The dashboard may have asked for the same picture already; the page keeps what it has.
  await click("go-home");await until("home for the last time",atRoot);await click("view-toggle");await enter("Many");
  await until("the tiles are open",`${title}==="Many"&&(${entries}).length===9&&${ready}`);await look();
  for(let n=0;n<100&&!asked;n++)await new Promise(r=>setTimeout(r,100));
  check("a preview was asked for",!!asked);
  const photo=asked;
  check("a preview needs a sign-in",await evaluate(`fetch(${JSON.stringify(photo)}).then(r=>r.status)`)===401);
  check("alice gets the preview",await evaluate(`fetch(${JSON.stringify(photo)},{headers:{Authorization:${JSON.stringify(bearer)}}}).then(r=>r.status)`)===200);
  await click("view-toggle");await until("the list again",ready);

  check("sign-in response was observed",!!answer,answer);
  await open(answer??app);
  await until("replayed response is refused",`location.href==="${app}"&&${text}?.includes("not started here")&&${visible("signin")}`);

  await signIn("bob","bob");await toFiles("bob");
  await until("bob sees his own files",`${title}==="My files"&&(${entries}).length===0&&${ready}`);
  await until("bob sees the guide too",'document.getElementById("guide").open');await click("guide-skip");
  await until("and a tip",'document.getElementById("tip").matches(":popover-open")');await click("tip-off");
  // The provider still knows him, so a reload does not ask for a tap in Drive.
  await cdp("Page.reload");
  await until("a reload leads back to the provider",`location.origin==="${provider}"&&!!document.querySelector('button[value="bob"]')`);
  await evaluate(`document.querySelector('button[value="bob"]').click()`);await toFiles("bob again");
  await until("bob is back in his files",`${title}==="My files"&&${ready}`);
  await click("go-starred");
  await until("bob has no stars",`${title}==="Starred"&&(${entries}).length===0&&${visible("folder-empty")}&&${ready}`);
  bearer=null;
  await click("spaces");
  await until("bob opens the list of spaces",`${title}==="Spaces"&&(${entries}).length>0&&${ready}`);
  // The backend adds a virtual space that collects what others shared.
  const spaces=await evaluate(entries);
  check("bob sees no space of another user",spaces.every(name=>["My files","Shared with me"].includes(name)),spaces);
  const refused=!!bearer&&await evaluate(`fetch(${JSON.stringify(photo)},{headers:{Authorization:${JSON.stringify(bearer)}}}).then(r=>r.status)`);
  check("bob gets no preview of a photo of alice",[403,404].includes(refused),refused);
  await click("go-shared");
  await until("nobody shares with bob yet",`${title}==="Shared with me"&&(${entries}).length===0&&${ready}&&!${visible("new-button")}`);
  await evaluate('document.getElementById("disconnect").click()');
  await until("bob signs out",`${visible("signin")}&&${text}==="Not signed in."&&(${entries}).length===0`);

  // Sharing. Each of them signs in again and again, as the other one changes something.
  // Whoever signs in here for the first time sees the setup guide, and nobody twice.
  const guide='document.getElementById("guide").open',met=new Set(["alice","bob"]);
  const change=async(user,action)=>{
    await signIn(user,user);await toFiles(user);
    if(await until(user+" opens Drive",`${title}==="My files"&&${ready}`)){
      if(met.has(user)){await delay(400);check(user+" sees no guide again",!await evaluate(guide));}
      else{met.add(user);await until(user+" sees the guide",guide);await click("guide-skip");await until(user+" sees a tip",'document.getElementById("tip").matches(":popover-open")');await click("tip-off");}
      await action();
    }
    await click("disconnect");await until(user+" leaves",`${visible("signin")}&&${text}==="Not signed in."`);
  };
  const make=async name=>{await evaluate(`document.getElementById("new-folder-name").value=${JSON.stringify(name)};document.getElementById("folder-create-form").requestSubmit()`);await until("folder "+name,`(${entries}).includes("${name}")&&${ready}`);};
  const hits='[...document.querySelectorAll("#find-list .drive-hit")].filter(e=>e.querySelector(".drive-hit__where")).map(e=>e.querySelector(".drive-hit__name").textContent+" < "+e.querySelector(".drive-hit__where > span").textContent)',searched='document.getElementById("finder").open&&document.getElementById("find-list").getAttribute("aria-busy")==="false"&&(document.getElementById("find-list").children.length>0||document.getElementById("find-status").textContent==="Nothing found")';
  const press=target=>evaluate(`${target}.click()`),seek=word=>evaluate(`(()=>{const e=document.getElementById("find-text");e.value=${JSON.stringify(word)};e.dispatchEvent(new Event("input",{bubbles:true}));})()`);
  const people='[...document.querySelectorAll("#share-people .drive-person__text")].map(e=>[...e.children].map(c=>c.textContent).join(": "))',shareSays=message=>`document.getElementById("share-status").textContent===${JSON.stringify(message)}&&!document.getElementById("share-dialog").hasAttribute("aria-busy")`;
  const share=async(name,count=1)=>{await manage(name,"share");await until("who can open "+name,`document.getElementById("share-dialog").open&&${shareSays("")}&&(${people}).length===${count}`);};
  const shareDone=async()=>{await evaluate('document.querySelector("#share-dialog [data-close]").click()');await until("sharing is closed",'!document.getElementById("share-dialog").open');};
  const find=async name=>evaluate(`document.getElementById("share-search").value=${JSON.stringify(name)};document.getElementById("share-form").requestSubmit()`),foundPeople='[...document.querySelectorAll("#share-found .drive-person__text")].map(e=>e.textContent).join()';
  const about='[...document.querySelectorAll("#entries .drive-when")].map(e=>e.textContent).join("|")',back=()=>evaluate("history.back()");
  let sharedFile=null;
  await change("alice",async()=>{
    await make("For Bob");await enter("For Bob");await until("it is empty",`${title}==="For Bob"&&(${entries}).length===0&&${ready}`);
    await make("Inner");await upload("note.txt",4000);await until("a file in it",`(${entries}).join()==="Inner,note.txt"&&${ready}`);
    await goBack();await until("alice is back in her files",`${title}==="My files"&&${ready}`);
    await setLook("For Bob","gold","gift");
    await share("For Bob");
    await find("alice");await until("alice does not find herself",`${shareSays("Nobody with this name was found. People appear here after they signed in to Drive once.")}&&${foundPeople}===""`);
    await find("fixture b");await until("alice finds bob",`${foundPeople}==="Fixture Bob"`);
    await evaluate(`document.querySelector("#share-found button").click()`);
    await until("bob may look",`${shareSays("Fixture Bob can open it now.")}&&(${people}).join()==="You: Owner,Fixture Bob"&&document.querySelector("#share-people select").value==="view"`);
    await shareDone();await enter("For Bob");await until("in it",`${title}==="For Bob"&&${ready}`);
    await share("note.txt",2);check("the folder above is named",(await evaluate(people))[1]==="Fixture Bob: Can view, through the folder “For Bob”",await evaluate(people));
    await shareDone();
    // The same in the details: from its folder, and from a list which only knows names.
    const lens=id=>`document.getElementById("lens-${id}").textContent`,levels='[...document.querySelectorAll("#lens-levels .drive-level__text")].map(e=>[...e.children].map(c=>c.textContent).join(": ")).join("|")';
    const reasons='[...document.querySelectorAll("#lens-people .drive-reach__body")].map(e=>[...e.querySelectorAll("strong,span,p,button")].map(c=>c.textContent).join(" | "))';
    const explain=async place=>{
      await manage("note.txt","details");await until("details of a file, "+place,`${lens("access-title")}==="2 people can open this"&&document.getElementById("lens-facts").textContent.includes("No earlier ones")`);
      await click("lens-access");check("who comes in where, "+place,await evaluate(levels)==="For Bob: You and Fixture come in here|note.txt: Adds nobody",await evaluate(levels));
      const why=await evaluate(reasons);check("and why, "+place,why.length===2&&why[0]==="You | Owner | It is in your files."&&/^Fixture Bob \| Can view \| You shared For Bob on .+\. \| Stop sharing For Bob$/.test(why[1]),why);
      await click(await evaluate(`document.getElementById("lens-trust-close").checkVisibility()`)?"lens-trust-close":"lens-back");
      if(await evaluate('document.getElementById("lens").open')){await click("lens-leave");}await until("the details are closed",'!document.getElementById("lens").open');
    };
    await explain("in its folder");
    check("the folder says who can open it",await evaluate('document.getElementById("folder-faces").getAttribute("aria-label")')==="2 people can open this folder");
    for(let n=0;n<20;n++){await click("go-recent");await until("recent files are listed",`${title}==="Recent"&&${ready}`);if((await evaluate(entries)).includes("note.txt"))break;await delay(500);}
    await explain("in a list from everywhere");
    // The search window asks the index of the server, which learns of a file a moment later.
    await click("find-open");await seek("note.txt");for(let n=0;n<20;n++){await until("an answer",searched);if((await evaluate(hits)).includes("note.txt < For Bob"))break;await delay(500);await seek("note.tx");await until("another answer",searched);await seek("note.txt");}
    check("a file is found with its folder",(await evaluate(hits)).includes("note.txt < For Bob"),await evaluate(hits));
    await seek("note -txt");await until("a word is left out",`${searched}&&!(${hits}).some(h=>h.startsWith("note.txt"))`);await seek('"note.txt" -inner');await until("exact words",`${searched}&&(${hits}).includes("note.txt < For Bob")`);
    await press(`document.querySelector("#find-list .drive-hit")`);await until("it opens in its folder",`${title}==="For Bob"&&document.getElementById("download-panel").open&&document.getElementById("download-name").textContent==="note.txt"`);await click("download-clear");await until("ready again",ready);await delay(300);
    await click("find-open");await seek("inner");await until("a folder is found",`${searched}&&(${hits})[0]==="Inner < For Bob"`);await click("find-here");await until("in this folder too",`${searched}&&(${hits})[0]==="Inner < For Bob"`);
    await press(`document.querySelector("#find-list .drive-hit")`);await until("the folder opens",`${title}==="Inner"&&${ready}`);await delay(300);
    await click("find-open");await click("find-here");await seek("note.txt");await until("not in the folder inside",`${searched}&&!(${hits}).includes("note.txt < For Bob")`);await click("find-close");await delay(300);
    await click("go-shared");await until("with others",`${title}==="Shared with me"&&(${entries}).length===0&&${ready}`);
    await click("shared-by");await until("alice sees what she shares",`${title}==="Shared by me"&&(${entries}).join()==="For Bob"&&${about}==="with Fixture Bob"&&${ready}`);
  });
  await change("bob",async()=>{
    check("the share is not in his own files",!(await evaluate(entries)).includes("For Bob"));
    await click("go-shared");await until("bob sees who shares what",`${title}==="Shared with me"&&(${entries}).join()==="For Bob"&&${about}==="from Fixture Alice · can view"&&${ready}`);
    await until("bob sees the look alice chose",`${lookOf("For Bob")}==="gold"`);
    check("bob sees the photo of alice",await evaluate(`fetch("/graph/v1.0/users/${aliceId}/photo/$value",{headers:{Authorization:${JSON.stringify(bearer)}}}).then(r=>r.status)`)===200);
    check("bob cannot change it",await evaluate(`fetch("/graph/v1.0/users/${aliceId}/photo/$value",{method:"DELETE",headers:{Authorization:${JSON.stringify(bearer)}}}).then(r=>r.status)`)===405);
    await enter("For Bob");await until("bob looks inside",`${title}==="For Bob"&&(${entries}).join()==="Inner,note.txt"&&${ready}&&!${visible("new-button")}`);
    await enter("note.txt");await click("download-plain");await until("bob gets the content",`document.getElementById("download-digest").textContent==="${digestOf(4000)}"`);await click("download-clear");
    // Out of a folder that he may only look at, he can copy but not move.
    await wide(true);await click("pair-toggle");await until("bob has two folders",`${visible("pair")}&&${paneTitle(0)}==="For Bob"&&${paneTitle(1)}==="My files"&&${ready}`);await inPane(0,"note.txt","check");
    check("bob may only copy",await evaluate(`${visible("pair-copy")}&&!${visible("pair-move")}&&!${visible("pair-rename")}`));await click("pair-copy");await until("bob has a copy of his own",says("1 item copied to My files.",`${paneList(1)}.includes("note.txt")`),40);
    await inPane(1,"note.txt","check");await until("nothing can go the other way",'document.getElementById("pair-copy").disabled&&document.getElementById("pair-note-text").textContent==="You can look at For Bob, but not add to it."');
    await click("pair-toggle");await until("his own folder is open",`${title}==="My files"&&(${entries}).includes("note.txt")&&${ready}`);await manage("note.txt","delete");await until("he deletes his copy",says("Moved to trash: note.txt"));await wide(false);
    await openTrash();await until("his copy is in his trash",inTrash(1));await evaluate(`document.querySelector('#trash-entries button[aria-label="Delete forever: note.txt"]').click()`);await click("trash-purge");await until("and gone",says("Deleted forever: note.txt",binEmpty));
    // He finds what is shared with him, and nothing else of the other person.
    await click("find-open");await seek("note.txt");for(let n=0;n<20;n++){await until("an answer for bob",searched);if((await evaluate(hits)).includes("note.txt < Shared with me / For Bob"))break;await delay(500);await seek("note.tx");await until("another answer for bob",searched);await seek("note.txt");}
    check("bob finds the file in the share",(await evaluate(hits)).join()==="note.txt < Shared with me / For Bob",await evaluate(hits));
    await press(`document.querySelector("#find-list .drive-hit")`);await until("it opens in the shared folder",`${title}==="For Bob"&&document.getElementById("download-panel").open&&document.getElementById("download-name").textContent==="note.txt"`);await click("download-clear");await until("ready again",ready);await delay(300);
    for(const word of ["txt","jpg","png","Case","Final","Target"]){await click("find-open");await seek(word);await until("an answer for "+word,searched);check("bob finds nothing else: "+word,(await evaluate(hits)).every(h=>h.includes(" < Shared with me / For Bob")||h==="For Bob < Shared with me"),await evaluate(hits));await click("find-close");await delay(300);}
    await click("find-open");await click("find-here");await seek("note");await until("inside the shared folder",`${searched}&&(${hits}).join()==="note.txt < Shared with me / For Bob"`);await click("find-close");await delay(300);
    await click("go-shared");await until("the shared folder again",`${title}==="Shared with me"&&${ready}`);await enter("For Bob");await until("open again",`${title}==="For Bob"&&${ready}`);
    // The entry of a closed dialog is still ahead in the history. Reaching it must not
    // cost a step on the way back.
    await delay(400);await evaluate("history.forward()");await delay(400);
    await enter("Inner");await until("and further inside",`${title}==="Inner"&&${ready}&&!${visible("new-button")}`);
    await back();await until("back",`${title}==="For Bob"&&${ready}`);await back();await until("and to the list",`${title}==="Shared with me"&&${ready}`);
    // What the page does not offer, the server refuses as well.
    sharedFile=await evaluate(`fetch("/graph/v1beta1/me/drive/sharedWithMe",{headers:{Authorization:${JSON.stringify(bearer)}}}).then(r=>r.json()).then(v=>v.value[0].remoteItem.id)`);
    check("the server refuses changes of bob",await evaluate(`fetch("/dav/spaces/"+encodeURIComponent(${JSON.stringify(sharedFile)})+"/no",{method:"MKCOL",headers:{Authorization:${JSON.stringify(bearer)}}}).then(r=>r.status)`)===403);
    // Links into the shared folder, and to what it is in.
    const inIt=await evaluate(`fetch("/graph/v1.0/drives/"+encodeURIComponent(${JSON.stringify(sharedFile.split("!")[0])})+"/items/"+encodeURIComponent(${JSON.stringify(sharedFile)})+"/children",{headers:{Authorization:${JSON.stringify(bearer)}}}).then(r=>r.json()).then(v=>Object.fromEntries(v.value.map(e=>[e.name,e.id])))`);
    const follow=async(name,id)=>{await open(origin+"/f/"+id);await until(name+": provider page",`location.origin==="${provider}"&&!!document.querySelector('button[value="bob"]')`);await evaluate(`document.querySelector('button[value="bob"]').click()`);};
    await follow("link to a shared file",inIt["note.txt"]);await until("a link opens a file in a shared folder",`${title}==="For Bob"&&${visible("download-panel")}&&document.getElementById("download-name").textContent==="note.txt"&&!${visible("new-button")}`);
    await follow("link to a folder in a shared one",inIt.Inner);await until("a link opens a folder in a shared folder",`${title}==="Inner"&&${ready}&&!${visible("new-button")}`);
    await follow("link to the shared folder",sharedFile);await until("a link opens the shared folder",`${title}==="For Bob"&&(${entries}).join()==="Inner,note.txt"&&${ready}`);
    await follow("link to the whole space",sharedFile.split("!")[0]);await until("a link above the shared folder is refused",`${text}?.startsWith("This link leads to something")&&${title}==="Dashboard"&&${ready}`);
  });
  await change("alice",async()=>{
    await share("For Bob",2);await evaluate('(()=>{const s=document.querySelector("#share-people select");s.value="edit";s.dispatchEvent(new Event("change"));})()');
    await until("bob may change it now",shareSays("Fixture Bob: can change."));await shareDone();
  });
  await change("bob",async()=>{
    await click("go-shared");await until("bob can change",`(${entries}).join()==="For Bob"&&${about}==="from Fixture Alice · can change"&&${ready}`);
    await enter("For Bob");await until("bob can add",`${title}==="For Bob"&&${ready}&&${visible("new-button")}`);
    await make("From Bob");await upload("bob.txt",3000);await until("bob uploads",`(${entries}).includes("bob.txt")&&${ready}`);
    await replaceWith("bob.txt",3500);await until("bob uploads a new version",says("New version uploaded: bob.txt."));
    await evaluate(`[...document.querySelectorAll("#entries .drive-manage")].find(b=>b.getAttribute("aria-label")==="Actions for bob.txt").click()`);
    check("only the owner is offered earlier versions",await evaluate(`document.querySelector('#item-menu [data-act="versions"]').hidden&&!document.querySelector('#item-menu [data-act="replace"]').hidden`));
    await evaluate('document.getElementById("item-menu").hidePopover()');await delay(300);
    await rename("bob.txt","bob 2.txt");await until("bob renames",`(${entries}).includes("bob 2.txt")&&!(${entries}).includes("bob.txt")&&${ready}`);
    await manage("note.txt","delete");await until("bob deletes",says("Moved to the trash of Fixture Alice: note.txt",`!(${entries}).includes("note.txt")`));
    await openTrash();await until("it is not in his trash",`${ready}&&document.querySelectorAll("#trash-entries .drive-entry").length===0&&${binEmpty}`);
  });
  await change("alice",async()=>{
    await openTrash();await until("alice finds it in her trash",`${ready}&&[...document.querySelectorAll("#trash-entries .drive-name")].some(e=>e.textContent==="note.txt")`);
    await restore("note.txt");await until("alice gets it back",says("Restored: note.txt"));
    await goBack();await until("alice is in her files",`${title}==="My files"&&${ready}`);await enter("For Bob");
    await until("alice sees the work of bob",`(${entries}).join()==="From Bob,Inner,bob 2.txt,note.txt"&&${ready}`);
    await versions("bob 2.txt","3.5 KB,3 KB");await versionsDone();
    await goBack();await until("alice is in her files again",`${title}==="My files"&&${ready}`);
    await share("For Bob",2);await evaluate('document.querySelector("#share-people button").click()');await until("bob is removed",`${shareSays("Fixture Bob can no longer open it.")}&&(${people}).join()==="You: Owner"`);await shareDone();
  });
  await change("bob",async()=>{
    await click("go-shared");await until("nothing is shared any more",`${title}==="Shared with me"&&(${entries}).length===0&&${visible("folder-empty")}&&${ready}`);
    check("the server refuses it as well",[403,404].includes(await evaluate(`fetch("/dav/spaces/"+encodeURIComponent(${JSON.stringify(sharedFile)}),{headers:{Authorization:${JSON.stringify(bearer)}}}).then(r=>r.status)`)));
  });
  await change("alice",async()=>{
    await manage("For Bob","delete");await until("alice deletes the folder",says("Moved to trash: For Bob"));
    await openTrash();await until("it is in the trash",`${ready}&&[...document.querySelectorAll("#trash-entries .drive-name")].some(e=>e.textContent==="For Bob")`);
    await evaluate(`[...document.querySelectorAll("#trash-entries button")].find(b=>b.getAttribute("aria-label")==="Delete forever: For Bob").click()`);await click("trash-purge");
    await until("and gone",says("Deleted forever: For Bob"));
    // Earlier versions. The first content is the present one again at the end, and the
    // backup has to bring back the version as well.
    await goBack();await until("alice is back once more",`${title}==="My files"&&${ready}`);await enter(folderName);
    await until("the first folder once more",`${title}==="${folderName}"&&(${entries}).includes("${fileName}")&&${ready}`);
    await versions(fileName,"8.4 MB");check("there are no versions yet",await evaluate(versionSays("There are no earlier versions yet.")));await versionsDone();
    await replaceWith(fileName,5000);await until("the content before is kept",says("New version uploaded: "+fileName+". The earlier one is kept."));
    await replaceWith(fileName,6000);await until("and once more",says("New version uploaded: "+fileName+". The earlier one is kept.",`document.querySelector("#entries .drive-size").textContent==="6 KB"`));
    await versions(fileName,"6 KB,5 KB,8.4 MB");
    await until("the page says how long",'document.getElementById("versions-days").textContent===" for 90 days"');
    await versionPress(2,"Download");await until("a version has the content it had",versionSays("Downloaded: "),60);
    await versionPress(2,"Restore");await until("the first content is restored",versionSays("Restored: the version of "),60);await versionsDone();
    await downloadAndCompare("restored version");
    await versions(fileName,"8.4 MB,6 KB,5 KB");await versionsDone();
  });
  }
  check("no script errors",problems.length===0,problems);
}catch(error){check("completed",false,error.message);}
finally{
  socket?.close();
  if(browser.exitCode===null){const gone=new Promise(ok=>browser.once("exit",ok));browser.kill();await gone;}
  await rm(profile,{recursive:true,force:true,maxRetries:5});
}
if(failures){console.error("error: "+failures+" browser checks failed");process.exit(1);}
