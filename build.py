"""Build the self-contained macOS/arm64 Zotero XPI without downloads."""
import base64, json, pathlib, subprocess, zipfile
root=pathlib.Path(__file__).resolve().parent
src=root/'src'
build=root/'build'
build.mkdir(exist_ok=True)
exe=build/'translate'
subprocess.run(['swiftc','-target','arm64-apple-macosx26.0','-module-cache-path',str(build/'module-cache'),
                '-O','-parse-as-library',str(root/'native'/'Translate.swift'),'-o',str(exe)],check=True)
subprocess.run(['codesign','--verify',str(exe)],check=True)
js='\n'.join((src/name).read_text() for name in ['core.js','native.js','research.js','notebook.js','desk.js','panel.js','library.js','bootstrap.js'])
js=js.replace('/*BINARY*/null',json.dumps(base64.b64encode(exe.read_bytes()).decode()))
js=js.replace('/*STYLE*/null',json.dumps((src/'panel.css').read_text(),ensure_ascii=False))
(build/'bootstrap.js').write_text(js)
with zipfile.ZipFile(build/'DuoRead.xpi','w',compression=zipfile.ZIP_DEFLATED) as z:
 for f in [src/'manifest.json',src/'icon.svg',build/'bootstrap.js']: z.write(f,f.name)
 for f in sorted((src/'locale').rglob("*.ftl")): z.write(f,str(f.relative_to(src)))
print(build/"DuoRead.xpi")
