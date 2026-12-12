// SPDX-License-Identifier: Apache-2.0
import { applyTheme } from "./gc-ui/foundation.js";
import { checkIntegrity } from "./integrity.mjs";
applyTheme(document.documentElement, { mode:"auto", accent:"neutral" });
const $ = id => document.getElementById(id);
const form=$("verify-form"), file=$("file"), expected=$("expected"), status=$("status"), result=$("result");
function announce(message, kind="info") {
  status.textContent=message;
  status.dataset.kind=kind;
}
function resetResult() {
  result.hidden=true;
  $("digest").textContent="";
  $("size").textContent="";
  announce("Choose a file to begin.");
}
file.addEventListener("change",resetResult);
expected.addEventListener("input",resetResult);
$("clear").addEventListener("click",()=>{form.reset();resetResult();});
form.addEventListener("submit",async event=>{
  event.preventDefault();
  if ($("run").disabled) return;
  resetResult();
  if (!file.files?.[0]) return;
  const selected=file.files[0], wanted=expected.value;
  for (const el of [file,expected,$("run"),$("clear")]) el.disabled=true;
  form.setAttribute("aria-busy","true");
  announce("Checking file…");
  try {
    const info=await checkIntegrity(selected,wanted);
    $("digest").textContent=info.digest;
    $("size").textContent=info.bytes.toLocaleString()+" bytes";
    result.hidden=false;
    announce(info.match===null?"Fingerprint calculated.":info.match?"Verified — fingerprint matches.":"Mismatch — fingerprint does not match.",info.match===false?"negative":info.match?"positive":"info");
  } catch (error) {
    announce(error instanceof Error ? error.message : "Unable to read this file.","negative");
  } finally {
    for (const el of [file,expected,$("run"),$("clear")]) el.disabled=false;
    form.removeAttribute("aria-busy");
  }
});
