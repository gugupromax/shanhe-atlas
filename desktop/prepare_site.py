"""Package the working tree's runtime files only. Keep the active local tile version."""
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]

def startup_snapshot():
    """Reuse the lossless snapshot decoder with just the default phase and its references."""
    history = json.loads((ROOT / "data/history.js").read_text(encoding="utf8").split("=", 1)[1].strip().rstrip(";"))
    key = next(phase["snapshot"] for period in history["periods"] for phase in period["phases"]
               if phase["from"] <= 1128 <= phase["to"])
    source = (ROOT / "js/atlas_snapshots.js").read_text(encoding="utf8")
    match = re.search(r"^  const D = (.+);$", source, re.M)
    data = json.loads(match[1])
    phases, features, rings = {}, [], []
    feature_ids, ring_ids = {}, {}

    def ring(index):
        if index not in ring_ids:
            ring_ids[index] = len(rings)
            rings.append(data["r"][index])
        return ring_ids[index]

    def feature(index):
        if index not in feature_ids:
            item = dict(data["f"][index])
            shape = item.get("shape")
            if shape and "_p" in shape:
                item["shape"] = {"_p": [ring(value) for value in shape["_p"]]}
            elif shape and "_m" in shape:
                item["shape"] = {"_m": [[ring(value) for value in part] for part in shape["_m"]]}
            feature_ids[index] = len(features)
            features.append(item)
        return feature_ids[index]

    def phase(name):
        if name in phases:
            return
        item = dict(data["d"][name])
        for field in ("prefRef", "regionRef"):
            if item.get(field):
                phase(item[field])
        for field in ("polities", "prefectures", "regions"):
            if field in item:
                item[field] = [feature(value) for value in item[field]]
        phases[name] = item

    phase(key)
    packed = json.dumps({"r": rings, "f": features, "d": phases}, ensure_ascii=False, separators=(",", ":"))
    source = source[:match.start(1)] + packed + source[match.end(1):]
    return source.replace("window.ATLAS_SNAPSHOTS = out;", "Object.assign(window.ATLAS_SNAPSHOTS ||= {}, out);").replace(
        "window.ATLAS_FULL_SNAPSHOTS_LOADED = true;", "")

def desktop_html(page, html, has_tang_tiles):
    # Only the packaged HTML is adapted. Retain reference citations in articles.
    html = re.sub(r'<script\b[^>]*\bsrc="https://(?:events\.vercount\.one|static\.cloudflareinsights\.com)/[^"]*"[^>]*>\s*</script>', '', html)
    if page.startswith('topics/'):
        html = re.sub(r'<a\b[^>]*\bhref="[^"]*[?&;]lang=en(?:&[^"]*)?"[^>]*>[^<]*</a>', '', html)
        html = re.sub(r'(<nav\b[^>]*class="top-nav"[^>]*>)(.*?)(</nav>)',
                      lambda m:m[1]+re.sub(r'<a\b[^>]*href="https://github\.com/[^"]+"[^>]*>[^<]*</a>','',m[2])+m[3],
                      html, flags=re.S)
    if page=="index.html":
        if not has_tang_tiles:
            html = html.replace('id="atlas-app-script"', 'id="atlas-app-script" data-tang-tiles="absent"', 1)
        # The regular controller binds its language button during construction.
        # Hide the groups before first paint, then detach them once binding is complete.
        head = """<style>.locale-pill-group,.github-pill-group,#more-popover{display:none!important}
.desktop-references{display:flex;gap:12px;font-size:12px;padding-top:6px}.desktop-references a{color:inherit}</style>
<script>(()=>{const url=new URL(location.href);
if(url.searchParams.has('lang')){url.searchParams.delete('lang');history.replaceState(history.state,'',url);}
window.ATLAS_DESKTOP_DEFAULT_PHASE = url.searchParams.get('year')==='1128';
if(window===top&&url.searchParams.get('desktop3d')==='1'){
  const mode=new MutationObserver(()=>{const button=document.getElementById('fusion-3d');if(button&&window.atlasFusion){mode.disconnect();button.click();}});
  mode.observe(document.documentElement,{subtree:true,childList:true});
}
window.addEventListener('atlas-controller-ready',()=>{
  const menu=document.querySelector('#more-popover');
  if(menu){
    const refs=document.createElement('div'); refs.className='desktop-references';
    for(const a of menu.querySelectorAll('a[href="map-sources.html"],a[href="historical-map-references.html"]')){
      const link=document.createElement('a');link.href=a.href;link.textContent=a.querySelector('.more-link-title').textContent;refs.append(link);
    }
    document.querySelector('#layers-popover').append(refs);
  }
  document.querySelectorAll('.locale-pill-group,.github-pill-group,#more-popover').forEach(el=>el.remove());
},{once:true});})();</script>"""
        html=html.replace('<head>', '<head>\n'+head, 1)
        marker = "var link = document.createElement('link');"
        html = html.replace(marker, 'if (window.ATLAS_DESKTOP_DEFAULT_PHASE) return; ' + marker, 1)
    return html

