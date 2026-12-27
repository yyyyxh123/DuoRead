const DuoLibrary={
  records:new Map(), loaded:new Set(), files:new Set(), waiting:new Map(), panels:new Map(),
  bodies:new Map(), alive:false, refreshTimer:null,
  regular(item){
    try{
      const paper=item?.isRegularItem()?item:item?.parentItem;
      return paper?.isRegularItem()?paper:null;
    }catch{return null;}
  },
  fields(item){
    const clean=s=>String(s||"").replace(/<\/?(?:i|b|sub|sup|span|em|strong|small|br)\b[^>]*>/gi,"").trim();
    return {title:clean(item.getField("title")),summary:clean(item.getField("abstractNote"))};
  },
  all(items){
    const unique=new Map();
    for(const item of items||[]){
      const p=this.regular(item);
      if(p)unique.set(DuoStore.key(p),p);
    }
    return [...unique.values()];
  },
  async initFiles(){
    this.dir=PathUtils.join(PathUtils.profileDir,"duoread-metadata");
    await IOUtils.makeDirectory(this.dir,{createAncestors:true,permissions:0o700});
    this.files=new Set((await IOUtils.getChildren(this.dir)).map(p=>PathUtils.filename(p)));
  },
  get(item){
    const rec=this.records.get(DuoStore.key(item));
    if(!rec)return null;
    const {title,summary}=this.fields(item);
    if(rec.title!==title||rec.summary!==summary)return null;
    return rec;
  },
  async load(item){
    const key=DuoStore.key(item);
    if(this.loaded.has(key))return this.get(item);
    if(!this.waiting.has(key)){
      this.waiting.set(key,(async()=>{
        await this.ready;
        if(this.files.has(key+".json")){
          try{
            const data=await IOUtils.readJSON(PathUtils.join(this.dir,key+".json"));
            if(typeof data.zhTitle==="string"&&typeof data.zhSummary==="string")this.records.set(key,data);
          }catch{}
        }
        this.loaded.add(key);
      })().finally(()=>this.waiting.delete(key)));
    }
    await this.waiting.get(key);
    return this.get(item);
  },
  refresh(){
    if(this.refreshTimer||!this.alive)return;
    this.refreshTimer=setTimeout(()=>{
      this.refreshTimer=null;
      if(this.alive&&this.column)Zotero.ItemTreeManager.refreshColumns();
    },300);
  },
  columnValue(item){
    if(!item?.isRegularItem())return "";
    const key=DuoStore.key(item);
    if(!this.loaded.has(key)){
      if(!this.waiting.has(key)&&this.files.has(key+".json"))this.load(item).then(r=>{if(r)this.refresh();}).catch(()=>{});
      return "";
    }
    return this.get(item)?.zhTitle||"";
  },
  async save(item,record){
    const key=DuoStore.key(item);
    const file=PathUtils.join(this.dir,key+".json");
    if(this.dir)await IOUtils.writeJSON(file,record,{tmpPath:file+"."+Services.uuid.generateUUID()+".tmp",permissions:0o600});
    this.records.set(key,record);this.files.add(key+".json");this.loaded.add(key);
    this.refresh();
    for(const [body,curr] of this.bodies){
      if(!body.isConnected){this.bodies.delete(body);continue;}
      if(curr.id===item.id)this.drawSection(body,item);
    }
  },
  drawSection(body,item){
    const doc=body.ownerDocument,rec=this.get(item),src=this.fields(item);
    const row=(tag,text,style)=>{
      const n=el(doc,tag,"",text);n.style.cssText=style;return n;
    };
    const textStyle="font-size:13px;line-height:1.7;margin:4px 0 9px;white-space:pre-wrap;user-select:text;overflow-wrap:anywhere";
    const titleStyle=textStyle+";font-weight:600";
    const button=duoButton(doc,"duo-show-metadata",rec?"打开双语对照":"翻译标题和摘要","在本机翻译或查看双语题录",()=>this.show(doc.defaultView,[item]));
    button.style.cssText="font-size:12px;margin:3px 0 7px;cursor:pointer";
    const wrap=row("div","","padding:5px 12px 10px");
    wrap.className="duo-meta-info";wrap.append(button);
    if(rec){
      wrap.append(row("div",src.title,textStyle),row("div",rec.zhTitle,titleStyle));
      if(src.summary){
        const details=row("details","",""),head=row("summary","英文摘要","cursor:pointer;font-size:12px");
        details.append(head,row("div",src.summary,textStyle));
        wrap.append(details,row("div",rec.zhSummary,textStyle));
      }
    }
    body.replaceChildren(wrap);
  },
  section(body,raw){
    const item=this.regular(raw);
    if(!item){body.replaceChildren();this.bodies.delete(body);return;}
    this.bodies.set(body,item);this.drawSection(body,item);
    this.load(item).then(r=>{
      if(r&&this.bodies.get(body)===item&&this.alive)this.drawSection(body,item);
    }).catch(()=>{});
  },
  register(pluginID,rootURI){
    this.alive=true;
    this.ready=this.initFiles().catch(()=>{this.storageError=true;});
    this.column=Zotero.ItemTreeManager.registerColumn({
      dataKey:"zhTitle",label:"中文标题",pluginID,flex:2,showInColumnPicker:true,
      dataProvider:item=>this.columnValue(item)
    });
    this.ready.then(()=>{if(this.files.size)this.refresh();});
    const icon=rootURI+"icon.svg";
    this.pane=Zotero.ItemPaneManager.registerSection({
      pluginID,paneID:"bilingual",
      header:{l10nID:"duoread-metadata",icon},sidenav:{l10nID:"duoread-side",icon},
      onItemChange:({item,setEnabled})=>setEnabled(!!this.regular(item)),
      onRender:({body,item})=>this.section(body,item),
      onDestroy:({body})=>this.bodies.delete(body)
    });
    this.id=Zotero.MenuManager.registerMenu({
      pluginID,menuID:"duoread-batch",target:"main/library/item",
      menus:[{menuType:"menuitem",l10nID:"duoread-library-command",icon,
        onShowing:(e,ctx)=>ctx.setEnabled(this.all(ctx.items).length>0),
        onCommand:(e,ctx)=>this.show(e.target.ownerGlobal||Zotero.getMainWindow(),ctx.items)}]
    });
  },
  window(win){
    const doc=win.document;
    if(doc.getElementById("duoread-batch-menu"))return;
    const tools=doc.getElementById("menu_ToolsPopup");if(!tools)return;
    win.MozXULElement.insertFTLIfNeeded("duoread.ftl");
    const menu=doc.createXULElement("menuitem");
    menu.id="duoread-batch-menu";menu.setAttribute("label","对读 · 翻译标题和摘要");
    menu.addEventListener("command",()=>this.show(win,win.ZoteroPane.getSelectedItems()));
    tools.append(menu);
  },
  show(win,selected){
    const items=this.all(selected);
    if(!items.length){
      win.alert("请在文献库中选择一篇或多篇文献，再点「对读 · 翻译标题和摘要」。");return;
    }
    this.panels.get(win)?.close();
    const panel=new DuoBatch(win,items);
    this.panels.set(win,panel);panel.build();panel.process();
  },
  close(win){
    this.panels.get(win)?.close();
    win.document.getElementById("duoread-batch-menu")?.remove();
  },
  shutdown(){
    this.alive=false;clearTimeout(this.refreshTimer);
    for(const panel of this.panels.values())panel.close();
    this.bodies.clear();
    if(this.id)Zotero.MenuManager.unregisterMenu(this.id);
    if(this.pane)Zotero.ItemPaneManager.unregisterSection(this.pane);
    if(this.column)Zotero.ItemTreeManager.unregisterColumn(this.column);
  }
};

