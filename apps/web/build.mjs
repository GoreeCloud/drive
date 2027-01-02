// SPDX-License-Identifier: Apache-2.0
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
const ui = join(root, "../../third_party/gc-ui");
const source = JSON.parse(await readFile(join(ui, "SOURCE.json"), "utf8"));
for (const [name, digest] of Object.entries(source.files)) {
  const actual = createHash("sha256").update(await readFile(join(ui, name))).digest("hex");
  if (actual !== digest) throw Error("GC UI source mismatch: " + name);
}
const oauth = join(root, "../../third_party/oauth4webapi");
const oauthSource = JSON.parse(await readFile(join(oauth, "SOURCE.json"), "utf8"));
for (const [name, digest] of Object.entries(oauthSource.files)) {
  const actual = createHash("sha256").update(await readFile(join(oauth, name))).digest("hex");
  if (actual !== digest) throw Error("oauth4webapi source mismatch: " + name);
}
const brand = join(root, "../../third_party/brand-assets");
const brandSource = JSON.parse(await readFile(join(brand, "SOURCE.json"), "utf8"));
for (const [name, digest] of Object.entries(brandSource.files)) {
  const actual = createHash("sha256").update(await readFile(join(brand, name))).digest("hex");
  if (actual !== digest) throw Error("Brand asset mismatch: " + name);
}
const mark = join(root, "../../third_party/goreemark");
const markSource = JSON.parse(await readFile(join(mark, "SOURCE.json"), "utf8"));
for (const [name, digest] of Object.entries(markSource.files)) {
  const bytes = await readFile(join(mark, name)).catch(() => { throw Error("Run third_party/goreemark/get.sh first: " + name + " is not here."); });
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== digest) throw Error("GoreeMark mismatch: " + name);
}
const icons = join(root, "../../third_party/phosphor");
for (const [name, digest] of Object.entries(JSON.parse(await readFile(join(icons, "SOURCE.json"), "utf8")).made)) {
  const bytes = await readFile(join(root, "../..", name)).catch(() => null);
  // The source of the Android app is not there when only the page is built.
  if (bytes && createHash("sha256").update(bytes).digest("hex") !== digest) throw Error("Made by third_party/phosphor/make.mjs, not by hand: " + name);
}
const output = join(root, "dist");
await mkdir(output, { recursive: true });
await cp(join(root, "src"), output, { recursive: true });
await cp(join(ui, "src"), join(output, "gc-ui"), { recursive: true });
await cp(join(ui, "LICENSE"), join(output, "gc-ui", "LICENSE"));
await mkdir(join(output, "vendor"), { recursive: true });
await cp(join(oauth, "index.js"), join(output, "vendor", "oauth4webapi.js"));
await cp(join(oauth, "LICENSE.md"), join(output, "vendor", "oauth4webapi.LICENSE.md"));
await cp(join(icons, "LICENSE"), join(output, "vendor", "phosphor.LICENSE.txt"));
await cp(join(mark, "goreemark_web.wasm"), join(output, "vendor", "goreemark.wasm"));
await cp(join(mark, "NOTICES.txt"), join(output, "vendor", "goreemark.NOTICES.txt"));
await cp(join(mark, "LICENSE"), join(output, "vendor", "goreemark.LICENSE.txt"));
await mkdir(join(output, "brand"), { recursive: true });
for (const name of Object.keys(brandSource.files)) await cp(join(brand, name), join(output, "brand", name));
// Some programs ask for this address only.
await cp(join(brand, "favicon.ico"), join(output, "favicon.ico"));
await cp(join(root, "../../LICENSE"), join(output, "LICENSE"));
await writeFile(join(output, "gc-ui", "SOURCE.json"), JSON.stringify(source, null, 2)+"\n");
// The drawing for a broken connection is one file, and part of both pages that show it.
const away=(await readFile(join(root,"src/art/away.svg"),"utf8")).trim();
for (const name of ["explorer.html","offline.html"]) {
  const page=await readFile(join(output,name),"utf8");
  if (page.split("<!--away-->").length!==2) throw Error("No place for the drawing: "+name);
  await writeFile(join(output,name),page.replace("<!--away-->",()=>away));
}
// What the page says about itself. Without a known revision it says so.
const {REVISION="",BUILT="",WITHDRAW_OFFLINE=""}=process.env;
const info=JSON.stringify({revision:/^[0-9a-f]{40}$/.test(REVISION)?REVISION:"unknown",built:/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(BUILT)?BUILT:null});
await writeFile(join(output, "build.json"), info+"\n");
await writeFile(join(output, "build-info.mjs"), "// SPDX-License-Identifier: Apache-2.0\nexport default "+info+";\n");
// What a device keeps for the time without a connection. Any change makes a new version.
const kept={};
for (const name of ["offline.html","offline.mjs","drive.css","gc-ui/tokens.css","gc-ui/components.css","brand/app-icon-small.svg"])
  kept["/"+name]="sha256-"+createHash("sha256").update(await readFile(join(output,name))).digest("base64");
const worker=await readFile(join(root,"src/worker.js"),"utf8"),files=JSON.stringify(kept,null,2);
const version=createHash("sha256").update(worker+files).digest("hex").slice(0,12);
await writeFile(join(output,"worker.js"),WITHDRAW_OFFLINE==="1"?await readFile(join(root,"src/withdrawn.js"),"utf8"):worker.replace("$VERSION",version).replace("$FILES",()=>files));
console.log("Built Drive web client against GC UI " + source.revision);
