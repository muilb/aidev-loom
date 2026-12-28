$ErrorActionPreference = 'Continue'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System; using System.Text; using System.Collections.Generic; using System.Drawing; using System.Runtime.InteropServices; using System.Threading;
public static class Cap {
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("gdi32.dll")] static extern bool StretchBlt(IntPtr d,int x,int y,int w,int h,IntPtr s,int sx,int sy,int sw,int sh,int rop);
  [DllImport("gdi32.dll")] static extern int SetStretchBltMode(IntPtr d,int m);
  static volatile bool stop; static StringBuilder log; static Thread th;
  static readonly DateTime E = new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc);
  public static void Start(){ SetProcessDPIAware(); stop=false; log=new StringBuilder(); th=new Thread(Loop); th.Start(); }
  public static string Stop(){ stop=true; th.Join(); return log.ToString(); }
  static void Loop(){
    int W=GetSystemMetrics(0),H=GetSystemMetrics(1); const int w=32,h=18;
    using(var bmp=new Bitmap(w,h)) using(var g=Graphics.FromImage(bmp)){
      IntPtr s=GetDC(IntPtr.Zero); string last=null; int n=0; log.AppendLine("man "+W+"x"+H);
      while(!stop){
        IntPtr d=g.GetHdc(); SetStretchBltMode(d,3); StretchBlt(d,0,0,w,h,s,0,0,W,H,0x00CC0020); g.ReleaseHdc(d); n++;
        int G=0,Wh=0,B=0,O=0;
        for(int y=1;y<h-1;y++)for(int x=0;x<w;x++){ var c=bmp.GetPixel(x,y);
          if(c.G>120&&c.R<60&&c.B<60)G++; else if(c.R>240&&c.G>240&&c.B>240)Wh++; else if(c.B>150&&c.R<40&&c.G<40)B++; else O++; }
        string k="app="+G+" trang="+Wh+" nen="+B+" khac="+O;
        if(k!=last){ log.AppendLine(((long)(DateTime.UtcNow-E).TotalMilliseconds)+" "+k); last=k; }
        Thread.Sleep(2);
      }
      log.AppendLine("so lan chup "+n);
    }
  }
}
"@
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$env:PROBE_OUT = Join-Path $env:TEMP 'probe.jsonl'
pnpm --filter '@aidev/desktop' exec electron --version | Out-Null
$exe = (node -p "require('electron')")
"electron: $exe"
$res = $env:PROBE_RES -split 'x'
try { Set-DisplayResolution -Width $res[0] -Height $res[1] -Force } catch { "khong doi duoc do phan giai: $_" }
Start-Sleep 3
foreach ($sf in ($env:PROBE_SF -split ',')) {
  foreach ($v in ($env:PROBE_VARIANTS -split ',')) {
    $env:PROBE_VARIANT = $v
    [Cap]::Start()
    "=== $($env:PROBE_RES) sf=$sf $v"
    & $exe (Join-Path $here 'probe.cjs') "--force-device-scale-factor=$sf" 2>$null | Out-String -Width 4000
    $log = [Cap]::Stop()
    if ($env:PROBE_FRAMES -eq '1') { ($log -split "`r?`n" | Select-Object -First 40) -join "`n" }
    Start-Sleep -Milliseconds 700
  }
}
