// SPDX-License-Identifier: Apache-2.0
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { join, resolve, sep, extname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("../dist/", import.meta.url));
const profile = await mkdtemp(join(tmpdir(),"drive-browser-"));
const server = createServer(async (req,res)=>{
  try {
    if (req.method !== "GET") throw Error("method");
    const path = resolve(root, "." + new URL(req.url,"http://localhost").pathname);
    if (!path.startsWith(resolve(root)+sep)) throw Error("scope");
    const mime = {".html":"text/html",".css":"text/css",".js":"text/javascript",".mjs":"text/javascript"};
    const bytes=await readFile(path);
    res.writeHead(200,{"Content-Type":mime[extname(path)]||"application/octet-stream","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"});
    res.end(bytes);
  } catch { if (!res.headersSent) res.writeHead(404); res.end(); }
});
let browser, socket;
try {
  await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
  const base="http://127.0.0.1:"+server.address().port;
  browser=spawn(process.env.GC_CHROME_BIN||"google-chrome",["--headless=new","--disable-gpu","--disable-dev-shm-usage","--disable-background-networking","--no-proxy-server","--no-first-run","--no-default-browser-check","--disable-extensions","--remote-debugging-address=127.0.0.1","--remote-debugging-port=0","--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
  let launchError; browser.on("error",err=>{launchError=err;});
  let pages;
  for(let i=0;i<150;i++){
    if(launchError)throw launchError;
    if(browser.exitCode!==null)throw Error("Chrome exited before test");
    try {
      const port=Number((await readFile(join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0]);
      pages=await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();
      if(pages.length)break;
    } catch {}
    await delay(100);
  }
  assert.ok(pages?.length,"DevTools unavailable");
  socket=new WebSocket(pages.find(p=>p.type==="page").webSocketDebuggerUrl);
  await new Promise((ok,fail)=>{socket.addEventListener("open",ok,{once:true});socket.addEventListener("error",fail,{once:true});});
  let id=0;
  const pending=new Map();
  socket.addEventListener("message",event=>{
    const m=JSON.parse(event.data);const p=pending.get(m.id);
    if(p){pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}
  });
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{
    const n=++id;
    const timer=setTimeout(()=>{pending.delete(n);reject(Error(method+" timeout"));},30000);
    pending.set(n,{resolve,reject,timer});socket.send(JSON.stringify({id:n,method,params}));
  });
  await cdp("Page.enable");
  await cdp("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await cdp("Page.navigate",{url:base+"/index.html"});
  const evaluate=async expression=>{
    const r=await cdp("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.text);
    return r.result.value;
  };
  let ready=false;
  for(let i=0;i<100;i++){
    ready=await evaluate('document.readyState==="complete" && !!document.querySelector("#verify-form")');
    if(ready)break;
    await delay(100);
  }
  assert.ok(ready,"App did not load");
  const result=await evaluate(String.raw`(async()=>{
    const $=id=>document.getElementById(id);
    const input=$("file"), expected=$("expected"), abc="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    const wait=async()=>{for(let i=0;i<100;i++){if(!$("run").disabled)return;await new Promise(r=>setTimeout(r,30));}throw Error("check timeout");};
    const setFile=()=>{const data=new DataTransfer();data.items.add(new File(["abc"],"fixture.txt"));input.files=data.files;input.dispatchEvent(new Event("change"));};
    setFile();$("run").click();await wait();
    const calculated=$("digest").textContent===abc && !$("result").hidden;
    expected.value=abc;expected.dispatchEvent(new Event("input"));$("run").click();await wait();
    const verified=$("status").dataset.kind==="positive";
    expected.value="0".repeat(64);expected.dispatchEvent(new Event("input"));$("run").click();await wait();
    const mismatch=$("status").dataset.kind==="negative";
    $("clear").click();
    return {calculated,verified,mismatch,cleared:$("result").hidden&&input.files.length===0&&$("digest").textContent==="",noOverflow:document.documentElement.scrollWidth<=innerWidth,secure:isSecureContext,styled:getComputedStyle($("run")).minBlockSize!=="auto"};
  })()`);
  assert.deepEqual(result,{calculated:true,verified:true,mismatch:true,cleared:true,noOverflow:true,secure:true,styled:true});
  console.log("Chromium mobile-width smoke: digest, verified, mismatch, clear, layout, secure context and shared styling PASS");
} finally {
  socket?.close();
  if(browser && browser.exitCode===null) {browser.kill("SIGTERM");for(let i=0;i<20&&browser.exitCode===null;i++)await delay(100);if(browser.exitCode===null)browser.kill("SIGKILL");}
  await new Promise(ok=>server.close(ok));
  await rm(profile,{recursive:true,force:true});
}
