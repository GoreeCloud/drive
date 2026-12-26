// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { cp, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startStaticHost, loadStaticHandler } from "../static-host.mjs";

test("standalone host admits static files only on literal loopback origin",async t=>{
  const server=await startStaticHost();
  t.after(()=>new Promise(ok=>server.close(ok)));
  assert.equal(server.address().address,"127.0.0.1");
  const port=server.address().port;
  const send=(path,method="GET",host="127.0.0.1:"+port)=>new Promise((ok,fail)=>{
    const req=request({host:"127.0.0.1",port,path,method,headers:{Host:host}},res=>{
      const chunks=[];res.on("data",x=>chunks.push(x));
      res.on("end",()=>ok({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
    }); req.on("error",fail);req.end();
  });
  const page=await send("/");
  assert.equal(page.status,200);
  assert.match(page.body.toString(),/GoreeCloud Drive/);
  assert.equal(page.headers["cache-control"],"no-store");
  assert.equal(page.headers["x-frame-options"],"DENY");
  assert.equal(page.headers["x-content-type-options"],"nosniff");
  assert.match(page.headers["content-security-policy"],/frame-ancestors 'none'/);
  assert.equal((await send("/explorer.html")).status,200);
  assert.match((await send("/app.mjs")).headers["content-type"],/javascript/);
  assert.match((await send("/gc-ui/tokens.css")).headers["content-type"],/css/);
  const head=await send("/","HEAD");
  assert.equal(head.status,200);assert.equal(head.body.length,0);
  assert.equal(head.headers["content-length"],String(page.body.length));
  for (const path of ["/graph/v1.0/me/drives","/dav/spaces/fixture","/data/fixture","/unknown","/gc-ui/","/../package.json","/%2e%2e/package.json","/index.html?x=1","/.env","/gc-ui/foundation.d.ts","http://127.0.0.1/"]) {
    const r=await send(path);assert.equal(r.status,404,path);assert.equal(r.body.length,0);
  }
  for(const method of ["POST","PUT","PATCH","DELETE","MKCOL"]) assert.equal((await send("/",method)).status,405);
  assert.equal((await send("/","GET","untrusted.invalid")).status,421);
});

test("asset snapshot ignores extras and refuses altered UI or symlink assets",async t=>{
  const root=await mkdtemp(join(tmpdir(),"drive-static-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await cp(fileURLToPath(new URL("../dist",import.meta.url)),root,{recursive:true});
  await writeFile(join(root,"unexpected.txt"),"synthetic private fixture");
  const handler=await loadStaticHandler(root);
  assert.equal(typeof handler,"function");
  await writeFile(join(root,"gc-ui","tokens.css"),"tampered fixture");
  await assert.rejects(loadStaticHandler(root),/UI asset mismatch/);
  await rm(join(root,"index.html"));
  await symlink(join(root,"unexpected.txt"),join(root,"index.html"));
  await assert.rejects(loadStaticHandler(root),/invalid static asset/);
});
