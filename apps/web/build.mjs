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
const output = join(root, "dist");
await mkdir(output, { recursive: true });
await cp(join(root, "src"), output, { recursive: true });
await cp(join(ui, "src"), join(output, "gc-ui"), { recursive: true });
await cp(join(ui, "LICENSE"), join(output, "gc-ui", "LICENSE"));
await mkdir(join(output, "vendor"), { recursive: true });
await cp(join(oauth, "index.js"), join(output, "vendor", "oauth4webapi.js"));
await cp(join(oauth, "LICENSE.md"), join(output, "vendor", "oauth4webapi.LICENSE.md"));
await mkdir(join(output, "brand"), { recursive: true });
for (const name of Object.keys(brandSource.files)) await cp(join(brand, name), join(output, "brand", name));
// Some programs ask for this address only.
await cp(join(brand, "favicon.ico"), join(output, "favicon.ico"));
await cp(join(root, "../../LICENSE"), join(output, "LICENSE"));
await writeFile(join(output, "gc-ui", "SOURCE.json"), JSON.stringify(source, null, 2)+"\n");
// What the page says about itself. Without a known revision it says so.
const {REVISION="",BUILT=""}=process.env;
const info=JSON.stringify({revision:/^[0-9a-f]{40}$/.test(REVISION)?REVISION:"unknown",built:/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(BUILT)?BUILT:null});
await writeFile(join(output, "build.json"), info+"\n");
await writeFile(join(output, "build-info.mjs"), "// SPDX-License-Identifier: Apache-2.0\nexport default "+info+";\n");
console.log("Built Drive web client against GC UI " + source.revision);
