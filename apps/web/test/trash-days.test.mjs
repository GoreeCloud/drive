// SPDX-License-Identifier: Apache-2.0
import {test} from "node:test";
import assert from "node:assert/strict";
import {daysLeft} from "../dist/trash.mjs";
test("the days which something stays in the trash",()=>{
  const now=Date.UTC(2026,11,27,12),day=864e5;
  for(const [ago,left] of [[0,90],[.1,90],[1,89],[89.5,1],[90,0],[200,0]])assert.equal(daysLeft(now-ago*day,90,now),left,String(ago));
});
