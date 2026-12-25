<#
.SYNOPSIS
    Start the prod server at Windows startup, before anyone signs in.

.DESCRIPTION
    Registers a Task Scheduler task that runs `./start.sh prod` when Windows
    boots - after a Windows Update restart, a power cut, any reboot - whether
    or not a user signs in afterwards.

    The task runs as your own Windows account with its password stored by
    Task Scheduler. That is not optional: bank passwords live in Windows
    Credential Manager and the database in your user profile, and Windows
    only opens Credential Manager to a sign-in that presented the password.
    A task set to "do not store password", or a service running as
    LocalSystem, starts a server that cannot read a single credential.

    The task's command line is self-contained (Git Bash -> start.sh), so it
    depends on nothing in the checkout except start.sh itself. Output goes to
    ~/.finance-analysis/logs/prod-server.log; the previous run's log is kept
    beside it as prod-server.log.1.

.PARAMETER Action
    install   - register (or replace) the task. Needs an elevated shell and
                asks for your Windows password.
    uninstall - stop and remove the task. Needs an elevated shell.
    status    - show the task, the server and what would keep it from working
                unattended. The default.
    show      - print the command the task runs, without registering anything.

.PARAMETER RepoRoot
    The checkout to serve. Defaults to the checkout this script is in.

.PARAMETER Port
    The port to serve on (default 8080).

.PARAMETER User
    The account to run as (default: the current user). Must be the account
    that owns the app's data and saved bank passwords.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .claude\scripts\windows_autostart.ps1 install
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet('install', 'uninstall', 'status', 'show')]
    [string]$Action = 'status',
    [string]$RepoRoot,
    [int]$Port = 8080,
    [string]$User = "$env:USERDOMAIN\$env:USERNAME",
    [string]$TaskName = 'FinanceAnalysisProd',
    [int]$TailscaleWaitSeconds = 180
)

$ErrorActionPreference = 'Stop'

$TaskPriority = 4

# Resolved here, not as the parameter's default: Windows PowerShell 5.1 leaves
# $PSScriptRoot empty while it binds the parameters of a script run with -File.
if (-not $RepoRoot) { $RepoRoot = Join-Path $PSScriptRoot '..\..' }
$RepoRoot = (Resolve-Path $RepoRoot).Path

$LogDirPosix = '~/.finance-analysis/logs'
$LogFileWindows = Join-Path $env:USERPROFILE '.finance-analysis\logs\prod-server.log'

function ConvertTo-PosixPath {
    param([string]$Path)
    $full = [System.IO.Path]::GetFullPath($Path).TrimEnd('\')
    if ($full -notmatch '^([A-Za-z]):\\(.*)$') {
        throw "Not a drive path: $full"
    }
    '/' + $Matches[1].ToLower() + '/' + ($Matches[2] -replace '\\', '/')
}

function Find-GitBash {
    $roots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, (Join-Path $env:LOCALAPPDATA 'Programs'))
    foreach ($root in $roots) {
        if (-not $root) { continue }
        $candidate = Join-Path $root 'Git\bin\bash.exe'
        if (Test-Path $candidate) { return $candidate }
    }
    # `bash` on PATH is usually WSL's (C:\Windows\System32\bash.exe), which
    # cannot run the Windows venv, so it is never used.
    throw 'Git Bash not found. Install Git for Windows (https://git-scm.com/download/win).'
}

function Get-BashArguments {
    $repo = ConvertTo-PosixPath $RepoRoot
    if ($repo -match "['""]") { throw "The checkout path may not contain quotes: $repo" }
    $log = "$LogDirPosix/prod-server.log"
    $script = @(
        "cd '$repo' || exit 1",
        "mkdir -p $LogDirPosix",
        "[ -f $log ] && mv -f $log $log.1",
        "export BACKEND_PORT=$Port PROD_TAILSCALE_WAIT_SECONDS=$TailscaleWaitSeconds",
        "exec ./start.sh prod >> $log 2>&1"
    ) -join '; '
    "-lc ""$script"""
}