class DuoBatch {
  constructor(win,items){
    this.win=win;this.doc=win.document;this.items=items;this.statuses=items.map(()=>"pending");
    this.engine=Services.prefs.getStringPref(duoPref+"engine","fast")==="model"?"model":"fast";
    this.cards=[];this.job=null;
  }
  build(){
    const doc=this.doc;
    const node=this.node=(tag,cls,text)=>el(doc,tag,cls,text);
    const btn=this.btn=(...args)=>duoButton(doc,...args);
    const box=this.box=(cls,...kids)=>{const b=node("div",cls);b.append(...kids);return b;};
    const fill=()=>node("span","duo-fill");
    const root=this.root=node("aside","duo-read duo-batch");
    root.setAttribute("aria-label","文献标题与摘要");
    root.append(node("style","",DUO_CSS));
    this.status=node("span","duo-small");this.status.setAttribute("role","status");
    this.pause=btn("duo-primary duo-batch-pause","暂停","暂停、继续或重试",()=>{
      if(this.job)this.stop();else this.process();
    });
    this.list=box("duo-sheet duo-batch-list");
    this.items.forEach((item,i)=>{
      const card=node("article","duo-meta-card");
      this.list.append(card);this.cards.push(card);this.render(i);
    });
    this.bar=node("div","duo-done");
    this.copy=btn("duo-batch-copy","复制全部","复制已经完成的双语标题和摘要",e=>{
      const records=this.items.map(item=>DuoLibrary.get(item)).filter(Boolean);
      duoCopy(records.map(r=>[r.title,r.zhTitle,r.summary,r.zhSummary].filter(Boolean).join("\n\n")).join("\n\n---\n\n"),e.currentTarget);
    });
    root.append(box("duo-bar",node("span","duo-mark"),node("span","duo-brand","双语标题与摘要"),
      fill(),node("span","duo-local","本机"),btn("duo-icon duo-close-batch","×","关闭并暂停",()=>this.close())),
      box("duo-tools",this.status,fill(),this.copy,this.pause),box("duo-track",this.bar),this.list,
      box("duo-foot",node("span","duo-small","原始题录不变 · 可在文献列表表头右键勾选「中文标题」")));
    doc.getElementById("zotero-pane-stack").append(root);
    this.update();
  }
  render(i,message){
    const {node,btn,box}=this;
    const item=this.items[i],r=DuoLibrary.get(item),fields=DuoLibrary.fields(item);
    const card=this.cards[i];
    card.dataset.status=this.statuses[i];
    const status={done:"已翻译",cached:"本机缓存",failed:"未完成",pending:"待翻译",empty:"无题录",running:"正在翻译"};
    const head=box("duo-line",node("span","duo-sequence",String(i+1).padStart(2,"0")),node("span","duo-detail",status[this.statuses[i]]),node("span","duo-fill"));
    if(r)head.append(btn("duo-copy-meta","复制","复制这篇的双语题录",e=>duoCopy([r.title,r.zhTitle,r.summary,r.zhSummary].filter(Boolean).join("\n\n"),e.currentTarget)));
    card.replaceChildren(head,node("div","duo-orig",fields.title||"无标题"));
    if(r?.zhTitle)card.append(node("h3","duo-zh-title",r.zhTitle));
    if(fields.summary){
      const details=node("details","duo-details");
      details.open=this.items.length===1||i===0;
      details.append(node("summary","","双语摘要"),node("div","duo-orig",fields.summary));
      if(r?.zhSummary)details.append(node("div","duo-chinese duo-zh-summary",r.zhSummary));
      card.append(details);
    }else card.append(node("div","duo-detail","文献库中未填写摘要"));
    if(message)card.append(node("div","duo-error",message));
  }
  update(){
    const ok=this.statuses.filter(s=>s==="done"||s==="cached").length;
    const failed=this.statuses.filter(s=>s==="failed").length;
    const empty=this.statuses.filter(s=>s==="empty").length;
    const done=ok+empty===this.items.length;
    this.status.textContent="已完成 "+ok+" / "+this.items.length+" 篇"+(failed?" · "+failed+" 篇失败":"")+(empty?" · "+empty+" 篇跳过":"");
    this.bar.style.width=(ok+empty)*100/this.items.length+"%";
    this.copy.disabled=!ok;
    this.pause.hidden=done;this.pause.textContent=this.job?"暂停":failed?"重试":"继续";
    this.root.dataset.status=done?"done":this.job?"running":failed?"error":"paused";
  }
  stop(){
    this.job?.cancel();this.job=null;
    const i=this.statuses.indexOf("running");
    if(i>=0){this.statuses[i]="pending";this.render(i);}
    this.update();
  }
  async process(){
    if(this.job)return;
    const job=this.job=DuoNative.ticket();this.update();
    try{
      for(const [i,item] of this.items.entries()){
        if(job.cancelled)return;
        if(!["pending","failed"].includes(this.statuses[i]))continue;
        try{
          this.statuses[i]="running";this.render(i);
          const r=await DuoLibrary.load(item);
          if(job.cancelled)return;
          if(DuoLibrary.storageError)throw Error("storage");
          const {title,summary}=DuoLibrary.fields(item);
          if(!title&&!summary)this.statuses[i]="empty";
          else if(r)this.statuses[i]="cached";
          else {
            const both=await DuoNative.translate([{text:title},{text:summary}],this.engine,job);
            if(job.cancelled)return;
            const latest=DuoLibrary.fields(item);
            if(latest.title!==title||latest.summary!==summary)throw Error("changed");
            await DuoLibrary.save(item,{title,summary,zhTitle:both[0].text,zhSummary:both[1].text,engine:this.engine});
            if(job.cancelled)return;
            this.statuses[i]="done";
          }
          this.render(i);this.update();
        }catch(err){
          if(job.cancelled)return;
          this.statuses[i]="failed";
          this.render(i,err.code?err.message:"无法处理这篇题录，请检查原文或本地写入权限。");
          this.update();
          if(["languages","model","timeout","launch"].includes(err.code)||DuoLibrary.storageError)break;
        }
      }
    }finally{if(job===this.job){this.job=null;this.update();}}
  }
  close(){this.stop();this.root.remove();DuoLibrary.panels.delete(this.win);}
}
