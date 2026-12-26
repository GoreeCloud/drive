// SPDX-License-Identifier: Apache-2.0
// Starts a real browser for a check, with a profile of its own that is deleted at the
// end. Set DRIVE_SHOTS to a folder to keep pictures.
import {spawn} from "node:child_process";
import {readFile,writeFile,mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {setTimeout as delay} from "node:timers/promises";
export async function startChromium(name){
  const profile=await mkdtemp(join(tmpdir(),"drive-"+name+"-")),shots=process.env.DRIVE_SHOTS,errors=[],pending=new Map();let socket,number=0,launchError,pages;
  const browser=spawn(process.env.GC_CHROME_BIN||"google-chrome",["--headless=new","--disable-gpu","--disable-dev-shm-usage","--disable-background-networking","--no-proxy-server","--no-first-run","--no-default-browser-check","--disable-extensions","--remote-debugging-address=127.0.0.1","--remote-debugging-port=0","--user-data-dir="+profile,...(process.getuid?.()===0?["--no-sandbox"]:[]),"about:blank"],{stdio:"ignore"});
  browser.on("error",error=>{launchError=error;});
  const stop=async()=>{
    socket?.close();
    if(browser.exitCode===null){browser.kill("SIGTERM");for(let i=0;i<20&&browser.exitCode===null;i++)await delay(100);if(browser.exitCode===null)browser.kill("SIGKILL");}
    await rm(profile,{recursive:true,force:true,maxRetries:20,retryDelay:250});
  };
  try{
    for(let i=0;i<150&&!pages?.length;i++){
      if(launchError)throw launchError;
      try{const port=Number((await readFile(join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0]);pages=await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();}catch{}
      await delay(100);
    }
    socket=new WebSocket(pages.find(p=>p.type==="page").webSocketDebuggerUrl);
    await new Promise((ok,fail)=>{socket.addEventListener("open",ok,{once:true});socket.addEventListener("error",fail,{once:true});});
  }catch(error){await stop();throw error;}
  socket.addEventListener("message",event=>{
    const m=JSON.parse(event.data),p=pending.get(m.id);
    if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}
    if(m.method==="Runtime.exceptionThrown")errors.push(m.params.exceptionDetails.exception?.description??m.params.exceptionDetails.text);
  });
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++number;pending.set(id,{resolve,reject});setTimeout(()=>{if(pending.delete(id))reject(Error(method+" timeout"));},30000).unref();socket.send(JSON.stringify({id,method,params}));});
  const evaluate=async expression=>{const r=await cdp("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
  await cdp("Page.enable");await cdp("Runtime.enable");
  return {
    cdp,evaluate,errors,stop,
    until:async(what,expression,tell='""')=>{for(let i=0;i<200;i++){if(await evaluate(`!!(${expression})`))return;await delay(40);}throw Error("not reached: "+what+" — "+errors.join("; ")+" — "+await evaluate(tell));},
    click:id=>evaluate(`document.getElementById("${id}").click()`),
    screen:(width,height,mobile=false,scale=1)=>cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:scale,mobile}),
    scheme:value=>cdp("Emulation.setEmulatedMedia",{features:value?[{name:"prefers-color-scheme",value}]:[]}),
    shot:async name=>{if(!shots)return;await delay(500);await writeFile(join(shots,name+".png"),Buffer.from((await cdp("Page.captureScreenshot",{format:"png"})).data,"base64"));},
    // A real press of the mouse in the middle of what the expression finds.
    press:async(expression,button="left",modifiers=0)=>{
      const [x,y]=await evaluate(`(()=>{const e=${expression};e.scrollIntoView({block:"nearest"});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2];})()`);
      for(const type of ["mousePressed","mouseReleased"])await cdp("Input.dispatchMouseEvent",{type,x,y,button,modifiers,clickCount:1});
    },
    key:async(name,code=name==="Escape"?27:name==="Tab"?9:name===" "?32:0)=>{for(const type of ["keyDown","keyUp"])await cdp("Input.dispatchKeyEvent",{type,key:name,code:name===" "?"Space":name,windowsVirtualKeyCode:code,...(name===" "&&type==="keyDown"?{text:" "}:{})});},
  };
}