function Test-Elevated {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    ([Security.Principal.WindowsPrincipal]$identity).IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Assert-Elevated {
    if (Test-Elevated) { return }
    Write-Host 'This needs an elevated shell: a task that runs at startup can only be' -ForegroundColor Red
    Write-Host 'registered by an administrator. Right-click PowerShell -> Run as administrator,' -ForegroundColor Red
    Write-Host 'then run the same command again.' -ForegroundColor Red
    exit 1
}

function Get-PortOwner {
    $listener = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($listener) { $listener.OwningProcess }
}

function Test-Health {
    try {
        $response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/health" -UseBasicParsing -TimeoutSec 5
        $response.StatusCode -eq 200
    } catch {
        $false
    }
}

# What stops a correctly registered task from being of any use with nobody
# signed in. Reported, never changed: both are machine-wide settings.
function Get-UnattendedBlockers {
    $blockers = @()
    $tailscale = Get-Command tailscale -ErrorAction SilentlyContinue
    if ($tailscale) {
        try {
            $prefs = & $tailscale.Source debug prefs | ConvertFrom-Json
            if (-not $prefs.ForceDaemon) {
                $blockers += @(
                    'Tailscale only connects after you sign in to Windows, so the tailnet URL',
                    '  (the phone) stays dead until then. Turn on unattended mode:',
                    '      tailscale set --unattended'
                ) -join "`n"
            }
        } catch {
            $blockers += 'Could not read Tailscale preferences (tailscale debug prefs).'
        }
    }
    $sleep = powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE |
        Select-String 'Current AC Power Setting Index: (0x[0-9a-fA-F]+)'
    if ($sleep) {
        $seconds = [Convert]::ToInt32($sleep.Matches[0].Groups[1].Value, 16)
        if ($seconds -gt 0) {
            $minutes = [int]($seconds / 60)
            $blockers += @(
                "On AC power this PC goes to sleep after $minutes idle minutes, and a sleeping",
                '  PC serves nothing. To keep it awake while plugged in:',
                '      powercfg /change standby-timeout-ac 0'
            ) -join "`n"
        }
    }
    $blockers
}

function Show-Blockers {
    $blockers = @(Get-UnattendedBlockers)
    if ($blockers.Count -eq 0) { return }
    Write-Host ''
    Write-Host 'Still in the way of running unattended:' -ForegroundColor Yellow
    foreach ($blocker in $blockers) { Write-Host "- $blocker" -ForegroundColor Yellow }
}

function Invoke-Install {
    Assert-Elevated
    if (-not (Test-Path (Join-Path $RepoRoot 'start.sh'))) {
        throw "No start.sh in $RepoRoot - pass -RepoRoot <checkout>."
    }
    $bash = Find-GitBash
    Write-Host "Task      : $TaskName"
    Write-Host "Runs as   : $User"
    Write-Host "Checkout  : $RepoRoot"
    Write-Host "Port      : $Port"
    Write-Host ''
    Write-Host 'Enter the Windows password of that account (for a Microsoft account, the'
    Write-Host 'account password - not the PIN). Task Scheduler stores it; this script does not.'
    $credential = Get-Credential -UserName $User -Message "Windows password for $User"
    if (-not $credential) { throw 'No password given - nothing was registered.' }

    $action = New-ScheduledTaskAction -Execute $bash -Argument (Get-BashArguments) -WorkingDirectory $RepoRoot
    $trigger = New-ScheduledTaskTrigger -AtStartup
    # Task Scheduler's default priority (7) is below normal for CPU, disk and
    # memory alike: on a PC short of RAM the server is paged out and stops answering.
    $settings = New-ScheduledTaskSettingsSet -Priority $TaskPriority `
        -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
        -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
        -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 2)
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
        -User $credential.UserName -Password $credential.GetNetworkCredential().Password `
        -RunLevel Limited -Force `
        -Description 'Finance Analysis prod server (./start.sh prod), started at boot. Managed by .claude/scripts/windows_autostart.ps1.' |
        Out-Null

    Write-Host ''
    Write-Host "Registered. '$TaskName' starts the server at every boot." -ForegroundColor Green
    $owner = Get-PortOwner
    if ($owner) {
        Write-Host ''
        Write-Host "Port $Port is in use right now (pid $owner) - most likely the server you started"
        Write-Host 'by hand. Stop that one (Ctrl+C in its terminal) before trying the task:'
    } else {
        Write-Host ''
        Write-Host 'Try it now, without rebooting:'
    }
    Write-Host "    Start-ScheduledTask -TaskName $TaskName"
    Write-Host "    powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" status"
    Show-Blockers
}

function Invoke-Uninstall {
    Assert-Elevated
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $task) {
        Write-Host "No task named '$TaskName' - nothing to remove."
        return
    }
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Removed '$TaskName'. The server it was running has been stopped."
}

function Invoke-Status {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $task) {
        Write-Host "Task      : not registered (run this script with 'install' from an elevated shell)"
    } else {
        $info = $task | Get-ScheduledTaskInfo
        Write-Host "Task      : $TaskName - $($task.State)"
        Write-Host "Runs as   : $($task.Principal.UserId) (logon type $($task.Principal.LogonType))"
        Write-Host "Last run  : $($info.LastRunTime) (result 0x$('{0:X}' -f $info.LastTaskResult))"
        if ($task.Principal.LogonType -ne 'Password') {
            Write-Host '            The password is not stored, so this task cannot read the saved bank' -ForegroundColor Yellow
            Write-Host "            passwords. Run 'install' again." -ForegroundColor Yellow
        }
        if ($task.Settings.Priority -gt $TaskPriority) {
            Write-Host "            Runs at low priority ($($task.Settings.Priority)), so a busy PC can stall it." -ForegroundColor Yellow
            Write-Host "            Run 'install' again." -ForegroundColor Yellow
        }
    }
    $owner = Get-PortOwner
    if ($owner) {
        $health = if (Test-Health) { 'answering /health' } else { 'NOT answering /health' }
        Write-Host "Server    : listening on 127.0.0.1:$Port (pid $owner), $health"
    } else {
        Write-Host "Server    : nothing is listening on port $Port"
    }
    if (Test-Path $LogFileWindows) {
        Write-Host "Log       : $LogFileWindows"
        Write-Host '--- last lines ---'
        Get-Content $LogFileWindows -Tail 12
    } else {
        Write-Host "Log       : none yet ($LogFileWindows)"
    }
    Show-Blockers
}

switch ($Action) {
    'install' { Invoke-Install }
    'uninstall' { Invoke-Uninstall }
    'status' { Invoke-Status }
    'show' { Write-Host "`"$(Find-GitBash)`" $(Get-BashArguments)" }
}
