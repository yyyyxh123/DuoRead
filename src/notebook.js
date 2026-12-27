// Separate, local-only storage. No Zotero.Item.save or Zotero sync writes.
const DuoStore = {
  changed:new Set(), queue:Promise.resolve(), entries:[],
  key(item){return Number(item.libraryID)+"-"+String(item.key).replace(/[^a-zA-Z0-9]/g,"");},
  title(item){
    const parent=item.parentItem || item;
    return String(parent.getField("title")||item.getField("title")||"未命名文献").replace(/<[^>]+>/g,"").trim();
  },
  init(){
    if(!this.ready)this.ready=this.load();
    return this.ready;
  },
  async load(){
    this.dir=PathUtils.join(PathUtils.profileDir,"duoread-personal");
    this.file=PathUtils.join(this.dir,"notebook.json");
    await IOUtils.makeDirectory(this.dir,{createAncestors:true,permissions:0o700});
    if(await IOUtils.exists(this.file)){
      const list=await IOUtils.readJSON(this.file);
      if(!Array.isArray(list)||!list.every(row=>row&&typeof row.id==="string"&&
        typeof row.source==="string"&&typeof row.target==="string"&&Number.isInteger(row.page)))throw Error("invalid notebook");
      this.entries=list;
    }
  },
  write(fn){
    const task=this.queue.then(async()=>{
      await this.init();
      const list=fn(this.entries);
      if(!list)return;
      await IOUtils.writeJSON(this.file,list,{tmpPath:this.file+".tmp",permissions:0o600});
      this.entries=list;
      for(const changed of this.changed)try{changed();}catch{}
    });
    this.queue=task.catch(()=>{});
    return task;
  },
  async add(entry){
    let fresh=false;
    await this.write(list=>{
      if(list.some(r=>r.doc===entry.doc&&r.page===entry.page&&r.kind===entry.kind&&r.source===entry.source))return;
      fresh=true;
      return [...list,{...entry,id:Services.uuid.generateUUID().toString(),note:""}];
    });
    return fresh;
  },
  async exportFile(win,name,content){
    const {FilePicker}=ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
    const picker=new FilePicker();
    picker.init(win,"导出本地笔记",picker.modeSave);
    picker.defaultString=name.replace(/[/\\:*?"<>|\x00-\x1f]/g,"_").slice(0,80)+".md";
    picker.defaultExtension="md";picker.appendFilter("Markdown","*.md");
    const rv=await picker.show();
    if(rv!==picker.returnOK&&rv!==picker.returnReplace)return false;
    await this.writeMarkdown(picker.file,content,rv===picker.returnReplace);
    return true;
  },
  async writeMarkdown(path,content,overwrite){
    if(!/\.md$/i.test(path))throw Error("Markdown extension required");
    await IOUtils.writeUTF8(path,content,{mode:overwrite?"overwrite":"create",tmpPath:path+".duoread-"+Services.uuid.generateUUID().toString()+".tmp",permissions:0o600});
  }
};

class DuoNotebook {
  constructor(owner,view){
    this.owner=owner;this.panel=owner.panel;this.view=view;
    this.item=Zotero.Items.get(this.panel.reader.itemID);
    this.key=DuoStore.key(this.item);
    this.kind="quote";
    this.refresh=()=>{if(!this.view.hidden&&!this.editing)this.draw();};
    DuoStore.changed.add(this.refresh);
    const {node,btn,box}=owner;
    this.chips=["quote","term"].map((kind,i)=>btn("duo-chip duo-select-"+kind,i?"术语库":"本篇摘录",i?"查看所有文献的收藏术语":"查看本篇的双语摘录",()=>{
      this.kind=kind;this.search.value="";this.editing=null;this.draw();
    }));
    this.search=node("input","duo-input duo-filter");
    this.search.placeholder="搜索原文、译文或笔记";
    this.search.setAttribute("aria-label",this.search.placeholder);
    this.search.addEventListener("input",()=>this.draw());
    this.total=node("div","duo-detail");
    this.list=box("duo-saved-list");
    this.exportButton=btn("duo-primary duo-export","导出 Markdown","将当前列表保存到本地 Markdown 文件",async()=>{
      const list=this.filtered();
      if(!list.length)return;
      const title=this.kind==="term"?"对读 · 术语库":DuoStore.title(this.item)+" · 双语摘录";
      try{
        if(await DuoStore.exportFile(this.panel.win,title,DuoResearch.markdown(title,list)))this.owner.notice("已导出 "+list.length+" 条");
      }catch{this.owner.notice("导出失败，请选用 .md 文件并检查写入权限。");}
    });
    this.copyButton=btn("duo-copy-md","复制","复制当前列表为 Markdown",e=>{
      const title=this.kind==="term"?"对读 · 术语库":DuoStore.title(this.item)+" · 双语摘录";
      duoCopy(DuoResearch.markdown(title,this.filtered()),e.currentTarget);
    });
    this.view.append(box("duo-line",...this.chips,node("span","duo-fill"),this.copyButton,this.exportButton),
      this.search,this.total,this.list);
  }
  async show(){
    try{await DuoStore.init();if(!this.panel.closed)this.draw();}
    catch{this.owner.notice("本机收藏文件无法读取，已有内容保留。");}
  }
  async save(kind,source,target,page,point,btn){
    if(!source||!target)return;
    btn.disabled=true;
    try{
      const fresh=await DuoStore.add({kind,source:source.trim(),target:target.trim(),page,point,
        doc:this.key,title:DuoStore.title(this.item)});
      this.owner.notice(fresh?(kind==="term"?"已保存到术语库":"已保存到本篇摘录"):"已收藏过这段内容");
    }catch{this.owner.notice("收藏失败，请检查配置目录的写入权限。");}
    finally{btn.disabled=false;}
  }
  filtered(){
    const query=this.search.value.toLowerCase().trim();
    return DuoStore.entries.filter(r=>r.kind===this.kind&&(r.kind==="term"||r.doc===this.key)&&
      (!query||[r.source,r.target,r.note,r.title].some(s=>String(s||"").toLowerCase().includes(query))))
      .sort((a,b)=>this.kind==="term"?a.source.localeCompare(b.source):a.page-b.page);
  }
  draw(){
    const {node,btn,box}=this.owner;
    this.chips.forEach((b,i)=>b.setAttribute("aria-pressed",String(this.kind===(i?"term":"quote"))));
    const list=this.filtered();
    this.copyButton.disabled=this.exportButton.disabled=!list.length;
    this.total.textContent=(this.kind==="term"?"所有文献":"当前 PDF")+" · "+list.length+" 条";
    this.list.replaceChildren();
    if(!list.length){
      this.list.append(node("p","duo-empty",this.search.value?"没有找到匹配的收藏。":
        "在 PDF 里选中文字，点「翻译选段」，再点「"+(this.kind==="term"?"收藏术语":"存为摘录")+"」。"));
    }
    for(const row of list){
      const here=row.doc===this.key;
      const article=node("article","duo-clip");
      const page=here?this.owner.link(row):node("span","duo-detail",row.title+" · 第 "+(row.page+1)+" 页");
      const edit=btn("duo-edit","编辑","修改译文和笔记",()=>{this.editing=row.id;this.draw();});
      const del=btn("duo-delete","移除","移除这一条收藏",async()=>{
        const saved=row;
        try{
          await DuoStore.write(all=>all.filter(r=>r.id!==saved.id));
          this.owner.notice("已移除收藏",async()=>{
            await DuoStore.write(all=>all.some(r=>r.id===saved.id)?null:[...all,saved]);
          });
        }catch{this.owner.notice("移除失败。");}
      });
      article.append(box("duo-line",page,node("span","duo-fill"),edit,del),node("div","duo-orig",row.source));
      if(this.editing===row.id){
        const target=node("textarea","duo-input duo-edit-target");target.value=row.target;
        target.setAttribute("aria-label","修改译文");target.rows=3;
        const note=node("textarea","duo-input duo-edit-note");note.value=row.note||"";note.placeholder="写下你的理解或问题";note.rows=3;
        note.setAttribute("aria-label","个人笔记");
        article.append(target,note,box("duo-line",
          btn("duo-primary duo-save-note","保存","保存到本机",async()=>{
            if(!target.value.trim()){target.focus();return;}
            try{await DuoStore.write(all=>all.map(r=>r.id===row.id?{...r,target:target.value.trim(),note:note.value.trim()}:r));
              this.editing=null;this.draw();this.owner.notice("笔记已保存");}
            catch{this.owner.notice("写入失败，编辑内容仍在输入框。");}
          }),btn("","取消","放弃修改",()=>{this.editing=null;this.draw();})));
        edit.hidden=del.hidden=true;
      }else{
        article.append(node("div","duo-chinese",row.target));
        if(row.note)article.append(node("p","duo-note",row.note));
      }
      this.list.append(article);
    }
  }
  close(){DuoStore.changed.delete(this.refresh);}
}
