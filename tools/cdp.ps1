param(
    [int]$Port = 9333,
    [string]$Expr = '1+1',
    [int]$TimeoutMs = 30000,
    [string]$MatchUrl = '127.0.0.1'
)

$ErrorActionPreference = 'Stop'

function Get-PageTarget([int]$p, [string]$match) {
    $list = Invoke-RestMethod -Uri "http://127.0.0.1:$p/json/list" -TimeoutSec 10
    $pages = $list | Where-Object { $_.type -eq 'page' -and $_.webSocketDebuggerUrl }
    $page = $pages | Where-Object { $_.url -like "*$match*" } | Select-Object -First 1
    if (-not $page) { $page = $pages | Select-Object -First 1 }
    if (-not $page) { throw 'no page target' }
    return $page
}

$target = Get-PageTarget $Port $MatchUrl
$ws = New-Object System.Net.WebSockets.ClientWebSocket
$ct = [System.Threading.CancellationToken]::None
$ws.ConnectAsync([Uri]$target.webSocketDebuggerUrl, $ct).Wait(10000) | Out-Null
if ($ws.State -ne 'Open') { throw "websocket not open: $($ws.State)" }

$script:nextId = 1

function Send-Cdp($obj) {
    $json = $obj | ConvertTo-Json -Depth 8 -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $seg = New-Object System.ArraySegment[byte] -ArgumentList @(,$bytes)
    $ws.SendAsync($seg, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $ct).Wait(10000) | Out-Null
}

function Receive-Cdp([int]$timeoutMs) {
    $buf = New-Object byte[] 262144
    $ms = New-Object System.IO.MemoryStream
    $deadline = (Get-Date).AddMilliseconds($timeoutMs)
    while ((Get-Date) -lt $deadline) {
        $seg = New-Object System.ArraySegment[byte] -ArgumentList @(,$buf)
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
Send-Cdp @{ id = $id; method = 'Runtime.evaluate'; params = @{ expression = $Expr; awaitPromise = $true; returnByValue = $true; allowUnsafeEvalBlockedByCSP = $true } }

$deadline = (Get-Date).AddMilliseconds($TimeoutMs)
$result = $null
while ((Get-Date) -lt $deadline) {
    $msg = Receive-Cdp 3000
    if (-not $msg) { continue }
    if ($msg.id -eq $id) { $result = $msg; break }
}

if (-not $result) { Write-Output 'TIMEOUT'; exit 1 }
if ($result.result.exceptionDetails) {
    Write-Output ('EXCEPTION: ' + ($result.result.exceptionDetails.text) + ' :: ' + ($result.result.exceptionDetails.exception.description))
    exit 1
}
$val = $result.result.result.value
if ($null -eq $val) { $val = $result.result.result.description }
Write-Output $val
try { $ws.CloseAsync([System.Net.WebSockets.WebSocketCloseStatus]::NormalClosure, 'done', $ct).Wait(3000) | Out-Null } catch { }
