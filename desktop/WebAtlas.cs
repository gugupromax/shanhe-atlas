using System;
using System.Diagnostics;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace Shanhe {
internal sealed class WebAtlas : Grid, IDisposable {
    const string Host="atlas.shanhe.example";
    internal const string BaseUrl="https://atlas.shanhe.example/";
    readonly WebView2 web=new WebView2();
    readonly StackPanel message=new StackPanel{VerticalAlignment=VerticalAlignment.Center,HorizontalAlignment=HorizontalAlignment.Center};
    readonly TextBlock state=new TextBlock{Text="正在打开本地图集…",FontSize=17,Margin=new Thickness(12),TextAlignment=TextAlignment.Center};
    readonly Button retry=new Button{Content="重新打开图集",Padding=new Thickness(16,6,16,6),HorizontalAlignment=HorizontalAlignment.Center};
    readonly string profile;
    Task init;
    bool disposed;
    readonly bool verify;
    internal readonly HashSet<string> LocalResponses=new HashSet<string>();
    string startQuery;
    internal Exception Failure {get;private set;}
    internal CoreWebView2 Core{get{return web.CoreWebView2;}}
    internal WebAtlas(string userData,bool verifyOffline){
        verify=verifyOffline;
        profile=userData;
        Background=new SolidColorBrush(Color.FromRgb(245,241,232));
        web.Visibility=Visibility.Collapsed;Children.Add(web);
        message.Children.Add(state);message.Children.Add(retry);retry.Visibility=Visibility.Collapsed;Children.Add(message);
        retry.Click+=async(s,e)=>{if(init!=null&&init.IsFaulted)init=null;await Open(startQuery);};
    }
    static bool Local(Uri u){return u!=null&&u.Scheme=="https"&&u.Host==Host&&u.IsDefaultPort;}
    static Uri Parse(string s){Uri u;return Uri.TryCreate(s,UriKind.Absolute,out u)?u:null;}
    static void OpenExternal(Uri u){if(u!=null&&(u.Scheme=="https"||u.Scheme=="http"))Process.Start(new ProcessStartInfo(u.AbsoluteUri){UseShellExecute=true});}
    internal async Task Open(string query){
        try{
            startQuery=query;Failure=null;retry.Visibility=Visibility.Collapsed;
            state.Text="正在打开本地图集…";
            if(init==null)init=Initialize();
            await init;
            if(disposed)return;
            Core.Navigate(BaseUrl+"index.html"+query);
        }catch(Exception e){
            if(disposed)return;
            Failure=e;retry.Visibility=Visibility.Visible;
            web.Visibility=Visibility.Collapsed;message.Visibility=Visibility.Visible;
            state.Text="完整图集暂时无法打开。\n"+e.GetBaseException().Message;
        }
    }
    async Task Initialize(){
        var content=Task.Run(()=>RuntimeFiles.EnsureContent());
        if(disposed)return;
        CoreWebView2Environment.SetLoaderDllFolderPath(RuntimeFiles.EnsureLoader());
        Directory.CreateDirectory(profile);
        // Verification uses a fresh profile and an unreachable proxy for public hosts.
        var options=verify?new CoreWebView2EnvironmentOptions("--proxy-server=127.0.0.1:9 --proxy-bypass-list=atlas.shanhe.example"):null;
        var env=await CoreWebView2Environment.CreateAsync(null,profile,options);
        if(disposed)return;
        await web.EnsureCoreWebView2Async(env);
        string folder=await content;
        if(disposed)return;
        Core.SetVirtualHostNameToFolderMapping(Host,folder,CoreWebView2HostResourceAccessKind.DenyCors);
        Core.Settings.AreHostObjectsAllowed=false;Core.Settings.IsStatusBarEnabled=false;
        Core.NavigationStarting+=(s,e)=>{
            var u=Parse(e.Uri);
            if(!Local(u)){
                e.Cancel=true;
                if(e.IsUserInitiated)OpenExternal(u);
            }else if(u.AbsolutePath.EndsWith("/")){
                e.Cancel=true;Core.Navigate(u.GetLeftPart(UriPartial.Path)+"index.html"+u.Query+u.Fragment);
            }
        };
        Core.NewWindowRequested+=(s,e)=>{
            e.Handled=true;var u=Parse(e.Uri);
            if(Local(u))Core.Navigate(u.AbsoluteUri);else if(e.IsUserInitiated)OpenExternal(u);
        };
        Core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
        Core.WebResourceRequested+=(s,e)=>{
            var u=Parse(e.Request.Uri);if(u==null)return;
            if(Local(u)&&u.AbsolutePath.EndsWith("/")){
                e.Response=env.CreateWebResourceResponse(null,302,"Found","Location: "+u.GetLeftPart(UriPartial.Path)+"index.html"+u.Query+"\r\nCache-Control: no-store");
            }else if(!Local(u)&&(u.Scheme=="http"||u.Scheme=="https")){
                e.Response=env.CreateWebResourceResponse(null,204,"Offline","");
            }
        };
        if(verify)Core.WebResourceResponseReceived+=(s,e)=>{
            var u=Parse(e.Request.Uri);
            if(Local(u)&&e.Response.StatusCode==200)LocalResponses.Add(u.AbsolutePath);
        };
        Core.NavigationCompleted+=(s,e)=>{
            if(disposed)return;
            if(e.IsSuccess){message.Visibility=Visibility.Collapsed;web.Visibility=Visibility.Visible;}
            else if(e.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled){
                retry.Visibility=Visibility.Visible;Failure=new IOException("页面打开失败 "+e.WebErrorStatus);
                state.Text="页面打开失败　"+e.WebErrorStatus;message.Visibility=Visibility.Visible;web.Visibility=Visibility.Collapsed;
            }
        };
        web.Visibility=Visibility.Visible;message.Visibility=Visibility.Collapsed;
    }
    public void Dispose(){disposed=true;web.Dispose();}
}
}
