using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using System.Xml.Linq;

namespace Shanhe {
internal sealed class Viewer : Window {
    readonly WebAtlas web;
    readonly string proof;
    internal Viewer(string query,string evidence){
        proof=evidence;Title="山河图集";Width=1380;Height=850;MinWidth=690;MinHeight=480;
        WindowStartupLocation=WindowStartupLocation.CenterScreen;
        if(proof!=null){
            Directory.CreateDirectory(proof);
            WindowStartupLocation=WindowStartupLocation.Manual;Left=SystemParameters.VirtualScreenLeft-Width-30;
            Top=SystemParameters.VirtualScreenTop;ShowActivated=false;ShowInTaskbar=false;
        }
        web=new WebAtlas(proof==null?Path.Combine(RuntimeFiles.Home,"Profile"):Path.Combine(proof,"profile"),proof!=null);
        Content=web;
        Loaded+=async(s,e)=>{await web.Open(query);if(proof!=null)await VerifyWeb();};
        Closed+=(s,e)=>web.Dispose();
    }
    async Task WaitWeb(string expression){
        var watch=Stopwatch.StartNew();
        while(watch.Elapsed.TotalSeconds<90){
            if(web.Failure!=null)throw web.Failure;
            if(web.Core!=null && await web.Core.ExecuteScriptAsync("Boolean("+expression+")")=="true")return;
            await Task.Delay(100);
        }
        string info=web.Core==null?"no controller":await web.Core.ExecuteScriptAsync("JSON.stringify([location.href,document.readyState,window.atlasApp?.year,document.querySelector('#fusion-status')?.textContent,document.querySelector('#fusion-terrain')?.contentDocument?.body?.dataset?.surfaceYear,document.querySelector('#fusion-terrain')?.contentDocument?.querySelector('#fatal-message')?.textContent])");
        throw new TimeoutException("等待界面超时 "+expression+" "+info);
    }
    async Task VerifyWeb(){
        try{
            Directory.CreateDirectory(proof);
            await WaitWeb("window.atlasApp && atlasApp.year===1128 && document.querySelector('#grp-polities [data-polity-title=\"南宋\"]') && atlasApp.locale==='zh' && !document.querySelector('#desktop-native,#act-locale,#act-locale-hant,#act-github-star,#act-more-menu')");
            double ms=(DateTime.UtcNow-Process.GetCurrentProcess().StartTime.ToUniversalTime()).TotalMilliseconds;
            await WaitWeb("getComputedStyle(document.querySelector('#fusion-terrain')).position==='absolute'");
            using(var f=File.Create(Path.Combine(proof,"首页.png")))await web.Core.CapturePreviewAsync(Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat.Png,f);
            await web.Core.ExecuteScriptAsync("document.querySelector('#act-layers-menu').click()");
            await WaitWeb("document.querySelector('#act-layers-menu').getAttribute('aria-expanded')==='true'");
            await web.Core.ExecuteScriptAsync("document.querySelector('#chk-admin-counties').click()");
            await WaitWeb("document.querySelector('#chk-admin-counties').checked");
            using(var f=File.Create(Path.Combine(proof,"完整图集.png")))await web.Core.CapturePreviewAsync(Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat.Png,f);
            await web.Core.ExecuteScriptAsync("document.querySelector('#act-layers-menu').click();const i=document.querySelector('#inp-map-search');i.focus();i.value='苏轼';i.dispatchEvent(new Event('input',{bubbles:true}));");
            await WaitWeb("document.querySelector('#map-search-results:not(.is-hidden)')?.innerText.includes('苏轼')");
            web.Core.IsMuted=true;
            await web.Core.CallDevToolsProtocolMethodAsync("Runtime.evaluate","{\"expression\":\"document.querySelector('#act-music').click()\",\"userGesture\":true}");
            await WaitWeb("window.atlasApp.musicAudio?.currentTime>0");
            await web.Core.ExecuteScriptAsync("document.querySelector('#act-music').click()");
            await web.Core.ExecuteScriptAsync("document.querySelector('#fusion-3d').click()");
            await WaitWeb("document.querySelector('#viewport-frame.fusion-is-3d') && document.querySelector('#fusion-terrain').contentDocument.body.dataset.surfaceYear==='1128'");
            await web.Core.ExecuteScriptAsync("document.querySelector('#fusion-flat').click();atlasApp.jumpToYear(741,false)");
            await WaitWeb("atlasApp.year===741 && !atlasApp.svg.classList.contains('is-awaiting-snapshot')");
            await web.Core.ExecuteScriptAsync("let s=document.querySelector('#act-topic-select');s.value='sandbox-changshe';s.dispatchEvent(new Event('change',{bubbles:true}))");
            await WaitWeb("location.pathname.endsWith('/battles/changshe.html') && document.querySelector('#situation-intro')?.hidden===false && typeof document.querySelector('#intro-close')?.onclick==='function'");
            await web.Core.ExecuteScriptAsync("document.querySelector('#intro-close').click()");
            await WaitWeb("document.querySelector('#situation-intro').hidden && document.querySelector('#views [data-atlas-view=changshe]').getAttribute('aria-pressed')==='true'");
            await WaitWeb("(()=>{const d=document.querySelector('#national-atlas')?.contentDocument?.querySelector('#fusion-terrain')?.contentDocument;const e=d?.querySelector('body[data-surface-quality=detail] [data-army=jin]');return e && e.getBoundingClientRect().width>0 && d.defaultView.getComputedStyle(e).visibility==='visible'})()");
            using(var f=File.Create(Path.Combine(proof,"专题.png")))await web.Core.CapturePreviewAsync(Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat.Png,f);
            await web.Core.ExecuteScriptAsync("document.querySelector('header a[href=\"../\"]').click()");
            await WaitWeb("location.pathname==='/index.html' && window.atlasApp && atlasApp.locale==='zh' && !document.querySelector('#desktop-native,#act-locale,#act-locale-hant,#act-github-star,#act-more-menu')");
            if(!web.LocalResponses.Contains("/data/context.js")||!web.LocalResponses.Contains("/assets/changshe-1128-base.webp"))
                throw new InvalidDataException("未观察到全国高程或长社底图的本地读取。");
            File.WriteAllText(Path.Combine(proof,"ui.txt"),string.Format(CultureInfo.InvariantCulture,
                "first_interactive_ms={0:F0}\\nzh-only toolbar, county layers, search, music, 1128 WebGL, 741, Changshe 3D and return: passed\\nlocal DEM and Changshe texture: HTTP 200, external proxy unavailable\\n",ms));
        }catch(Exception e){File.WriteAllText(Path.Combine(proof,"error.txt"),e.ToString());Environment.ExitCode=1;}
        Close();
    }
}
internal static class Program {
    [STAThread] static int Main(string[] args){RuntimeFiles.InstallResolver();return Run(args);}
    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    static int Run(string[] args){
        string place=null,resource=null,proof=null;int year=1128;bool explicitYear=false,terrain=false;
        try{
            for(int i=0;i<args.Length;i++){
                string key=args[i];
                if(key=="--native"||key=="--3d"){terrain=true;continue;}
                if(i+1==args.Length)throw new ArgumentException("命令行参数缺少值");
                string value=args[++i];
                switch(key){
                    case "--resource":resource=Path.GetFileNameWithoutExtension(value);break;
                    case "--place":place=value;break;
                    case "--year":year=int.Parse(value,CultureInfo.InvariantCulture);explicitYear=true;break;
                    case "--verify":case "--verify-ui":proof=Path.GetFullPath(value);break;
                    default:throw new ArgumentException("未知参数 "+key);
                }
            }
            if(resource!=null){
                using(var src=typeof(Program).Assembly.GetManifestResourceStream("site.xml")){
                    var match=XElement.Load(src).Elements("phase").FirstOrDefault(p=>(string)p.Attribute("id")==resource&&
                        (!explicitYear||((int)p.Attribute("start")<=year&&year<=(int)p.Attribute("end"))));
                    if(match==null)throw new ArgumentException("快照编号不存在或年份不匹配。");
                    if(!explicitYear)year=(int)match.Attribute("start");
                }
            }
            if(year==0||year < -403||year>2026)throw new ArgumentException("年份超出图集范围。");
            string query="?year="+year.ToString(CultureInfo.InvariantCulture);
            if(place!=null){
                var xy=place.Split(',','，');double x,y;
                if(xy.Length==2 && double.TryParse(xy[0],NumberStyles.Float,CultureInfo.InvariantCulture,out x) &&
                    double.TryParse(xy[1],NumberStyles.Float,CultureInfo.InvariantCulture,out y) && x>=-180&&x<=180&&y>=-85&&y<=85)
                    query+="&center="+x.ToString(CultureInfo.InvariantCulture)+","+y.ToString(CultureInfo.InvariantCulture)+"&zoom=7";
                else query+="&place="+Uri.EscapeDataString(place);
            }
            if(terrain)query+="&desktop3d=1";
            var app=new Application();app.Run(new Viewer(query,proof));return Environment.ExitCode;
        }catch(Exception e){
            if(proof!=null){Directory.CreateDirectory(proof);File.WriteAllText(Path.Combine(proof,"error.txt"),e.ToString());}
            else MessageBox.Show(e.Message,"山河图集",MessageBoxButton.OK,MessageBoxImage.Error);
            return 1;
        }
    }
}
}
