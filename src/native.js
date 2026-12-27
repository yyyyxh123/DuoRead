// One local helper per batch. It has no server and never receives file paths.
// The compiled Swift program is embedded by build.py, not fetched at runtime.
const DuoNative = (() => {
  const executable = /*BINARY*/null;
  let helper = null;
  const active = new Set();
  const messages = {
    languages: "缺少离线语言包。请在 macOS 的「语言与地区」中下载英语和简体中文，或切换到端侧语言模型。",
    model: "端侧语言模型未就绪，请切换到离线翻译。",
    translate: "系统翻译未能处理这一段，可重试或换用端侧语言模型。",
    generation: "端侧模型未能完成这段翻译，可重试或改用离线翻译。",
    timeout: "本机模型响应超时。请重试，或改用离线翻译。",
    launch: "无法启动本机翻译组件。需要配备 Apple 芯片的 Mac 和 macOS 26 或以上版本。",
    response: "本机翻译没有返回完整译文，请重试。",
    invalid: "文本超出本机模型的输入范围。"
  };
  class LocalError extends Error {
    constructor(code) { super(messages[code] || messages.response); this.code = code; }
  }
  async function unpack() {
    if (!Zotero.isMac) throw new LocalError("launch");
    const dir = await IOUtils.createUniqueDirectory(PathUtils.tempDir,"DuoRead",0o700);
    const path = PathUtils.join(dir,"DuoReadTranslate");
    try {
      const data = atob(executable);
      const bytes = new Uint8Array(data.length);
      for (let i=0; i<data.length; i++) bytes[i] = data.charCodeAt(i);
      await IOUtils.write(path,bytes,{mode:"create"});
      await IOUtils.setPermissions(path,0o700);
      return {path,dir};
    } catch (e) {
      await IOUtils.remove(dir,{recursive:true,ignoreAbsent:true}).catch(()=>{});
      throw e;
    }
  }
  function ticket() {
    return {cancelled:false, child:null, cancel(){
      this.cancelled=true;
      this.child?.kill().catch(()=>{});
    }};
  }
  async function request(texts,engine,job) {
    if (job.cancelled) return [];
    let child, timeout, expired=false;
    try {
      const {Subprocess} = ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");
      const {path} = await (helper ??= unpack().catch(err => {helper=null; throw err;}));
      if (job.cancelled) return [];
      child = await Subprocess.call({command:path});
      job.child = child;
      active.add(child);
      if (job.cancelled) {await child.kill();return [];}
      timeout = setTimeout(()=>{expired=true;child.kill().catch(()=>{});},engine==="fast"?60000:150000);
      await child.stdin.write(JSON.stringify({texts,engine}));
      await child.stdin.close();
      let data = "";
      for (;;) {
        const part = await child.stdout.readString();
        if (!part) break;
        data += part;
        if (data.length > 2000000) throw new LocalError("response");
      }
      const {exitCode} = await child.wait();
      if (job.cancelled) return [];
      if (expired) throw new LocalError("timeout");
      if (exitCode !== 0 || !data) throw new LocalError("launch");
      const result = JSON.parse(data);
      if (result.error) throw new LocalError(result.error);
      if (result.texts?.length !== texts.length || result.texts.some(x=>typeof x!=="string"||!x.trim())) {
        throw new LocalError("response");
      }
      return result.texts;
    } catch(e) {
      if (child) await child.kill().catch(()=>{});
      if (job.cancelled) return [];
      if (e instanceof LocalError) throw e;
      // Avoid sending source strings or responses to the Zotero debug log.
      Zotero.debug("DuoRead: local process failed (" + e.name + ", " + (e.result || "n/a") + ")");
      throw new LocalError(expired?"timeout":"launch");
    } finally {
      if (timeout) clearTimeout(timeout);
      job.child = null;
      active.delete(child);
    }
  }
  async function translate(paras,engine,job) {
    const {tasks,result} = DuoCore.plan(paras,engine);
    const batch = engine==="fast"?20:2;
    for (let n=0; n<tasks.length; n+=batch) {
      const group = tasks.slice(n,n+batch);
      const values = await request(group.map(t=>t.piece),engine,job);
      if (job.cancelled) return null;
      values.forEach((value,i)=>group[i].save(value));
    }
    return result();
  }
  async function shutdown(){
    await Promise.allSettled(Array.from(active,c=>c.kill()));
    if (helper) {
      const {dir}=await helper;
      await IOUtils.remove(dir,{recursive:true,ignoreAbsent:true});
      helper=null;
    }
  }
  return {ticket,translate,request,shutdown};
})();
