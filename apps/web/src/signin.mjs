// SPDX-License-Identifier: Apache-2.0
// Browser sign-in: OpenID Connect authorization code flow with PKCE. The
// protocol work is done by the vendored oauth4webapi. Tokens stay in memory;
// only the single-use values that must survive the redirect are stored.
import * as oauth from "./vendor/oauth4webapi.js";

const PENDING="drive-signin-pending";
// Holds no secret: after a reload, sign-in may continue without a tap.
const RETURNING="drive-returning";
export const rememberSession=(storage=sessionStorage)=>{try{storage.setItem(RETURNING,"1");}catch{}};
export function takeSession(storage=sessionStorage){
  try{const seen=storage.getItem(RETURNING)==="1";storage.removeItem(RETURNING);return seen;}catch{return false;}
}
const PENDING_LIFETIME=10*60*1000;
const REL="http://openid.net/specs/connect/1.0/issuer";
const CLIENT_ID="http://opencloud.eu/ns/oidc/client_id";
const SCOPES="http://opencloud.eu/ns/oidc/scopes";
const MAX_RENEWAL_MARGIN=60;

export class SignInError extends Error {
  constructor(code,message){super(message);this.code=code;}
}
const fail=(code,message)=>{throw new SignInError(code,message);};
const isEndpoint=value=>{
  try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&!u.hash;}catch{return false;}
};
export const redirectUri=origin=>origin+"/explorer.html";

// Ask this Drive which provider and client to use. Returns null when the host
// does not offer sign-in, as the local development host.
export async function discoverSignIn({origin,fetcher=(...a)=>fetch(...a),signal=AbortSignal.timeout(15000),pause=400}){
  const ask=path=>fetcher(origin+path,{headers:{Accept:"application/json"},credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal});
  // A single lost request must not leave the page without a way to sign in. Reading is safe to repeat.
  const get=async path=>{
    for(let n=1;;n++){
      try{return await ask(path);}
      catch{if(n===3||signal.aborted)fail("network","Drive is not reachable. Reload to try again.");}
      await new Promise(resolve=>setTimeout(resolve,n*pause));
    }
  };
  const response=await get("/.well-known/webfinger?"+new URLSearchParams({resource:origin,rel:REL,platform:"web"}));
  if(response.status===404)return null;
  if(response.status!==200)fail("unavailable","Sign-in is not available right now.");
  let as,issuer,clientId,scopes;
  try{
    const document=await response.json();
    issuer=document.links.find(link=>link.rel===REL).href;
    clientId=document.properties[CLIENT_ID];
    scopes=document.properties[SCOPES];
    if(!isEndpoint(issuer)||typeof clientId!=="string"||!clientId||!Array.isArray(scopes)||
      !scopes.includes("openid")||scopes.some(s=>typeof s!=="string"||!/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(s)))throw Error();
    as=await oauth.processDiscoveryResponse(new URL(issuer),await get("/.well-known/openid-configuration"));
    if(!isEndpoint(as.authorization_endpoint)||!isEndpoint(as.token_endpoint)||
      (as.end_session_endpoint!==undefined&&!isEndpoint(as.end_session_endpoint))||
      (as.code_challenge_methods_supported&&!as.code_challenge_methods_supported.includes("S256")))throw Error();
  }catch(error){if(error.code==="network")throw error;fail("configuration","The sign-in configuration of this Drive is not valid.");}
  return Object.freeze({origin,as,clientId,scopes:Object.freeze([...scopes])});
}

// Returns the provider address to navigate to.
export async function beginSignIn(config,{storage=sessionStorage,now=Date.now()}={}){
  const verifier=oauth.generateRandomCodeVerifier(),state=oauth.generateRandomState(),nonce=oauth.generateRandomNonce();
  const url=new URL(config.as.authorization_endpoint);
  for(const [name,value] of Object.entries({
    response_type:"code",client_id:config.clientId,redirect_uri:redirectUri(config.origin),scope:config.scopes.join(" "),
    state,nonce,code_challenge:await oauth.calculatePKCECodeChallenge(verifier),code_challenge_method:"S256",
  }))url.searchParams.set(name,value);
  storage.setItem(PENDING,JSON.stringify({verifier,state,nonce,issuer:config.as.issuer,clientId:config.clientId,started:now}));
  return url.href;
}

