const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../src/core.js");
test("Repair line breaks and ligatures while retaining inline hyphens",()=>{
  assert.equal(core.clean("  sci-\nentific  ofﬁce\nwell-known\u0000 "),"scientific office well-known");
});
test("Split by physical paragraphs or large line gaps, preserve coordinates",()=>{
  const rows=core.paragraphs([
    {c:"Title",rect:[4,90,60,110],lineBreakAfter:true},
    {c:"In",rect:[4,50,20,60],spaceAfter:true},
    {c:"detail",rect:[10,50,60,60],lineBreakAfter:true},
    {c:"today.",rect:[10,38,70,48],paragraphBreakAfter:true},
    {c:"X",ignorable:true},
    {c:"Remark",rect:[15,20,56,30]}
  ]);
  assert.deepEqual(rows.map(r=>r.text),["Title","In detail today.","Remark"]);
  assert.deepEqual(rows[1].point,[4,60]);assert.equal(rows[0].size,20);
});
test("Split at sentences, protect surrogate pairs",()=>{
  const input="A word. ".repeat(340)+"🔬".repeat(1401);
  const parts=core.chunks(input,101);
  assert.ok(parts.length>10);
  assert.ok(parts.every(t=>t.length<=101&&t.isWellFormed()));
  assert.equal(parts.join("").replaceAll(" ",""),input.replaceAll(" ",""));
});
test("Do not send isolated numbers or URLs to the model",()=>{
  const plan=core.plan([{text:"123"},{text:"See Appendix."},{text:"https://example.org"}],"fast");
  assert.equal(plan.tasks.length,1);plan.tasks[0].save("见附录。");
  assert.deepEqual(plan.result().map(x=>x.text),["123","见附录。","https://example.org"]);
});
test("Queue starts at current page and wraps past completed and failed pages",()=>{
  assert.equal(core.nextPage(["pending","done","pending","failed"],1),2);
  assert.equal(core.nextPage(["pending","done","pending","failed"],3),0);
  assert.equal(core.nextPage(["done","blank","failed"],1),-1);
});
test("Scroll projection keeps pages and fractional position in both directions",()=>{
  const a=[0,921,1800,3542],b=[0,610,2119,2900];
  for(let px=0;px<=4200;px++){
    const pos=core.locate(4,i=>a[i],px,4200);
    const y=core.project(4,i=>b[i],pos,3770);
    const q=core.locate(4,i=>b[i],y,3770);
    assert.equal(pos.index,q.index);
    assert.ok(Math.abs(core.project(4,i=>a[i],q,4200)-px)<.00001);
  }
});
test("A one-page document can fit entirely in the viewport",()=>{
  assert.deepEqual(core.locate(1,()=>0,0,0),{index:0,fraction:0});
  assert.equal(core.project(1,()=>0,{index:0,fraction:.7},0),0);
});
