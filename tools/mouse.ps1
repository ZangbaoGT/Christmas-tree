param(
    [int]$Port = 9333,
    [int]$X = 700,
    [int]$Y = 600,
    [switch]$Click,
    [int]$WaitMs = 400
)

$ErrorActionPreference = 'Stop'

$list = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 10
$pages = $list | Where-Object { $_.type -eq 'page' -and $_.webSocketDebuggerUrl }
$page = $pages | Where-Object { $_.url -like '*127.0.0.1*' } | Select-Object -First 1
if (-not $page) { throw 'no page target' }

$ws = New-Object System.Net.WebSockets.ClientWebSocket
$ct = [System.Threading.CancellationToken]::None
$ws.ConnectAsync([Uri]$page.webSocketDebuggerUrl, $ct).Wait(10000) | Out-Null
if ($ws.State -ne 'Open') { throw 'websocket not open' }

$buf = New-Object byte[] 1048576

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

$id = 1
Send-Cdp @{ id = $id; method = 'Input.dispatchMouseEvent'; params = @{ type = 'mouseMoved'; x = $X; y = $Y; button = 'none'; buttons = 0 } }
Start-Sleep -Milliseconds $WaitMs

if ($Click) {
    $id++
    Send-Cdp @{ id = $id; method = 'Input.dispatchMouseEvent'; params = @{ type = 'mousePressed'; x = $X; y = $Y; button = 'left'; buttons = 1; clickCount = 1 } }
    Start-Sleep -Milliseconds 60
    $id++
    Send-Cdp @{ id = $id; method = 'Input.dispatchMouseEvent'; params = @{ type = 'mouseReleased'; x = $X; y = $Y; button = 'left'; buttons = 0; clickCount = 1 } }
    Start-Sleep -Milliseconds $WaitMs
}

# 收集刚才的响应，确认没有错误
$deadline = (Get-Date).AddMilliseconds(2500)
$err = $null
while ((Get-Date) -lt $deadline) {
    $msg = Receive-Cdp 800
    if (-not $msg) { continue }
    if ($msg.error) { $err = $msg.error.message }
}
if ($err) { Write-Output "CDP error: $err" } else { Write-Output "ok x=$X y=$Y click=$($Click.IsPresent)" }
try { $ws.CloseAsync([System.Net.WebSockets.WebSocketCloseStatus]::NormalClosure, 'done', $ct).Wait(2000) | Out-Null } catch { }
