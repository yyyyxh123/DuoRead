const test = require("node:test");
const assert = require("node:assert/strict");
const {chunks} = require("../src/core.js");
const {sections,prepare,rank,checkAnswer,markdown,prompt} = require("../src/research.js");

const line = (text,y=655,size=12)=>({text,point:[55,y],size});
const header = line("Bilingual reading and recall",720,17);
const study=prepare([
  [header, line("We investigated reading time and the accuracy of university students.")],
  [header, line("2 Methods",695,16),line("We assigned 120 students to two groups at random.",540)],
  [header, line("3 Results",695,16),line("Reading time fell by 18 percent in the second group.",425)],
  [header, line("Limitations",695,16),line("The sample was limited to students and may not generalize.")],
  [line("References",695,16),line("Data from another study where reading time fell by 25 percent.")],
  []
],chunks);

test("Index skips repeated headings, empty pages and bibliography entries",()=>{
  assert.equal(study.docs.length,4);
  assert.equal(study.docs[1].heading,"2 Methods");
  assert.ok(!study.docs.some(d=>d.text.includes("25 percent")));
  assert.equal(rank(study,"xylophone").length,0);
  assert.deepEqual(rank(prepare([],chunks),"time"),[]);
});

test("Research questions map back to physical pages and source coordinates",()=>{
  const best=sections.map(s=>rank(study,s.query,s)[0]);
  assert.deepEqual(best.map(d=>d.page),[0,1,2,3]);
  const evidence=rank(study,"How much did reading time fall in the second group?")[0];
  assert.equal(evidence.page,2);
  assert.deepEqual(evidence.point,[55,425]);
  const query=prompt("时间变化？",[evidence]);
  assert.ok(query.includes('[1] "Reading time fell'));
  assert.ok(!query.includes("425"));
});

test("Only the first cited paragraph can populate a single claim",()=>{
  const docs=[study.docs[1],study.docs[2]];
  assert.deepEqual(checkAnswer("[1] 将120名学生随机分为2组。  \n[2] 用时下降了18%。",docs),
    {text:"将120名学生随机分为2组。",evidence:docs[0]});
  assert.equal(checkAnswer("【2】 用时下降了18％。",docs).evidence,docs[1]);
  assert.equal(checkAnswer("[2] 下降了18.5%。",docs),null);
  assert.equal(checkAnswer("[1] 比例为120%。",docs),null);
});

test("Reject ungrounded numbers, missing sources, model page numbers and non-answers",()=>{
  for(const raw of [null,"","NONE","[NONE]","[8] 有依据","[0] 做了实验","[2] 下降18%",
    "[3] 下降28%。","[3] 见第 6 页","[1] English only","[1] 额外依据 [2]","缺少编号"]){
    assert.equal(checkAnswer(raw,study.docs),null,String(raw));
  }
});

test("Long passages split without losing the page and each prompt uses at most six sources",()=>{
  const docs=prepare([[],[line(Array.from({length:100},(_,i)=>"Participants completed task "+i+" in forty minutes.").join(" "),360)]],chunks);
  assert.ok(docs.docs.length>6);
  assert.ok(docs.docs.every(d=>d.text.length<=570&&d.page===1&&d.point[1]===360));
  assert.equal(rank(docs,"participants").length,6);
});

test("Markdown quotes escape markup and include physical pages, notes and terms",()=>{
  const raw=markdown("试验 *1*",[
    {kind:"quote",page:2,title:"<img>",source:"[read](test)\n# extra",target:"对照",note:"**核对**"},
    {kind:"term",page:0,title:"A",source:"Recall",target:"回忆"}
  ]);
  assert.ok(raw.includes("&lt;img&gt; · 第 3 页"));
  assert.ok(raw.includes("> \\[read\\](test) \\# extra"));
  assert.ok(raw.includes("\\*\\*核对\\*\\*"));
  assert.ok(raw.includes("## 2. Recall\n\nA · 第 1 页\n\n回忆"));
  assert.equal(raw.split("\n# extra").length,1);
});
