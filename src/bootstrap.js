const DuoRead = {
  openPanels:new Map(),
  pending:new Set(),
  running:false,
  async open(reader,selection="",where=null,mode="translation"){
    if(!reader?._iframe||reader.type!=="pdf")return;
    const frame=reader._iframe;
    let panel=this.openPanels.get(frame);
    if(panel){
      if(selection) panel.excerpt(selection,where);
      else if(mode!=="translation")panel.desk.switch(mode);
      else panel.close();
      return;
    }
    if(this.pending.has(frame))return;
    this.pending.add(frame);
    try{
      let pdf;
      for(let i=0;i<100;i++){
        if(!this.running||!frame.isConnected)return;
        if((pdf=getPDF(reader)))break;
        await new Promise(r=>setTimeout(r,100));
      }
      if(!pdf){
        frame.ownerGlobal.alert("请等 PDF 加载完成，使用普通 PDF 视图，再点「双语」。");
        return;
      }
      panel=new DuoPanel(reader,pdf,()=>this.openPanels.delete(frame));
      this.openPanels.set(frame,panel);
      panel.build();
      // Selecting text alone never starts translating the entire document.
      if(selection)panel.excerpt(selection,where);
      if(mode!=="translation")panel.desk.switch(mode);
      await panel.reset(!selection&&mode==="translation");
    }catch(e){
      panel?.close();
      Zotero.debug("DuoRead: reader setup failed ("+e.name+" at "+e.lineNumber+")");
      if(frame.isConnected)frame.ownerGlobal.alert("无法打开对读。请重新打开 PDF 并使用连续纵向视图。");
    }finally{this.pending.delete(frame);}
  },
  button(doc,reader,text,where){
    const selection=!!text;
    const btn=duoButton(doc,"toolbar-button wide-button duo-reader-entry "+(selection?"duo-reader-selection":"duo-reader-toolbar"),
      selection?"翻译选段":"双语",selection?"在本机翻译选中文字":"对读 · 在本机翻译全文 / 关闭译文栏",
      e=>{e.preventDefault();e.stopPropagation();DuoRead.open(reader,text,where);});
    btn.style.cssText="display:inline-flex;align-items:center;justify-content:center;min-width:fit-content;width:auto;height:26px;white-space:nowrap;cursor:pointer;padding:0 8px;font-size:12px;font-weight:550;border-radius:6px;color:inherit";
    btn.setAttribute("data-tabstop","1");
    return btn;
  },
  toolbar({reader,doc,append}){
    if(reader.type==="pdf" && (reader.tabID || reader._iframe?.id==="reader"))append(DuoRead.button(doc,reader,""));
  },
  selection({reader,doc,params,append}){
    const text=params?.annotation?.text?.trim();
    if(reader.type!=="pdf"||!text)return;
    const pos=params.annotation.position,rect=pos?.rects?.[0];
    const where=Number.isInteger(pos?.pageIndex)?{page:pos.pageIndex,point:rect?[Number(rect[0]),Number(rect[3])]:null}:null;
    append(DuoRead.button(doc,reader,text,where));
  },
  existing(){
    for(const reader of Zotero.Reader._readers||[]){
      try{
        if(reader.type!=="pdf")continue;
        const doc=reader._iframeWindow?.document;
        const target=doc?.querySelector(".toolbar .custom-sections");
        if(!target||target.querySelector(".duo-reader-toolbar"))continue;
        const holder=el(doc,"div","section duo-reader-holder");
        holder.append(this.button(doc,reader,""));target.append(holder);
      }catch{}
    }
  },
  menu(win){
    const doc=win.document,tools=doc.getElementById("menu_ToolsPopup");
    if(!tools||doc.getElementById("duoread-tools"))return;
    const item=doc.createXULElement("menuitem");
    item.id="duoread-tools";item.setAttribute("label","对读 · PDF 双语阅读");
    item.addEventListener("command",()=>{
      const reader=Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID);
      if(reader?.type==="pdf")this.open(reader);
      else win.alert("请先打开一篇英文 PDF，再点击阅读器右上方的「双语」。");
    });
    const review=doc.createXULElement("menuitem");
    review.id="duoread-review";review.setAttribute("label","对读 · 论文速读与问答");
    review.addEventListener("command",()=>{
      const reader=Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID);
      if(reader?.type==="pdf")this.open(reader,"",null,"overview");
      else win.alert("请先打开 PDF，再使用论文速读。");
    });
    tools.append(item,review);
    DuoLibrary.window(win);
  }
};
function install(){}
function uninstall(){}
function startup({id,rootURI}){
  DuoRead.running=true;
  Zotero.Reader.registerEventListener("renderToolbar",DuoRead.toolbar,id);
  Zotero.Reader.registerEventListener("renderTextSelectionPopup",DuoRead.selection,id);
  DuoLibrary.register(id,rootURI);
  Zotero.uiReadyPromise.then(()=>{
    if(!DuoRead.running)return;
    for(const win of Zotero.getMainWindows())DuoRead.menu(win);
    DuoRead.existing();
  });
}
function onMainWindowLoad({window}){DuoRead.menu(window);}
function onMainWindowUnload({window}){
  DuoLibrary.close(window);
  window.document.getElementById("duoread-tools")?.remove();
  window.document.getElementById("duoread-review")?.remove();
  for(const panel of DuoRead.openPanels.values())if(panel.win===window)panel.close();
}
async function shutdown(){
  DuoRead.running=false;
  Zotero.Reader.unregisterEventListener("renderToolbar",DuoRead.toolbar);
  Zotero.Reader.unregisterEventListener("renderTextSelectionPopup",DuoRead.selection);
  for(const panel of DuoRead.openPanels.values())panel.close();
  for(const win of Zotero.getMainWindows())onMainWindowUnload({window:win});
  DuoLibrary.shutdown();
  for(const reader of Zotero.Reader._readers||[]){
    try{
      for(const btn of reader._iframeWindow.document.querySelectorAll(".duo-reader-entry,.duo-reader-holder"))btn.remove();
    }catch{}
  }
  await DuoStore.queue;
  await DuoNative.shutdown();
}
