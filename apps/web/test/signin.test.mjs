// SPDX-License-Identifier: Apache-2.0
// Uses the built client: signin.mjs imports the vendored library from there.
import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {discoverSignIn,beginSignIn,completeSignIn,renewSession,signOutUrl,isSignInResponse} from "../dist/signin.mjs";
import {createGraphClient} from "../dist/graph.mjs";

const origin="https://drive.example.test",issuer="https://id.example.test/application/o/drive/",clientId="drive-web";
const {privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}});
const metadata=(change={})=>({issuer,authorization_endpoint:"https://id.example.test/authorize",token_endpoint:"https://id.example.test/token",
  end_session_endpoint:"https://id.example.test/logout",code_challenge_methods_supported:["S256"],...change});
const finger=(change={})=>({links:[{rel:"http://openid.net/specs/connect/1.0/issuer",href:issuer}],
  properties:{"http://opencloud.eu/ns/oidc/client_id":clientId,"http://opencloud.eu/ns/oidc/scopes":["openid","profile"]},...change});
const discover=(webfinger=json(finger()),document=json(metadata()))=>{
  const calls=[];
  return discoverSignIn({origin,fetcher:async(url,init)=>{calls.push({url,init});return url.includes("webfinger")?webfinger:document;}}).then(config=>({config,calls}));
};
function idToken(claims){
  const part=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
  const now=Math.floor(Date.now()/1000);
  const body=part({alg:"RS256",kid:"k"})+"."+part({iss:issuer,aud:clientId,sub:"user-1",iat:now,exp:now+300,...claims});
  return body+"."+sign("sha256",Buffer.from(body),privateKey).toString("base64url");
}
const memory=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k),size:()=>m.size,dump:()=>JSON.stringify([...m])};};
async function begun(){
  const {config}=await discover(),storage=memory();
  const address=new URL(await beginSignIn(config,{storage}));
  return {config,storage,sent:address.searchParams,address};
}
const answer=(sent,change={})=>origin+"/explorer.html?"+new URLSearchParams({code:"code-1",state:sent.get("state"),...change});
const grant=(sent,change={},claims={})=>json({access_token:"access-1",token_type:"Bearer",expires_in:300,id_token:idToken({nonce:sent.get("nonce"),...claims}),...change});

test("discovery stays on this origin and binds the provider",async()=>{
  const {config,calls}=await discover();
  assert.equal(config.clientId,clientId);assert.deepEqual(config.scopes,["openid","profile"]);assert.equal(config.as.issuer,issuer);
  for(const {url,init} of calls){assert.ok(url.startsWith(origin+"/.well-known/"));assert.equal(init.credentials,"omit");assert.equal(init.redirect,"error");}
  assert.equal(new URL(calls[0].url).searchParams.get("platform"),"web");
  assert.equal((await discover(new Response(null,{status:404}))).config,null);
  await assert.rejects(discover(new Response(null,{status:500})),e=>e.code==="unavailable");
  for(const [name,...documents] of [
    ["no provider",json({links:[]})],
    ["cleartext provider",json(finger({links:[{rel:"http://openid.net/specs/connect/1.0/issuer",href:"http://id.example.test"}]}))],
    ["no client",json(finger({properties:{"http://opencloud.eu/ns/oidc/scopes":["openid"]}}))],
    ["no openid scope",json(finger({properties:{"http://opencloud.eu/ns/oidc/client_id":clientId,"http://opencloud.eu/ns/oidc/scopes":["profile"]}}))],
    ["other issuer",json(finger()),json(metadata({issuer:"https://other.example.test"}))],
    ["cleartext token endpoint",json(finger()),json(metadata({token_endpoint:"http://id.example.test/token"}))],
    ["script authorization endpoint",json(finger()),json(metadata({authorization_endpoint:"javascript:alert(1)"}))],
    ["no S256",json(finger()),json(metadata({code_challenge_methods_supported:["plain"]}))],
  ])await assert.rejects(discover(...documents),e=>e.code==="configuration",name);
});

test("sign-in uses PKCE and exchanges the code once",async()=>{
  const {config,storage,sent,address}=await begun();
  assert.equal(address.origin+address.pathname,"https://id.example.test/authorize");
  assert.equal(sent.get("response_type"),"code");assert.equal(sent.get("code_challenge_method"),"S256");assert.equal(sent.get("redirect_uri"),origin+"/explorer.html");
  let requests=0;
  const fetcher=async(url,init)=>{
    requests++;assert.equal(String(url),"https://id.example.test/token");assert.equal(init.credentials,"omit");assert.equal(init.redirect,"error");
    const body=new URLSearchParams(init.body);
    assert.equal(body.get("code"),"code-1");assert.equal(body.get("client_id"),clientId);
    assert.equal(createHash("sha256").update(body.get("code_verifier")).digest("base64url"),sent.get("code_challenge"));
    return grant(sent,{refresh_token:"refresh-1"});
  };
  const session=await completeSignIn(config,answer(sent),{storage,fetcher});
  assert.equal(session.accessToken,"access-1");assert.equal(session.refreshToken,"refresh-1");assert.equal(session.subject,"user-1");
  assert.ok(session.renewAt<session.expiresAt);assert.equal(storage.size(),0);
  await assert.rejects(completeSignIn(config,answer(sent),{storage,fetcher}),e=>e.code==="refused");
  assert.equal(requests,1);
});

test("nothing but single-use values is stored",async()=>{
  const {storage}=await begun();
  assert.deepEqual(Object.keys(JSON.parse(JSON.parse(storage.dump())[0][1])).sort(),["clientId","issuer","nonce","started","state","verifier"]);
});

