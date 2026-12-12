param(
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '..\.runtime\desktop-release')
)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$output=[IO.Path]::GetFullPath($OutputDirectory)
$stage=Join-Path $root '.runtime\desktop-build'
& node (Join-Path $root 'scripts\verify_period_admin.cjs')
if($LASTEXITCODE -ne 0){throw '历代县治数据校验失败，请先按项目 README 准备完整数据包'}
New-Item -ItemType Directory -Force -Path $stage,$output | Out-Null
$sdk=Join-Path $stage 'webview2-1.0.2903.40'
$zip=Join-Path $sdk 'sdk.zip'
if(!(Test-Path -LiteralPath $zip)){
    New-Item -ItemType Directory -Force -Path $sdk | Out-Null
    Invoke-WebRequest -Uri 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.2903.40/microsoft.web.webview2.1.0.2903.40.nupkg' -OutFile $zip
}
if((Get-FileHash -LiteralPath $zip).Hash -ne 'EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74'){throw 'WebView2 SDK 校验失败'}
Expand-Archive -LiteralPath $zip -DestinationPath $sdk -Force
$site=Join-Path $stage 'site.zip'
& python (Join-Path $PSScriptRoot 'prepare_site.py') $site
if($LASTEXITCODE -ne 0){throw '完整图集构建失败'}
$framework=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$refs=@('PresentationCore','PresentationFramework','WindowsBase') | ForEach-Object { '/reference:'+(Join-Path "$framework\WPF" "$_.dll") }
$sources=@('Viewer.cs','RuntimeFiles.cs','WebAtlas.cs') | ForEach-Object { Join-Path $PSScriptRoot $_ }
$webRefs=@('Core','Wpf') | ForEach-Object { '/reference:'+(Join-Path $sdk "lib\net462\Microsoft.Web.WebView2.$_.dll") }
$resources=@("/resource:$site,site.zip","/resource:$stage\site.id,site.id","/resource:$stage\site.xml,site.xml","/resource:$sdk\runtimes\win-x64\native\WebView2Loader.dll,WebView2Loader.dll","/resource:$sdk\LICENSE.txt,WebView2.LICENSE.txt","/resource:$sdk\NOTICE.txt,WebView2.NOTICE.txt")
$resources+=@('Core','Wpf') | ForEach-Object { "/resource:$sdk\lib\net462\Microsoft.Web.WebView2.$_.dll,Microsoft.Web.WebView2.$_.dll" }
$exe=Join-Path $stage '山河图集.exe'
& "$framework\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$exe" "/win32manifest:$PSScriptRoot\viewer.manifest" /reference:System.Xml.Linq.dll /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll /reference:System.Xaml.dll @refs @webRefs @resources @sources
if($LASTEXITCODE -ne 0){throw '桌面程序编译失败'}
Copy-Item -LiteralPath $exe -Destination (Join-Path $output '山河图集.exe') -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'README.md') -Destination (Join-Path $output '使用说明.md') -Force
Copy-Item -LiteralPath "$sdk\LICENSE.txt" -Destination (Join-Path $output 'WebView2-LICENSE.txt') -Force
Copy-Item -LiteralPath "$sdk\NOTICE.txt" -Destination (Join-Path $output 'WebView2-NOTICE.txt') -Force
Get-Item (Join-Path $output '山河图集.exe') | Select-Object FullName,Length
