// Evidence is taken from the PDF text layer. The model never creates page IDs.
const DuoResearch = (() => {
  const sections = [
    {title:"研究问题", question:"作者想解决什么具体问题？",query:"study investigate problem aim purpose motivation examine propose ask hypothesis challenge", heading:/abstract|introduction|motivation|background/i},
    {title:"研究方法", question:"研究采用了什么方法或实验设计？",query:"experiment method design sample assigned groups measured data model framework algorithm evaluate training proposed participants", heading:/method|approach|experiment|design|setup|implementation/i},
    {title:"主要结果", question:"研究发现了什么？保留原文的关键数字和比较对象。",query:"results found improved increased reduced decreased accuracy outperform achieved observed improvement significantly percent fell performance",heading:/results?|findings?|evaluation|discussion|conclusion/i},
    {title:"局限与边界", question:"作者明确提到了哪些局限或适用范围？",query:"limitations limited however restricted scope generalize sample bias caveat may not future work constraints",heading:/limitation|discussion|future work|threats to validity/i}
  ];
  const stops=new Set("a about above after all an and are as at be by can could did do does for from have has how i in into is it its of on or our paper research she should study than that the their they this to us using was we were what when where which why will with would you".split(" "));
  function tokens(s) {
    return (s.toLowerCase().match(/[a-z0-9]+(?:\.[0-9]+)?/g)||[]).filter(t=>!stops.has(t)&&t.length>1)
      .map(t=>t.length>4?t.replace(/(ing|ed|s)$/,""):t);
  }
  function prepare(pages,split) {
    const docs=[],df=new Map(),repeats=new Map();
    for(const page of pages)for(const row of page){
      if(row.text.length<120)repeats.set(row.text,(repeats.get(row.text)||0)+1);
    }
    let heading="",inRefs=false;
    pages.forEach((page,i)=>{
      page.forEach(row=>{
        const txt=row.text.trim();
        if(!txt||/^\d+$/.test(txt)||repeats.get(txt)>=Math.max(3,pages.length*.55))return;
        if(/^(?:\d+\.?\s+)?(?:references|bibliography|works cited)\s*$/i.test(txt)){inRefs=true;return;}
        if(/^(?:appendix|supplementary material)\b/i.test(txt))inRefs=false;
        if(inRefs)return;
        if(txt.length<86&&!/[.!?。]$/.test(txt)&&!/\d+%/.test(txt)&&
          (row.size>14||/^(?:\d+(?:\.\d+)*\s+|abstract|introduction|conclusion|results|discussion|methods|limitations|experimental)/i.test(txt))){
          heading=txt;return;
        }
        for(const text of split(txt,570)){
          const words=tokens(text);
          if(words.length<3)continue;
          const freq=new Map();
          for(const word of words)freq.set(word,(freq.get(word)||0)+1);
          for(const word of freq.keys())df.set(word,(df.get(word)||0)+1);
          docs.push({page:i,point:row.point,text,heading,freq,n:words.length});
        }
      });
    });
    return {docs,df,avg:docs.reduce((s,d)=>s+d.n,0)/Math.max(1,docs.length)};
  }
  function rank(index,text,section=null) {
    const words=[...new Set(tokens(text))],n=index.docs.length;
    const scored=[];
    for(const d of index.docs){
      const heading=new Set(tokens(d.heading));
      let score=0,hits=0;
      for(const w of words){
        const tf=d.freq.get(w)||0;
        if(tf>0){
          const idf=Math.log(1+(n-(index.df.get(w)||0)+0.5)/((index.df.get(w)||0)+0.5));
          score+=idf*2.2*tf/(tf+1.2*(.25+.75*d.n/index.avg)); hits++;
        }else if(heading.has(w))score+=.35;
      }
      if(section?.heading.test(d.heading))score+=2;
      if(section===sections[0]&&d.page===0)score+=1.1;
      if(section===sections[2]&&/\d+(\.\d+)?\s*(%|percent|points|times)/i.test(d.text))score+=1.5;
      if(section===sections[3]&&/\b(limitations?|limited|may not|generaliz\w+|caveat|restricted)\b/i.test(d.text))score+=3.5;
      if(!section)score+=hits*.8;
      if(score>0)scored.push({d,score});
    }
    scored.sort((a,b)=>b.score-a.score);
    const keep=[],seen=new Set();
    for(const {d} of scored){
      if(seen.has(d.text))continue;
      seen.add(d.text);keep.push(d);
      if(keep.length>=6)break;
    }
    return keep;
  }
  function prompt(question,docs){
    return "QUESTION\n"+question+"\nEXCERPTS\n"+docs.map((d,i)=>"["+ (i+1)+"] "+JSON.stringify(d.text)).join("\n");
  }
  function checkAnswer(raw,docs){
    if(typeof raw!=="string"||!raw.trim())return null;
    // One claim per card. A second numbered paragraph may refer to a
    // different physical page and must never be attributed to the first.
    const first=raw.trim().split(/\n\s*(?=[\[【]\d+[\]】])/u,1)[0];
    const match=first.match(/^[\[【](\d+)[\]】]\s*([\s\S]+)$/);
    if(!match)return null;
    const evidence=docs[Number(match[1])-1],text=match[2].trim();
    if(!evidence||!text||!/\p{Script=Han}/u.test(text)||/[\[【]\d+[\]】]|第\s*[\d一二三四五六七八九十百千]+\s*页|^NONE/i.test(text))return null;
    const normalize=s=>s.normalize("NFKC").replace(/(\d),(?=\d{3}\b)/g,"$1");
    const numbers=s=>s.match(/\d+(?:\.\d+)?/g)||[];
    const src=normalize(evidence.text),answer=normalize(text);
    const source=new Set(numbers(src));
    "zero one two three four five six seven eight nine ten eleven twelve".split(" ").forEach((word,n)=>{
      if(new RegExp("\\b"+word+"\\b","i").test(src))source.add(String(n));
    });
    if(numbers(answer).some(x=>!source.has(x)))return null;
    const percentages=new Set(Array.from(src.matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent\b|per cent\b)/gi),m=>m[1]));
    for(const m of answer.matchAll(/(\d+(?:\.\d+)?)\s*%/g))if(!percentages.has(m[1]))return null;
    return {text,evidence};
  }
  const escapeMD=s=>String(s||"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/([\\\x60*_[\]#!|~])/g,"\\$1").replace(/\s*\n\s*/g," ").trim();
  function markdown(title,entries){
    const body=entries.map((r,i)=>{
      const lines=["## "+(i+1)+". "+(r.kind==="term"?escapeMD(r.source):"双语摘录"),
        escapeMD(r.title)+" · 第 "+(r.page+1)+" 页"];
      if(r.kind!=="term")lines.push("> "+escapeMD(r.source));
      lines.push(escapeMD(r.target));
      if(r.note)lines.push("**我的笔记**  "+escapeMD(r.note));
      return lines.join("\n\n");
    });
    return "# "+escapeMD(title)+"\n\n"+body.join("\n\n---\n\n")+"\n";
  }
  return {sections,prepare,rank,prompt,checkAnswer,markdown};
})();
if(typeof module!=="undefined")module.exports=DuoResearch;
