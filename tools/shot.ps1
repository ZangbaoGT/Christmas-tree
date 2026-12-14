param(
    [int]$Port = 9333,
    [string]$Out = 'C:\temp\shot.png',
    [string]$MatchUrl = '127.0.0.1',
    [int]$DelayMs = 0
)

$ErrorActionPreference = 'Stop'

$list = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 10
$pages = $list | Where-Object { $_.type -eq 'page' -and $_.webSocketDebuggerUrl }
$page = $pages | Where-Object { $_.url -like "*$MatchUrl*" } | Select-Object -First 1
if (-not $page) { throw 'no page target' }

$ws = New-Object System.Net.WebSockets.ClientWebSocket
$ct = [System.Threading.CancellationToken]::None
$ws.ConnectAsync([Uri]$page.webSocketDebuggerUrl, $ct).Wait(10000) | Out-Null
if ($ws.State -ne 'Open') { throw "websocket not open" }

$buf = New-Object byte[] 4194304

function Send-Cdp($obj) {
    $json = $obj | ConvertTo-Json -Depth 8 -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $seg = New-Object System.ArraySegment[byte] -ArgumentList @(, $bytes)
    $ws.SendAsync($seg, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $ct).Wait(10000) | Out-Null
}

function Receive-Cdp([int]$timeoutMs) {
    $ms = New-Object System.IO.MemoryStream
    $deadline = (Get-Date).AddMilliseconds($timeoutMs)
    while ((Get-Date) -lt $deadline) {
        $seg = New-Object System.ArraySegment[byte] -ArgumentList @(, $buf)
        $task = $ws.ReceiveAsync($seg, $ct)
        $remain = [int](($deadline - (Get-Date)).TotalMilliseconds)
        if ($remain -le 0) { break }
        if (-not $task.Wait($remain)) { break }
        $res = $task.Result
        $ms.Write($buf, 0, $res.Count)
        if ($res.EndOfMessage) { break }
    }
    if ($ms.Length -eq 0) { return $null }
    return [System.Text.Encoding]::UTF8.GetString($ms.ToArray()) | ConvertFrom-Json
}

if ($DelayMs -gt 0) { Start-Sleep -Milliseconds $DelayMs }

Send-Cdp @{ id = 1; method = 'Page.captureScreenshot'; params = @{ format = 'png'; fromSurface = $true; captureBeyondViewport = $false } }

$deadline = (Get-Date).AddMilliseconds(60000)
$data = $null
while ((Get-Date) -lt $deadline) {
    $msg = Receive-Cdp 5000
    if (-not $msg) { continue }
    if ($msg.id -eq 1) { $data = $msg.result.data; break }
}
if (-not $data) { throw 'no screenshot data' }

$bytes = [Convert]::FromBase64String($data)
[System.IO.File]::WriteAllBytes($Out, $bytes)
Write-Output ("saved {0} bytes -> {1}" -f $bytes.Length, $Out)
try { $ws.CloseAsync([System.Net.WebSockets.WebSocketCloseStatus]::NormalClosure, 'done', $ct).Wait(3000) | Out-Null } catch { }