export const isSignInResponse=url=>["code","error","state"].some(name=>new URL(url).searchParams.has(name));

// Only shown on the page, never used to decide anything.
function displayName(claims){
  const name=[claims?.name,claims?.preferred_username].find(v=>typeof v==="string"&&v.trim());
  return name?name.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu,"").trim().slice(0,100):"";
}
function session(result,subject,now,previous){
  if(typeof result.expires_in!=="number"||!(result.expires_in>0))fail("refused","The provider did not limit the session.");
  // The token type and the response itself were validated by the library.
  return Object.freeze({
    accessToken:result.access_token,refreshToken:result.refresh_token??previous?.refreshToken??null,subject,
    name:displayName(oauth.getValidatedIdTokenClaims(result))||(previous?.name??""),
    expiresAt:now+result.expires_in*1000,
    renewAt:now+(result.expires_in-Math.min(MAX_RENEWAL_MARGIN,result.expires_in/2))*1000,
  });
}
const options=fetcher=>({
  signal:()=>AbortSignal.timeout(15000),
  [oauth.customFetch]:(url,init)=>fetcher(url,{...init,credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer"}),
});

// Exchange the provider's response. Stored values are removed before use, so
// neither a repeated nor an unsolicited response can be completed.
export async function completeSignIn(config,url,{storage=sessionStorage,fetcher=(...a)=>fetch(...a),now=()=>Date.now()}={}){
  let pending=null;
  try{pending=JSON.parse(storage.getItem(PENDING));}catch{}
  storage.removeItem(PENDING);
  const age=now()-pending?.started;
  if(!pending||!(age>=0&&age<=PENDING_LIFETIME)||pending.issuer!==config.as.issuer||pending.clientId!==config.clientId)
    fail("refused","This sign-in was not started here or has expired. Sign in again.");
  const client={client_id:config.clientId};
  try{
    const parameters=oauth.validateAuthResponse(config.as,client,new URL(url),pending.state);
    const response=await oauth.authorizationCodeGrantRequest(config.as,client,oauth.None(),parameters,redirectUri(config.origin),pending.verifier,options(fetcher));
    const result=await oauth.processAuthorizationCodeResponse(config.as,client,response,{expectedNonce:pending.nonce,requireIdToken:true});
    return session(result,oauth.getValidatedIdTokenClaims(result).sub,now());
  }catch(error){
    if(error instanceof SignInError)throw error;
    if(error instanceof oauth.AuthorizationResponseError&&error.error==="access_denied")fail("refused","Sign-in was cancelled or refused by the provider.");
    fail("refused","Sign-in could not be completed. Sign in again.");
  }
}

// Renew with a refresh token held in memory. "network" may be retried while
// the current token is valid; anything else ends the session.
export async function renewSession(config,current,{fetcher=(...a)=>fetch(...a),now=()=>Date.now()}={}){
  if(!current.refreshToken)fail("refused","The session cannot be renewed.");
  const client={client_id:config.clientId};
  let response;
  try{response=await oauth.refreshTokenGrantRequest(config.as,client,oauth.None(),current.refreshToken,options(fetcher));}
  catch{fail("network","The provider is not reachable.");}
  if(response.status===429||response.status>=500)fail("network","The provider is not available.");
  // An answer that broke off says nothing about the session.
  try{await response.clone().arrayBuffer();}catch{fail("network","The provider is not reachable.");}
  let result;
  try{result=await oauth.processRefreshTokenResponse(config.as,client,response);}
  catch{fail("refused","The provider ended the session.");}
  const claims=oauth.getValidatedIdTokenClaims(result);
  if(claims&&claims.sub!==current.subject)fail("refused","The provider returned a different account.");
  return session(result,current.subject,now(),current);
}

// Provider sign-out address, or null if the provider has none.
export function signOutUrl(config){
  if(!config.as.end_session_endpoint)return null;
  const url=new URL(config.as.end_session_endpoint);
  url.searchParams.set("client_id",config.clientId);
  url.searchParams.set("post_logout_redirect_uri",redirectUri(config.origin));
  return url.href;
}