def checked_tang_tiles():
    tiles = ROOT / "assets/tang-741-tiles"
    manifest_path = tiles / "manifest.json"
    if not manifest_path.is_file():
        return []
    raw = manifest_path.read_bytes()
    check = subprocess.run(["node", str(ROOT / "scripts/build_tang_741_tiles.cjs"), "--check"],
                           capture_output=True, text=True, encoding="utf-8", errors="replace")
    if check.returncode != 0 or not manifest_path.is_file() or manifest_path.read_bytes() != raw:
        reason = (check.stderr or check.stdout).splitlines()
        print("741 年离线瓦片未打包，改用实时底图。"
              + (" " + reason[0] if reason else " 构建期间清单已变更。"), file=sys.stderr)
        return []
    manifest = json.loads(raw)
    return [manifest_path, *(tiles / manifest["directory"] / name for name in manifest["files"])]

def main(output):
    files = set()
    for extension in ("*.html", "*.js", "*.css", "manifest.webmanifest", "llms.txt", "LICENSE"):
        files.update(ROOT.glob(extension))
    for directory in ("css", "js", "vendor", "topics", "licenses", "geojson", "assets", "battles", "data"):
        for path in (ROOT / directory).rglob("*"):
            rel = path.relative_to(ROOT)
            if not path.is_file() or any(p.startswith(".") for p in rel.parts):
                continue
            if rel == Path("battles/changshe-conference.local.png"):
                continue
            if rel.parts[:2] in (("data", "atlas"), ("data", "sources"), ("assets","tang-741-tiles")):
                continue
            if rel.parts[:2] == ("data","tiles") and rel.name != "period-admin.js":
                continue
            if path.suffix.lower() not in {".js",".css",".html",".json",".svg",".png",".webp",".jpg",".jpeg",".mp3",".woff",".woff2",".md",".txt"}:
                continue
            files.add(path)
    tang_files = checked_tang_tiles()
    files.update(tang_files)
    with ZipFile(output, "w") as archive:
        for path in sorted(files, key=lambda path: path.relative_to(ROOT).as_posix()):
            name = path.relative_to(ROOT).as_posix()
            if path.suffix == ".html":
                data = desktop_html(name, path.read_text(encoding="utf-8"), bool(tang_files))
            elif name == "js/atlas_boot.js":
                data = path.read_text(encoding="utf8") + "\nif(window.ATLAS_DESKTOP_DEFAULT_PHASE){\n" + startup_snapshot() + "\n}"
            else:
                data = path.read_bytes()
            # A fixed timestamp keeps equivalent builds on the same installed cache.
            entry = ZipInfo(name)
            entry.create_system = 0
            archive.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=4)
        required = {"index.html","integration.css","terrain.html","terrain-style.css",
                    "js/app.js","battles/changshe.html","topics/index.html","data/tiles/period-admin.js"}
        missing = required.difference(archive.namelist())
        if missing:
            raise RuntimeError("Missing desktop assets: "+", ".join(sorted(missing)))
    digest=hashlib.sha256(output.read_bytes()).hexdigest()
    output.with_suffix(".id").write_text(digest,encoding="ascii")
    catalog=ET.Element("phases")
    history=json.loads((ROOT/"data/history.js").read_text(encoding="utf8").split("=",1)[1].strip().rstrip(";"))
    for period in history["periods"]:
        for phase in period["phases"]:
            ET.SubElement(catalog,"phase",id=phase["snapshot"],start=str(phase["from"]),end=str(phase["to"]))
    output.with_suffix(".xml").write_bytes(ET.tostring(catalog,encoding="utf-8"))
    print("Desktop site:",len(files),"files,",output.stat().st_size,"bytes,",digest[:12])

if __name__ == "__main__":
    main(Path(sys.argv[1]))
