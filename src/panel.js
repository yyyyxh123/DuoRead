const DUO_CSS = /*STYLE*/null;
const nsHTML = "http://www.w3.org/1999/xhtml";
const duoPref = "extensions.duoread.";
function el(doc,tag,cls,txt) {
  const n=doc.createElementNS(nsHTML,tag);
  if (cls) n.className=cls;
  if (txt != null) n.textContent=txt;
  return n;
}
function duoButton(doc,cls,text,title,action){
  const n=el(doc,"button",cls,text);
  n.type="button";n.title=title;n.setAttribute("aria-label",title);
  n.addEventListener("click",action);
  return n;
}
function duoCopy(str,btn){
  if (!str) return;
  const service = Components.classes["@mozilla.org/widget/clipboardhelper;1"]
    .getService(Components.interfaces.nsIClipboardHelper);
  service.copyString(str);
  if (btn) {
    const prev=btn.textContent;btn.textContent="已复制";btn.disabled=true;
    setTimeout(()=>{btn.textContent=prev;btn.disabled=false;},1050);
  }
}
function getPDF(reader) {
  const view=reader._internalReader?._primaryView;
  const w=view?._iframeWindow;
  const app=w?.PDFViewerApplication;
  const sc=w?.document.getElementById("viewerContainer");
  if (!app?.pdfDocument?.numPages || !sc || !app.pdfViewer?.getPageView(0)?.div) return null;
  return {view,sc,viewer:app.pdfViewer,pdf:app.pdfDocument};
}
class DuoPanel {
  constructor(reader,pdf,remove) {
    Object.assign(this,pdf);
    this.reader=reader;this.frame=reader._iframe;
    this.doc=this.frame.ownerDocument;this.win=this.doc.defaultView;
    this.host=this.frame.parentNode;this.remove=remove;
    this.count=this.pdf.numPages;
    this.engine=Services.prefs.getStringPref(duoPref+"engine","fast")==="model"?"model":"fast";
    this.linked=true;this.index=DuoCore.clamp(this.viewer.currentPageNumber-1,0,this.count-1);
    this.job=null;this.closed=false;this.generation=0;this.marked=new Map();
    this.stops=[];this.columns=[];this.pendingWrites=new Set();
  }
  listen(node,name,fn,options){
    node.addEventListener(name,fn,options);
    this.stops.push(()=>node.removeEventListener(name,fn,options));
  }
  build() {
    const doc=this.doc;
    const node=(tag,cls,txt)=>el(doc,tag,cls,txt);
    const button=(...args)=>duoButton(doc,...args);
    const box=(cls,...children)=>{
      const n=node("div",cls);n.append(...children);return n;
    };
    const fill=()=>node("span","duo-fill");
    const root=this.root=node("aside","duo-read");
    root.setAttribute("aria-label","对读 · 本机双语阅读");
    root.append(node("style","",DUO_CSS));
    this.grip=node("div","duo-grip");
    this.grip.role="separator";this.grip.tabIndex=0;
    this.grip.setAttribute("aria-orientation","vertical");
    this.grip.setAttribute("aria-label","调整译文栏宽度");
    this.grip.title="拖动调整宽度，双击恢复默认";
    this.syncButton=button("duo-sync","⇄ 同步","同步左右滚动",()=>{
      this.linked=!this.linked;
      this.syncButton.setAttribute("aria-pressed",String(this.linked));
      if (this.linked) this.follow(this.sc);
    });
    this.syncButton.setAttribute("aria-pressed","true");
    const settings=button("duo-options","设置","翻译和缓存设置",()=>{
      this.options.hidden=!this.options.hidden;
      settings.setAttribute("aria-expanded",String(!this.options.hidden));
    });
    this.root.append(this.grip,box("duo-bar",node("span","duo-mark"),node("span","duo-brand","对读"),
      node("span","duo-local","本机"),fill(),this.syncButton,settings,
      button("duo-icon duo-close","×","关闭对读",()=>this.close())));
    this.number=node("input","duo-num");this.number.type="number";this.number.min=1;this.number.max=this.count;
    this.number.setAttribute("aria-label","跳至 PDF 页码");
    this.number.addEventListener("change",()=>this.goto((Number(this.number.value)||1)-1));
    this.number.addEventListener("keydown",event=>{
      if(event.key==="Enter"){event.preventDefault();this.number.blur();}
      if(event.key==="Escape"){this.number.value=this.index+1;this.number.blur();}
      event.stopPropagation();
    });
    this.prev=button("duo-icon duo-prev","‹","上一页",()=>this.goto(this.index-1));
    this.next=button("duo-icon duo-next","›","下一页",()=>this.goto(this.index+1));
    this.action=button("duo-action","暂停","暂停或继续全文翻译",()=>this.toggle());
    this.root.append(box("duo-tools",box("duo-group",this.prev,this.number,node("span","duo-small","/ "+this.count),this.next),
      fill(),box("duo-group",button("duo-smaller","A−","缩小译文字号",()=>this.font(-1)),
      button("duo-larger","A+","放大译文字号",()=>this.font(1))),this.action));
    this.engines=["fast","model"].map((id,i)=>button("duo-"+id,i?"端侧语言模型":"离线翻译",
      i?"使用 Apple 端侧语言模型，速度较慢":"使用已安装的英语和简体中文离线包",()=>{
        if (this.engine===id) return;
        this.engine=id;Services.prefs.setStringPref(duoPref+"engine",id);
        const excerpt=this.quote.querySelector(".duo-source")?.textContent;
        this.reset(!excerpt);
        if(excerpt)this.excerpt(excerpt,this.selectionAt);
      }));
    this.hint=node("div","duo-detail");
    this.clearButton=button("duo-clear","清除本篇缓存","清除这篇 PDF 在两种模式下的本地译文",()=>this.erase());
    this.options=box("duo-settings",box("duo-line",node("strong","","英语 → 简体中文"),fill(),this.clearButton),
      box("duo-line",...this.engines),this.hint,node("div","duo-detail",
      "译文缓存在本机 Zotero 配置目录。切换模型时，如有选段则只重译选段，否则从当前页开始翻译全文。"));
    this.options.hidden=true;
    this.quote=box("duo-excerpt");this.quote.hidden=true;
    this.body=box("duo-body");this.body.tabIndex=0;this.body.setAttribute("aria-label","整篇译文");
    this.done=node("div","duo-done");
    this.status=node("span","duo-status");this.status.setAttribute("role","status");
    this.copyAll=button("duo-copyall","复制全文","复制整篇中文译文",()=>{
      const txt=this.results.map((rows,i)=>"第 "+(i+1)+" 页\n"+(rows.length?rows.map(r=>r.text).join("\n\n"):"[无文本层]")).join("\n\n");
      duoCopy(txt,this.copyAll);
    });
    this.root.append(this.options,this.quote,this.body,box("duo-track",this.done),
      box("duo-foot",this.status,fill(),this.copyAll));
    const pages=doc.createDocumentFragment();
    for(let i=0;i<this.count;i++)pages.append(this.newPage(i));
    this.body.append(pages);
    this.originalDir=this.host.style.flexDirection;
    if(this.win.getComputedStyle(this.host).flexDirection!=="row"){
      this.host.style.flexDirection="row";this.changedDir=true;
    }
    this.host.append(root);
    this.desk=new DuoDesk(this);
    // Give the native page-count label its actual width in a narrow PDF pane.
    const rd=this.frame.contentDocument;
    this.compact=el(rd,"style","duo-toolbar-style",[
      ".toolbar #numPages div{position:static!important;white-space:nowrap}",
      ".toolbar{gap:5px;overflow-x:auto;scrollbar-width:none}",
      "@media(max-width:900px){.toolbar .start,.toolbar .center{gap:1px}.toolbar .end{gap:4px}.toolbar .divider{margin:0 2px}}",
      "@media(max-width:740px){.toolbar .toolbar-button:not(.toolbar-dropdown-button):not(.duo-reader-entry){width:24px}.toolbar .start,.toolbar .end,.toolbar .center{gap:0}.toolbar .divider{margin:0 1px}.toolbar #pageNumber{width:38px}}",
    ].join(""));
    rd.head.append(this.compact);
    this.resizeWidth(Services.prefs.getIntPref(duoPref+"width",46));
    this.font(0);
    this.setIndex(this.index);
    this.addEvents();
  }
  newPage(i){
    const section=el(this.doc,"section","duo-page");
    section.dataset.page=String(i+1);
    this.columns.push(section);
    return section;
  }
  resizeWidth(pct) {
    this.width=DuoCore.clamp(Math.round(pct),30,64);
    this.root.style.setProperty("--width",this.width+"%");
    this.grip.setAttribute("aria-valuenow",this.width);
  }
  font(delta){
    const value=DuoCore.clamp(Services.prefs.getIntPref(duoPref+"font",17)+delta,13,25);
    this.root.style.setProperty("--text",value+"px");
    if(delta) Services.prefs.setIntPref(duoPref+"font",value);
    if(this.states)this.scheduleLayout();
  }
  addEvents(){
    const grip=this.grip;
    const save=()=>Services.prefs.setIntPref(duoPref+"width",this.width);
    grip.addEventListener("pointerdown",event=>{
      if(event.button!==0)return;
      grip.setPointerCapture(event.pointerId);event.preventDefault();
    });
    grip.addEventListener("pointermove",event=>{
      if(!grip.hasPointerCapture(event.pointerId))return;
      const r=this.host.getBoundingClientRect();
      this.resizeWidth((r.right-event.clientX)/r.width*100);
    });
    grip.addEventListener("lostpointercapture",save);
    grip.addEventListener("dblclick",()=>{this.resizeWidth(46);save();});
    grip.addEventListener("keydown",e=>{
      if(e.key==="ArrowLeft"||e.key==="ArrowRight"){
        this.resizeWidth(this.width+(e.key==="ArrowRight"?-2:2));save();e.preventDefault();
      }
    });
    for(const sc of [this.sc,this.body]){
      this.listen(sc,"scroll",()=>{
        const expected=this.marked.get(sc);this.marked.delete(sc);
        if(expected!=null && Math.abs(expected-sc.scrollTop)<1.1)return;
        if(!this.linked && sc!==this.body)return;
        this.follow(sc);
      },{passive:true});
    }
    this.resizer=new this.win.ResizeObserver(()=>{
      if(!this.closed)this.scheduleLayout();
    });
    this.resizer.observe(this.body);this.resizer.observe(this.sc);
    if(this.viewer.viewer)this.resizer.observe(this.viewer.viewer);
    this.listen(this.frame,"load",()=>this.close(),false);
    this.listen(this.win,"unload",()=>this.close(),{once:true});
    this.removal=new this.win.MutationObserver(()=>{
      if(!this.frame.isConnected||!this.root.isConnected)this.close();
    });
    this.removal.observe(this.host.parentNode,{childList:true});
    this.removal.observe(this.host,{childList:true});
  }
  scheduleLayout(){
    if(this.layoutID||this.closed)return;
    this.layoutID=this.win.requestAnimationFrame(()=>{
      this.layoutID=null;
      if(this.closed||!this.body.clientHeight)return;
      this.layout(this.columns.map((_,i)=>i));
      if(this.linked)this.follow(this.sc);
    });
  }
  // Respect text flow. In a single-column page, add space before a paragraph
  // when the original starts lower. Never overlap, clip or reorder translations.
  layout(indices){
    const height=this.body.clientHeight;
    if(!height||!this.states)return;
    const leftTop=this.frame.getBoundingClientRect().top+
      (this.view._iframe?.getBoundingClientRect().top||0)+this.sc.getBoundingClientRect().top;
    const offset=this.body.getBoundingClientRect().top-leftTop;
    const measures=[];
    for(const i of indices){
      const section=this.columns[i], page=this.viewer.getPageView(i);
      if(!page?.viewport)continue;
      const h=Math.min(height*1.8,Math.round(page.viewport.height));
      const ps=Array.from(section.querySelectorAll(".duo-para"));
      section.style.minHeight=Math.max(height,h-(i===0?Math.max(offset,0):0))+"px";
      for(const p of ps)p.style.removeProperty("margin-top");
      if(!ps.length||!this.results[i])continue;
      const coords=this.results[i].map(r=>r.point?page.viewport.convertToViewportPoint(...r.point)[1]*h/page.viewport.height:null);
      if(coords.some((v,n)=>n&&v!=null&&coords[n-1]!=null&&v<coords[n-1]-h*.18))continue;
      measures.push({ps,coords,i});
    }
    const changes=[];
    for(const {ps,coords,i} of measures){
      let moved=0;
      ps.forEach((p,n)=>{
        if(coords[n]==null)return;
        const top=p.offsetTop+moved;
        const add=Math.floor(coords[n]-top-(i===0?Math.max(offset,0):0)+5);
        if(add<=0)return;
        const prev=n?parseFloat(this.win.getComputedStyle(ps[n-1]).marginBottom):0;
        changes.push([p,add+Math.max(prev,parseFloat(this.win.getComputedStyle(p).marginTop))]);
        moved+=add;
      });
    }
    for(const [p,margin] of changes)p.style.marginTop=margin+"px";
  }
  // The focus line sits one third of the way down the viewport. Edge pages
  // use shortened intervals so either scroll bar can reach both endpoints.
  geometry(sc){
    const left=sc===this.sc;
    const focus=sc.clientHeight*0.33;
    const origin=sc.scrollTop-sc.getBoundingClientRect().top-focus;
    const top=i=>{
      if (i===0)return 0;
      const page=left?this.viewer.getPageView(i)?.div:this.columns[i];
      return page?page.getBoundingClientRect().top+origin:0;
    };
    return {top,end:Math.max(0,sc.scrollHeight-sc.clientHeight)};
  }
  place(sc,y){
    if (!Number.isFinite(y) || Math.abs(sc.scrollTop-y)<0.6) return;
    sc.scrollTop=y;
    this.marked.set(sc,sc.scrollTop);
  }
  follow(from){
    if(this.closed||!from.clientHeight||!this.body.clientHeight||!this.sc.clientHeight)return;
    const to=from===this.body?this.sc:this.body;
    if (this.viewer.scrollMode!==0 || this.viewer.spreadMode!==0){
      // Non-continuous views don't have one monotone page-height axis.
      if (from===this.sc) {
        const i=this.viewer.currentPageNumber-1;
        this.setIndex(i);
        if(this.linked)this.place(this.body,this.columns[i].offsetTop);
      } else {
        const g=this.geometry(from);
        const i=DuoCore.locate(this.count,g.top,from.scrollTop,g.end).index;
        this.setIndex(i);
        if(this.linked&&this.viewer.currentPageNumber!==i+1)this.reader.navigate({pageIndex:i});
      }
      return;
    }
    const src=this.geometry(from);
    const pos=DuoCore.locate(this.count,src.top,from.scrollTop,src.end);
    this.setIndex(pos.index);
    if (this.linked){
      const dst=this.geometry(to);
      this.place(to,DuoCore.project(this.count,dst.top,pos,dst.end));
    }
  }
  setIndex(i) {
    this.index=DuoCore.clamp(i,0,this.count-1);
    if(this.doc.activeElement!==this.number)this.number.value=this.index+1;
    this.prev.disabled=this.index===0;this.next.disabled=this.index===this.count-1;
  }
  goto(i){
    i=DuoCore.clamp(Math.round(i)||0,0,this.count-1);
    this.number.value=i+1;this.setIndex(i);
    const page=this.columns[i];
    this.place(this.body,page.offsetTop);
    if(!this.linked)return;
    if(this.viewer.scrollMode!==0||this.viewer.spreadMode!==0) this.reader.navigate({pageIndex:i});
    else this.place(this.sc,this.viewer.getPageView(i).div.getBoundingClientRect().top-this.sc.getBoundingClientRect().top+this.sc.scrollTop);
  }
  jump(i,point){
    const page=this.viewer.getPageView(i);
    if(!page?.viewport||this.viewer.scrollMode!==0||this.viewer.spreadMode!==0){
      this.reader.navigate({pageIndex:i});return;
    }
    const [x,y]=page.viewport.convertToViewportPoint(...point);
    const sc=this.sc,r=page.div.getBoundingClientRect(),frame=sc.getBoundingClientRect();
    this.place(sc,sc.scrollTop+r.top-frame.top+y-sc.clientHeight*.22);
    if(sc.scrollWidth>sc.clientWidth)sc.scrollLeft+=r.left-frame.left+x-sc.clientWidth*.16;
    this.flash?.remove();clearTimeout(this.flashTimer);
    const mark=el(page.div.ownerDocument,"div","");
    mark.style.cssText="position:absolute;pointer-events:none;z-index:30;border-radius:2px;width:5px;height:24px;background:#22ab86;left:"+Math.max(0,x-10)+"px;top:"+Math.max(0,y-1)+"px";
    this.flash=mark;page.div.append(mark);
    if(this.linked && this.index!==i){
      this.place(this.body,this.columns[i].offsetTop);this.setIndex(i);
    }
    this.flashTimer=setTimeout(()=>mark.remove(),1700);
  }
  paint(i,message){
    const state=this.states[i],rows=this.results[i],section=this.columns[i],doc=this.doc;
    section.dataset.state=state;
    const head=el(doc,"div","duo-head");
    head.append(el(doc,"span","","第 "+(i+1)+" 页"),el(doc,"span","duo-rule"));
    section.replaceChildren(head);
    if(state==="done"){
      head.append(duoButton(doc,"duo-copy","复制本页","复制本页中文",e=>
        duoCopy(rows.map(r=>r.text).join("\n\n"),e.currentTarget)));
      const sizes=rows.map(r=>r.size).filter(s=>s>0).sort((a,b)=>a-b);
      const typical=sizes[Math.max(0,Math.floor((sizes.length-1)*.5))]||12;
      rows.forEach((row,n)=>{
        const heading=(row.size>=typical*1.22 || row.size>=17)&&row.text.length<110;
        const p=el(doc,"p","duo-para"+(heading?" duo-title":""),row.text);
        if(row.point){
          const btn=duoButton(doc,"duo-jump","↖","定位原文",()=>this.jump(i,row.point));
          btn.style.userSelect="none";p.prepend(btn);
        }
        const save=duoButton(doc,"duo-save-paragraph","＋","保存双语摘录",async()=>{
          try{
            const src=(await this.read(i))[n];
            if(!src)throw Error("no source");
            await this.desk.note.save("quote",src.text,row.text,i,row.point,save);
          }catch{this.desk.notice("无法读取对应原文，请改用划词收藏。");}
        });
        p.append(save);
        section.append(p);
      });
    } else {
      const labels={blank:"本页没有可提取的文字。若为扫描件，请先做 OCR 文字识别。",
        failed:"未能读取本页，请重试。",pending:"等待翻译",working:"正在本机翻译…"};
      section.append(el(doc,"div","duo-msg"+(state==="failed"?" duo-error":""),message||labels[state]));
      if(state==="failed"||state==="pending"){
        section.append(duoButton(doc,"duo-action duo-priority",state==="failed"?"重试本页":"优先翻译此页","优先处理当前页",()=>{
          this.priority=i;
          if (this.states[i]==="failed")this.states[i]="pending";
          if (!this.job&&!this.loading)this.start();
        }));
      }
    }
    if(!this.loading && this.body.clientHeight){
      this.layout([i]);
      if(this.linked)this.follow(this.sc);
    }
  }
  update(){
    const n=this.states.filter(s=>s==="done").length;
    const blank=this.states.filter(s=>s==="blank").length;
    const errors=this.states.filter(s=>s==="failed").length;
    const complete=n+blank===this.count;
    const finished=n+blank+errors===this.count;
    this.root.dataset.mode=this.loading?"loading":this.job?"running":complete?"done":errors?"error":"paused";
    this.done.style.width=(n+blank)*100/this.count+"%";
    this.action.disabled=this.loading;
    this.action.hidden=complete;
    this.action.textContent=this.loading?"读取中":this.job?"暂停":errors?"重试":n+blank?"继续翻译":"翻译全文";
    this.copyAll.hidden=!complete||!n;
    this.clearButton.disabled=this.loading;
    this.engines.forEach(b=>b.disabled=this.loading);
    let prefix=this.job?"正在翻译":complete?"已完成":finished&&errors?"部分失败":n+blank||errors?"已暂停":"待翻译";
    this.status.textContent=this.loading?"正在读取本地缓存…":prefix+"  "+(n+blank)+" / "+this.count+" 页"+
      (blank?" · "+blank+" 页无文字":"")+(errors?" · "+errors+" 页失败":"")+(this.cacheError?" · 未缓存":"");
  }
  async cacheFolder(){
    const item=Zotero.Items.get(this.reader.itemID);
    const mtime=Math.trunc(await item.attachmentModificationTime)||0;
    const fp=Array.from(this.pdf.fingerprints||[]).filter(Boolean).join("-").replace(/[^a-z0-9-]/gi,"").slice(0,96);
    if(!mtime && !fp) throw new Error("Missing document identity");
    const base=PathUtils.join(PathUtils.profileDir,"duoread-v1",Number(item.libraryID)+"-"+item.key.replace(/[^a-z0-9]/gi,""));
    const folder=PathUtils.join(base,[fp,mtime,this.count,this.engine].join("-"));
    await IOUtils.makeDirectory(folder,{createAncestors:true,permissions:0o700});
    return {base,folder};
  }
  async reset(run,skipCache=false){
    const generation=++this.generation;
    this.pause();this.priority=null;
    this.loading=true;this.cacheError=false;this.cache=null;
    this.engines.forEach(b=>b.disabled=true);
    this.states=Array(this.count).fill("pending");
    this.results=Array(this.count).fill(null);
    this.engines.forEach((b,i)=>b.setAttribute("aria-pressed",String(this.engine===(i?"model":"fast"))));
    this.hint.textContent=this.engine==="fast"?"使用 Mac 上已安装的离线语言包，适合全文通读。":
      "使用 Apple 端侧语言模型。速度较慢，数字、引文和专有名词请对照原文核实。";
    this.columns.forEach((_,i)=>this.paint(i));
    this.update();
    if(this.linked)this.follow(this.sc);
    try{
      const cache=await this.cacheFolder();
      if(this.closed||generation!==this.generation)return;
      this.cache=cache;
      if(!skipCache){
        const files=new Set(await IOUtils.getChildren(cache.folder));
        for(let i=0;i<this.count;i++){
          if(this.closed||generation!==this.generation)return;
          const path=PathUtils.join(cache.folder,i+".json");
          if(!files.has(path))continue;
          try{
            const rows=await IOUtils.readJSON(path);
            if(this.closed||generation!==this.generation)return;
            if(!Array.isArray(rows)||!rows.every(r=>typeof r?.text==="string"&&(!r.point||
              (Array.isArray(r.point)&&r.point.length===2&&r.point.every(Number.isFinite)))))continue;
            this.states[i]=rows.length?"done":"blank";this.results[i]=rows;this.paint(i);
          }catch{/* A corrupt page can be regenerated. */}
        }
      }
    }catch{this.cacheError=true;}
    if(this.closed||generation!==this.generation)return;
    this.loading=false;
    this.layout(this.columns.map((_,i)=>i));
    if(this.linked)this.follow(this.sc);
    if(run)this.start();
    this.update();
  }
  async erase(){
    if(!this.cache){
      this.status.textContent="暂时无法访问缓存目录。";return;
    }
    if(!this.win.confirm("清除这篇 PDF 的所有本机译文缓存？原 PDF 和批注会保留。"))return;
    this.pause();this.generation++;this.loading=true;this.update();
    try {
      await Promise.allSettled(Array.from(this.pendingWrites));
      await IOUtils.remove(this.cache.base,{recursive:true,ignoreAbsent:true});
      if(!this.closed)await this.reset(false,true);
    }catch{
      this.loading=false;this.update();this.status.textContent="清除失败，请检查本地文件权限。";
    }
  }
  async save(i,rows){
    if(!this.cache)return;
    const path=PathUtils.join(this.cache.folder,i+".json");
    const promise=IOUtils.writeJSON(path,rows,{tmpPath:path+"."+Services.uuid.generateUUID().toString()+".tmp"});
    this.pendingWrites.add(promise);
    try{await promise;}catch{this.cacheError=true;}finally{this.pendingWrites.delete(promise);}
  }
  async read(i){
    let chars=this.view._pdfPages?.[i]?.chars;
    if(!chars){
      const params=Components.utils.cloneInto({pageIndex:i},this.view._iframeWindow);
      chars=(await this.pdf.getPageData(params))?.chars;
    }
    if(!chars)throw new Error("Page unavailable");
    return DuoCore.paragraphs(chars);
  }
  pause(){
    if(!this.job)return;
    this.job.cancel();this.job=null;
    const i=this.states.indexOf("working");
    if(i>=0){this.states[i]="pending";this.paint(i);}
    this.update();
  }
  toggle(){
    if(this.job)this.pause();
    else{
      this.states.forEach((s,i)=>{if(s==="failed"){this.states[i]="pending";this.paint(i);}});
      this.start();
    }
  }
  async start(){
    if(this.closed||this.job||this.loading)return;
    const job=this.job=DuoNative.ticket();
    this.update();
    try{
      while(!job.cancelled){
        const i=DuoCore.nextPage(this.states,this.priority??this.index);
        this.priority=null;
        if(i===-1)break;
        this.states[i]="working";this.paint(i);
        try{
          const paras=await this.read(i);
          if(job.cancelled)return;
          const rows=await DuoNative.translate(paras,this.engine,job);
          if(job.cancelled)return;
          this.states[i]=rows.length?"done":"blank";
          this.results[i]=rows;this.paint(i);
          this.update();
          try{await this.save(i,rows);}catch{this.cacheError=true;}
        }catch(e){
          if(job.cancelled)return;
          this.states[i]="failed";this.paint(i,e.code?e.message:undefined);
          this.update();
          if(["launch","languages","model","timeout"].includes(e.code)||
             (i>=2 && this.states[i-1]==="failed" && this.states[i-2]==="failed"))break;
        }
      }
    } finally {
      if(this.job===job){this.job=null;this.update();}
    }
  }
  closeExcerpt() {
    this.excerptJob?.cancel();this.excerptJob=null;
    this.quote.hidden=true;this.quote.replaceChildren();
  }
  async excerpt(text,where) {
    this.desk.switch("translation");
    this.selectionAt=where||{page:this.viewer.currentPageNumber-1,point:null};
    const {page,point}=this.selectionAt;
    this.closeExcerpt();
    const ticket=this.excerptJob=DuoNative.ticket();
    const doc=this.doc;
    const title=el(doc,"div","duo-line"),copy=duoButton(doc,"","复制译文","复制选段译文",e=>duoCopy(answer.textContent,e.currentTarget));
    const answer=el(doc,"div","duo-quote","正在本机翻译…");
    const saveButtons=["quote","term"].map((kind,i)=>duoButton(doc,"duo-add-"+kind,i?"收藏术语":"存为摘录",
      i?"保存原文和译文到本机术语库":"将选段和译文保存到本篇摘录",
      e=>this.desk.note.save(kind,text,answer.textContent,page,point,e.currentTarget)));
    copy.hidden=true;saveButtons.forEach(b=>b.hidden=true);
    title.append(el(doc,"strong","","选段翻译"),el(doc,"span","duo-fill"),...saveButtons,copy,
      duoButton(doc,"duo-icon duo-exitquote","×","关闭选段",()=>this.closeExcerpt()));
    this.quote.append(title,el(doc,"div","duo-source",text),answer);this.quote.hidden=false;
    try{
      const rows=await DuoNative.translate([{text:DuoCore.clean(text)}],this.engine,ticket);
      if(ticket.cancelled)return;
      answer.textContent=rows[0].text;copy.hidden=false;saveButtons.forEach(b=>b.hidden=false);
    }catch(e){
      if(!ticket.cancelled)answer.textContent=e.code?e.message:"选段翻译失败，请重试。";
    }
  }
  close(){
    if(this.closed)return;
    this.closed=true;this.generation++;
    if(this.layoutID)this.win.cancelAnimationFrame(this.layoutID);
    this.job?.cancel();this.excerptJob?.cancel();this.desk?.close();
    this.removal?.disconnect();this.resizer?.disconnect();
    this.stops.forEach(fn=>{try{fn();}catch{}});
    clearTimeout(this.flashTimer);
    this.flash?.remove();this.compact?.remove();this.root?.remove();
    if(this.changedDir)this.host.style.flexDirection=this.originalDir;
    this.remove();
  }
}
