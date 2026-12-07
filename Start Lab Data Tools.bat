@echo off
rem ---------------------------------------------------------------------------
rem  Lab Data Tools - offline launcher for Windows.
rem  Double-click this file. It starts a small web server on this computer only
rem  (http://localhost, not reachable from the network), using the PowerShell
rem  that ships with Windows, and opens the site in your default browser.
rem  Keep the black window open while you use the site; close it to stop.
rem  Nothing needs to be installed and no internet connection is used.
rem ---------------------------------------------------------------------------
set "LDT_SELF=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$t = [IO.File]::ReadAllText($env:LDT_SELF); $i = $t.IndexOf('#' + 'POWERSHELL-START'); Invoke-Expression $t.Substring($i)"
if errorlevel 1 pause
exit /b

#POWERSHELL-START
$ErrorActionPreference = 'Stop'
$Host.UI.RawUI.WindowTitle = 'Lab Data Tools (local server)'
$root = [System.IO.Path]::GetFullPath((Split-Path -Parent $env:LDT_SELF)).TrimEnd('\') + '\'

if (-not [System.IO.File]::Exists($root + 'index.html')) {
    Write-Host "index.html was not found next to this script ($root)."
    Write-Host 'Keep this .bat file in the same folder as index.html, css\ and js\.'
    exit 1
}

$types = @{
    '.html' = 'text/html; charset=utf-8';  '.htm'  = 'text/html; charset=utf-8'
    '.js'   = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8';   '.json' = 'application/json; charset=utf-8'
    '.svg'  = 'image/svg+xml';             '.png'  = 'image/png'
    '.jpg'  = 'image/jpeg';                '.ico'  = 'image/x-icon'
    '.woff2'= 'font/woff2';                '.wasm' = 'application/wasm'
    '.md'   = 'text/plain; charset=utf-8'; '.txt'  = 'text/plain; charset=utf-8'
}

# Find a free port on localhost (no administrator rights are needed for localhost).
$listener = $null
foreach ($p in 8642..8671) {
    $l = New-Object System.Net.HttpListener
    $l.Prefixes.Add("http://localhost:$p/")
    try { $l.Start(); $listener = $l; $port = $p; break } catch { $l.Close() }
}
if (-not $listener) {
    Write-Host 'Could not open a local port between 8642 and 8671. Close other copies of this window and try again.'
    exit 1
}

$url = "http://localhost:$port/"
Write-Host ''
Write-Host "  Lab Data Tools is running at $url"
Write-Host ''
Write-Host '  Keep this window open while you use the site.'
Write-Host '  Close this window to stop it.'
Write-Host ''
Start-Process $url

while ($listener.IsListening) {
    try { $ctx = $listener.GetContext() } catch { break }
    $res = $ctx.Response
    try {
        $rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart('/')
        if ($rel -eq '' -or $rel.EndsWith('/')) { $rel = $rel + 'index.html' }
        $path = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($root, $rel.Replace('/', '\')))
        $inside = $path.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)
        if ($inside -and [System.IO.File]::Exists($path)) {
            $ext = [System.IO.Path]::GetExtension($path).ToLowerInvariant()
            $type = $types[$ext]
            if (-not $type) { $type = 'application/octet-stream' }
            $bytes = [System.IO.File]::ReadAllBytes($path)
            $res.StatusCode = 200
            $res.ContentType = $type
        } else {
            $bytes = [System.Text.Encoding]::UTF8.GetBytes('Not found')
            $res.StatusCode = 404
            $res.ContentType = 'text/plain; charset=utf-8'
        }
        $res.Headers['Cache-Control'] = 'no-store'
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
    } catch {
        try { $res.StatusCode = 500 } catch { }
    } finally {
        try { $res.Close() } catch { }
    }
}
