import {test} from "node:test";
import assert from "node:assert/strict";
import {plainTextPreview} from "../src/preview.mjs";
test("plain text preserves markup as literal content",async()=>assert.equal(await plainTextPreview(new Blob(["<script>alert(1)</script>\nCafé"])),"<script>alert(1)</script>\nCafé"));
test("invalid UTF-8 and invisible controls rejected",async()=>{
 for(const bytes of [new Uint8Array([0xff]),"a\u0000b","a\u202eb"])
  await assert.rejects(plainTextPreview(new Blob([bytes])));
});
test("preview size bounded",async()=>await assert.rejects(plainTextPreview(new Blob([new Uint8Array(65537)]))));