test("unsolicited, altered and late responses never reach the token endpoint",async()=>{
  const never=async()=>{throw Error("unexpected token request");};
  for(const [name,change] of [
    ["other state",{state:"other"}],["wrong issuer",{iss:"https://other.example.test"}],["provider error",{error:"access_denied"}],["implicit token",{id_token:"x"}],
  ]){
    const {config,storage,sent}=await begun();
    await assert.rejects(completeSignIn(config,answer(sent,change),{storage,fetcher:never}),e=>e.code==="refused",name);
    assert.equal(storage.size(),0,name);
  }
  const {config,storage,sent}=await begun();
  await assert.rejects(completeSignIn(config,answer(sent),{storage:memory(),fetcher:never}),e=>e.code==="refused");
  await assert.rejects(completeSignIn(config,answer(sent),{storage,fetcher:never,now:()=>Date.now()+11*60*1000}),e=>e.code==="refused");
});

test("token responses are bound to this sign-in",async()=>{
  for(const [name,response] of [
    ["other nonce",sent=>grant(sent,{},{nonce:"other"})],["other audience",sent=>grant(sent,{},{aud:"another-app"})],
    ["other issuer",sent=>grant(sent,{},{iss:"https://other.example.test"})],["expired",sent=>grant(sent,{},{exp:1})],
    ["no ID token",sent=>grant(sent,{id_token:undefined})],["no lifetime",sent=>grant(sent,{expires_in:undefined})],
    ["not a bearer token",sent=>grant(sent,{token_type:"mac"})],["refused",()=>json({error:"invalid_grant"},400)],["not JSON",()=>new Response("<html>")],
  ]){
    const {config,storage,sent}=await begun();
    await assert.rejects(completeSignIn(config,answer(sent),{storage,fetcher:async()=>response(sent)}),e=>e.code==="refused",name);
  }
});

test("renewal keeps the account and separates outage from refusal",async()=>{
  const {config,storage,sent}=await begun();
  const first=await completeSignIn(config,answer(sent),{storage,fetcher:async()=>grant(sent,{refresh_token:"refresh-1"})});
  const next=(response)=>renewSession(config,first,{fetcher:async(_url,init)=>{assert.equal(new URLSearchParams(init.body).get("refresh_token"),"refresh-1");return response();}});
  const renewed=await next(()=>json({access_token:"access-2",token_type:"Bearer",expires_in:300,refresh_token:"refresh-2",id_token:idToken({})}));
  assert.equal(renewed.accessToken,"access-2");assert.equal(renewed.refreshToken,"refresh-2");assert.equal(renewed.subject,"user-1");
  assert.equal((await next(()=>json({access_token:"access-3",token_type:"Bearer",expires_in:300}))).refreshToken,"refresh-1");
  await assert.rejects(next(()=>json({access_token:"x",token_type:"Bearer",expires_in:300,id_token:idToken({sub:"user-2"})})),e=>e.code==="refused");
  await assert.rejects(next(()=>json({error:"invalid_grant"},400)),e=>e.code==="refused");
  await assert.rejects(next(()=>new Response(null,{status:503})),e=>e.code==="network");
  await assert.rejects(next(()=>{throw Error("offline");}),e=>e.code==="network");
  // An answer that breaks off is an outage, not a refusal.
  await assert.rejects(next(()=>new Response(new ReadableStream({pull(c){c.error(Error("lost"));}}),{headers:{"Content-Type":"application/json"}})),e=>e.code==="network");
  await assert.rejects(renewSession(config,{...first,refreshToken:null}),e=>e.code==="refused");
});

test("sign-out address carries no token",async()=>{
  const {config}=await discover();
  const url=new URL(signOutUrl(config));
  assert.deepEqual([...url.searchParams.keys()],["client_id","post_logout_redirect_uri"]);
  assert.equal(signOutUrl({...config,as:metadata({end_session_endpoint:undefined})}),null);
  assert.ok(isSignInResponse(origin+"/explorer.html?error=x"));assert.ok(!isSignInResponse(origin+"/explorer.html"));
});

test("an open session continues with a renewed token",async()=>{
  const used=[];
  const client=createGraphClient({origin,token:"access-1",fetcher:async(_url,init)=>{used.push(init.headers.Authorization);return json({value:[]});}});
  await client.listSpaces();client.replaceToken("access-2");await client.listSpaces();
  assert.deepEqual(used,["Bearer access-1","Bearer access-2"]);
  assert.throws(()=>client.replaceToken("bad token"),e=>e.code==="invalid");
  client.close();assert.throws(()=>client.replaceToken("access-3"),e=>e.code==="session");
});
test("a lost request at the start is made again, and an outage is called one",async()=>{
  const links={links:[{rel:"http://openid.net/specs/connect/1.0/issuer",href:"https://identity.example.test"}],properties:{"http://opencloud.eu/ns/oidc/client_id":"web","http://opencloud.eu/ns/oidc/scopes":["openid"]}};
  const provider={issuer:"https://identity.example.test",authorization_endpoint:"https://identity.example.test/a",token_endpoint:"https://identity.example.test/t"};
  const reply=value=>new Response(JSON.stringify(value),{headers:{"Content-Type":"application/json"}});
  for(const [lost,works] of [[[1],true],[[2],true],[[1,3],true],[[1,2,3],false],[[2,3,4],false]]){
    let n=0;const ask=discoverSignIn({origin:"https://drive.example.test",pause:1,fetcher:async url=>{if(lost.includes(++n))throw Error("network");return reply(url.includes("webfinger")?links:provider);}});
    if(works)assert.equal((await ask).clientId,"web");else await assert.rejects(ask,error=>error.code==="network");
  }
});
