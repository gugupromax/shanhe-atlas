using System;
using System.IO;
using System.Collections.Generic;
using System.IO.Compression;
using System.Reflection;

namespace Shanhe {
internal static class RuntimeFiles {
    static readonly Assembly App=typeof(RuntimeFiles).Assembly;
    static string home;
    internal static string Home {
        get {
            if(home==null){
                var portable=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"图集缓存");
                try{Directory.CreateDirectory(portable);home=portable;}
                catch(UnauthorizedAccessException){home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"ShanheAtlas");}
            }
            return home;
        }
    }
    static string contentId;
    internal static string ContentId {
        get {
            if(contentId==null)using(var reader=new StreamReader(App.GetManifestResourceStream("site.id")))contentId=reader.ReadToEnd().Trim();
            return contentId;
        }
    }
    internal static void InstallResolver(){
        AppDomain.CurrentDomain.AssemblyResolve+=(sender,eventArgs)=>{
            var name=new AssemblyName(eventArgs.Name).Name;
            if(name!="Microsoft.Web.WebView2.Wpf" && name!="Microsoft.Web.WebView2.Core")return null;
            using(var stream=App.GetManifestResourceStream(name+".dll"))
            using(var copy=new MemoryStream()){stream.CopyTo(copy);return Assembly.Load(copy.ToArray());}
        };
    }
    internal static string EnsureContent(){
        string cache=Path.Combine(Home,"Contents"),dest=Path.Combine(cache,ContentId);
        if(Ready(dest))return dest;
        Directory.CreateDirectory(cache);
        string temp=Path.Combine(cache,"stage-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(temp);
        try{
            using(var input=App.GetManifestResourceStream("site.zip"))
            using(var zip=new ZipArchive(input,ZipArchiveMode.Read)){
                var directories=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach(var entry in zip.Entries){
                    string path=Path.GetFullPath(Path.Combine(temp,entry.FullName));
                    if(!path.StartsWith(temp+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("图包路径错误。");
                    var parent=Path.GetDirectoryName(path);
                    if(directories.Add(parent))Directory.CreateDirectory(parent);
                    using(var src=entry.Open())using(var output=File.Create(path))src.CopyTo(output);
                }
            }
            File.WriteAllText(Path.Combine(temp,".complete"),ContentId);
            try{Directory.Move(temp,dest);}catch(IOException){if(!Ready(dest))throw;}
            return dest;
        }finally{if(Directory.Exists(temp))Directory.Delete(temp,true);}
    }
    static bool Ready(string folder){return File.Exists(Path.Combine(folder,".complete"))&&File.Exists(Path.Combine(folder,"index.html"));}
    internal static string EnsureLoader(){
        string folder=Path.Combine(Home,"Runtime","1.0.2903.40-x64"),path=Path.Combine(folder,"WebView2Loader.dll");
        Directory.CreateDirectory(folder);
        if(!File.Exists(path)){
            string temp=path+"."+Guid.NewGuid().ToString("N");
            try{
                using(var source=App.GetManifestResourceStream("WebView2Loader.dll"))
                using(var file=File.Create(temp))source.CopyTo(file);
                try{File.Move(temp,path);}catch(IOException){if(!File.Exists(path))throw;}
            }finally{if(File.Exists(temp))File.Delete(temp);}
        }
        return folder;
    }
}
}
