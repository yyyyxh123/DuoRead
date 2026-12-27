class DuoDesk {
  constructor(panel){
    this.panel=panel;
    const {doc,root}=panel;
    const node=this.node=(tag,cls,txt)=>el(doc,tag,cls,txt);
    const btn=this.btn=(...args)=>duoButton(doc,...args);
    const box=this.box=(cls,...children)=>{const b=node("div",cls);b.append(...children);return b;};
    this.tabs=["translation","overview","qa","saved"];
    this.buttons=this.tabs.map((id,n)=>{
      const label=["译文","速读","问答","收藏"][n];
      const b=btn("duo-tab duo-tab-"+id,label,"切换到"+label,()=>this.switch(id));
      return b;
    });
    this.ribbon=box("duo-ribbon",...this.buttons);
    this.ribbon.setAttribute("aria-label","对读功能");
    this.tools=root.querySelector(".duo-tools");
    this.foot=root.querySelector(".duo-foot");
    this.track=root.querySelector(".duo-track");
    this.info=box("duo-foot");
    this.foot.after(this.info);
    this.tools.before(this.ribbon);
    this.flash=box("duo-alert");this.flash.hidden=true;this.flash.setAttribute("role","status");
    this.ribbon.after(this.flash);
    this.views={translation:panel.body};
    for(const id of this.tabs.slice(1)){
      const view=box("duo-sheet duo-"+id);
      this.views[id]=view;view.hidden=true;
      panel.body.after(view);
    }
    this.note=new DuoNotebook(this,this.views.saved);
    this.progress=node("div","duo-small duo-index");
    this.stop=btn("duo-stop","停止","取消速读或问答",()=>this.cancel());
    this.busy=box("duo-task",this.progress,node("span","duo-fill"),this.stop);this.busy.hidden=true;
    this.flash.after(this.busy);
    const lead=node("div","duo-caption","从本篇 PDF 中查找研究问题、方法、结果和局限。点击页码可核对原文。");
    this.cards=box("duo-cards");
    this.summarize=btn("duo-primary duo-summarize","生成速读","用本机模型速读本文",()=>this.run("overview"));
    this.copySummary=btn("duo-copy-summary","复制要点","复制含来源页码的要点",e=>duoCopy(this.summary.join("\n\n"),e.currentTarget));
    this.copySummary.hidden=true;
    this.views.overview.append(box("duo-line",node("h2","","论文速读"),node("span","duo-fill"),this.copySummary,this.summarize),lead,this.cards);
    this.history=box("duo-history");
    this.input=node("textarea","duo-input duo-question");this.input.rows=2;this.input.maxLength=400;
    this.input.placeholder="针对这篇论文提问，支持中文或英文";this.input.setAttribute("aria-label","对论文提问");
    this.input.addEventListener("keydown",e=>{
      e.stopPropagation();
      if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
        e.preventDefault();if(!this.job)this.run("qa");
      }
    });
    this.ask=btn("duo-primary duo-ask","提问","检索本篇 PDF 并回答",()=>this.run("qa"));
    const chips=["作者用了什么方法？","主要结果是什么？","有哪些局限？"].map(q=>
      btn("duo-chip",q,q,()=>{this.input.value=q;if(!this.job)this.run("qa");}));
    this.views.qa.append(box("duo-line",node("h2","","论文问答"),node("span","duo-fill"),
      btn("duo-clear-qa","清空对话","清除本次阅读中的问答记录",()=>{if(this.task==="qa")this.cancel();this.history.replaceChildren();})),
      this.input,box("duo-line",node("span","duo-detail","仅检索本篇 · 提问相互独立"),node("span","duo-fill"),this.ask),
      box("duo-line",...chips),this.history);
    this.views.saved.addEventListener("keydown",e=>e.stopPropagation());
    this.switch("translation");
  }
  switch(id){
    const p=this.panel;
    if(id!=="translation"){
      p.options.hidden=true;
      p.root.querySelector(".duo-options").setAttribute("aria-expanded","false");
      p.closeExcerpt();
    }
    p.syncButton.hidden=this.tools.hidden=id!=="translation";
    this.foot.hidden=this.track.hidden=id!=="translation";
    this.info.hidden=id==="translation";
    this.info.textContent=id==="saved"?"收藏保存在这台 Mac 上 · 导出时只包含当前列表":"本机模型生成 · 请核对原文和数字";
    p.root.querySelector(".duo-options").hidden=id!=="translation";
    this.buttons.forEach((b,i)=>{
      b.setAttribute("aria-pressed",String(this.tabs[i]===id));
      this.views[this.tabs[i]].hidden=this.tabs[i]!==id;
    });
    this.active=id;
    if(id==="saved"&&!this.note.editing)this.note.show();
    if(id==="qa")this.input.focus();
    if(id==="translation"&&p.states)p.scheduleLayout();
    this.busy.hidden=!this.job;
  }
  notice(text,undo){
    clearTimeout(this.timer);
    this.flash.hidden=false;this.flash.replaceChildren(this.node("span","",text));
    if(undo)this.flash.append(this.btn("duo-undo","撤销","撤销移除",async()=>{
      try{await undo();this.notice("已恢复");}catch{this.notice("恢复失败");}
    }));
    this.timer=setTimeout(()=>{this.flash.hidden=true;},undo?10000:3200);
  }
  link(row){
    return this.btn("duo-ref","第 "+(row.page+1)+" 页 ↗","定位到左栏原文",()=>{
      if(row.page<0||row.page>=this.panel.count){this.notice("原文页码已变化。");return;}
      if(row.point)this.panel.jump(row.page,row.point);
      else this.panel.reader.navigate({pageIndex:row.page});
    });
  }
  evidence(container,row,open=false){
    const quote=this.node("div","duo-proof",row.text);quote.hidden=!open;
    const toggle=this.btn("duo-toggle-proof",open?"收起原文":"查看原文","展开或收起原文段落",()=>{
      quote.hidden=!quote.hidden;toggle.textContent=quote.hidden?"查看原文":"收起原文";
    });
    container.append(this.box("duo-source-row",this.link(row),toggle),quote);
  }
  cancel(){
    if(!this.job)return;
    this.job.cancel();this.setJob(null);
    this.notice("已停止本次处理");
  }
  setJob(job,task){
    this.job=job;this.task=task;
    this.summarize.disabled=this.ask.disabled=!!job;
    this.busy.hidden=!job;
    this.progress.textContent="正在读取 PDF…";
  }
  async index(job){
    if(this.data)return this.data;
    const pages=[];let skipped=0;
    for(let i=0;i<this.panel.count;i++){
      if(job.cancelled)return;
      this.progress.textContent="正在读取第 "+(i+1)+" / "+this.panel.count+" 页";
      let page=[];
      try{page=await this.panel.read(i);}catch{}
      if(!page.length)skipped++;
      pages.push(page);
      if(i%5===0)await new Promise(r=>setTimeout(r,0));
    }
    if(job.cancelled)return;
    this.data=DuoResearch.prepare(pages,DuoCore.chunks);
    this.data.skipped=skipped;
    return this.data;
  }
  async answer(job,question,candidates){
    if(!candidates.length||job.cancelled)return null;
    try{
      const [raw]=await DuoNative.request([DuoResearch.prompt(question,candidates)],"answer",job);
      if(job.cancelled)return null;
      return DuoResearch.checkAnswer(raw,candidates);
    }catch(e){
      if(!job.cancelled)return {unavailable:true,code:e.code};
    }
    return null;
  }
  async overview(job,data){
    this.cards.replaceChildren();this.summary=[];this.copySummary.hidden=true;
    if(data.skipped)this.cards.append(this.node("div","duo-detail","未读取到文字的页面共 "+data.skipped+" 页。"));
    for(const [n,section] of DuoResearch.sections.entries()){
      this.progress.textContent="本机分析 "+(n+1)+" / 4 · "+section.title;
      const docs=DuoResearch.rank(data,section.query,section);
      const result=await this.answer(job,section.question,docs);
      if(job.cancelled)return;
      const card=this.node("article","duo-card");
      card.append(this.box("duo-line",this.node("span","duo-sequence","0"+(n+1)),this.node("h3","",section.title)));
      let text=result?.text,evidence=result?.evidence;
      if(result?.unavailable&&docs.length){
        evidence=docs[0];
        try{
          const [fallback]=await DuoNative.translate([evidence],"fast",job);
          if(job.cancelled)return;
          text="候选段落译文 · "+fallback.text;
        }catch{if(job.cancelled)return;}
      }
      if(!text){
        text=result?.unavailable?"本机模型暂不可用，请核对候选原文。":"未在候选原文中找到充分依据。";
        if(!evidence&&docs.length)text+=" 可展开候选原文查看。";
      }
      card.append(this.node("div","duo-chinese",text));
      if(evidence)this.evidence(card,evidence,!result?.text);
      else if(docs.length)this.evidence(card,docs[0]);
      this.summary.push(section.title+(evidence?"（第 "+(evidence.page+1)+" 页）":"")+"\n"+text);
      this.cards.append(card);
      this.copySummary.hidden=false;
    }
    this.summarize.textContent="重新生成";
  }
  async qa(job,data,question){
    this.progress.textContent="正在检索本篇原文…";
    let english=question;
    if(/\p{Script=Han}/u.test(question)){
      try{english+=" "+(await DuoNative.request([question],"search",job))[0];}
      catch{if(job.cancelled)return;}
    }
    if(job.cancelled)return;
    const intent=[/研究问题|动机|目标|解决|objective|motivation/i,/方法|实验设计|怎么做|如何做|method/i,
      /结果|发现|结论|效果|result|finding/i,/限制|局限|缺陷|limitation/i].findIndex(re=>re.test(english));
    const section=DuoResearch.sections[intent];
    const docs=DuoResearch.rank(data,english+(section?" "+section.query:""),section);
    this.progress.textContent="正在核对 "+docs.length+" 段原文…";
    const answer=await this.answer(job,question,docs);
    if(job.cancelled)return;
    const card=this.node("article","duo-card");
    card.append(this.node("h3","",question));
    const text=answer?.text||(answer?.unavailable?"本机模型暂不可用。下方是关键词匹配的候选段落。":"未找到足够的原文依据，建议换用论文中的术语提问。");
    card.append(this.node("div","duo-chinese",text));
    if(answer?.evidence)this.evidence(card,answer.evidence,true);
    else if(docs.length){
      card.append(this.node("div","duo-detail","相关段落，供自行核对"));
      docs.slice(0,2).forEach(d=>this.evidence(card,d));
    }
    if(data.skipped)card.append(this.node("div","duo-detail","已跳过 "+data.skipped+" 页无文字或无法读取的页面。"));
    this.history.prepend(card);
    this.views.qa.scrollTop=0;
    if(this.input.value.trim()===question)this.input.value="";
  }
  async run(task){
    if(this.job)return;
    const question=this.input.value.trim();
    if(task==="qa"&&!question){this.input.focus();return;}
    const job=DuoNative.ticket();this.setJob(job,task);
    try{
      const data=await this.index(job);
      if(job.cancelled)return;
      if(!data?.docs.length){this.notice("本篇没有足够的可读文本。扫描件请先做 OCR。");return;}
      if(task==="qa")await this.qa(job,data,question);
      else await this.overview(job,data);
    }catch{if(!job.cancelled)this.notice("未能完成本次处理，可重新尝试。");}
    finally{if(this.job===job)this.setJob(null);}
  }
  close(){clearTimeout(this.timer);this.job?.cancel();this.note.close();this.data=null;}
}
