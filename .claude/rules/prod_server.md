---
paths:
  - "start.sh"
  - ".claude/scripts/prod_server.py"
  - ".claude/scripts/serve_app.py"
  - ".claude/scripts/windows_autostart.ps1"
---
# The prod server: terminal or boot task

`./start.sh prod` (→ `.claude/scripts/prod_server.py`) is the user's everyday copy of
the app: it serves the main checkout on :8080, shares it on the tailnet and auto-pulls
`main`. What it does is in `docs/development-setup.md` → "Prod: phone access and
auto-update". This file is about **how it is running on the machine you are on**, which
decides how you start, stop, restart and read it.

## Check the mode first

A machine runs prod in one of two modes. The boot task is an optional, per-machine
setup, so look before you act:

```powershell
powershell -ExecutionPolicy Bypass -File .claude\scripts\windows_autostart.ps1 status
```

`Task : not registered` means **terminal mode**; a registered `FinanceAnalysisProd`
means **task mode**. `status` needs no elevation. macOS and Linux are always terminal
mode.

| | Terminal mode | Task mode |
|---|---|---|
| Started by | the user, typing `./start.sh prod` in Git Bash | Task Scheduler at every boot, with nobody signed in |
| Where it runs | the user's desktop session | Windows session 0: no window, no terminal |
| Output | that terminal (`read_terminal`) | `%USERPROFILE%\.finance-analysis\logs\prod-server.log`; the previous run is `prod-server.log.1` |
| Stop / start | Ctrl+C / run it again | `Stop-ScheduledTask FinanceAnalysisProd` / `Start-ScheduledTask FinanceAnalysisProd` |
| After a reboot or sign-out | down until the user starts it | comes back by itself |

Follow the row of the mode you found. In task mode the task owns port 8080, so restart
through the task; a second `./start.sh prod` dies on the port.

## Task mode: what the machine will not tell you

- **Registering needs the user.** `install` and `uninstall` need an elevated shell,
  and `install` prompts for the Windows password. Hand the user the command for a
  *Run as administrator* PowerShell and read the outcome back with `status`.
  `Start-ScheduledTask` works from the user's ordinary shell; stopping from one is
  untested, so use the elevated shell if `Stop-ScheduledTask` is refused.
- **Why the password is stored.** The task signs in as the user in the background.
  Credential Manager (the keyring: bank passwords, the Fernet key) opens only to a
  sign-in that presented the password, so the task's logon type must be `Password`.
  `status` flags any other logon type.
- **`Register-ScheduledTask : The user name or password is incorrect` (0x8007052e).**
  The PIN was typed, or the PC's saved copy of the Microsoft account password is
  stale: with "only allow Windows Hello sign-in for Microsoft accounts on this device"
  on, Windows never refreshes it. The cure is the user's to perform: turn that setting
  off (Settings → Accounts → Sign-in options), sign in once at the lock screen with
  the account password while online, then run `install` again.
  `Get-LocalUser <name> | Select PasswordLastSet` shows how old the saved copy is.
- **A changed Windows password stops the task starting** until `install` is run again.
- **Unattended needs two machine settings**, which `status` reports and never changes:
  Tailscale's unattended mode (`tailscale set --unattended`; without it the tailnet URL
  is dead until someone signs in) and no idle sleep on AC power
  (`powercfg /change standby-timeout-ac 0`).
- **Priority.** `install` registers the task at priority 4 (normal). Task Scheduler's
  default, 7, is below normal for CPU, disk and memory: on an 8 GB laptop the server
  and its build were paged out almost entirely, `/health` timed out and a one-minute
  build ran for over an hour. `status` flags a task registered before this; running
  `install` again fixes it.
- **Find its processes by port.** Session-0 processes hide their command line from a
  non-elevated shell, so `Get-CimInstance Win32_Process` filtered on `prod_server`
  returns nothing. `Get-NetTCPConnection -State Listen -LocalPort 8080` gives the pid.

## Both modes

Auto-pull stands down while the main checkout has uncommitted changes or has diverged
from its upstream; the server then stays on the old commit and says so once
(`Auto-pull skipped: ...`). Work in a worktree, and when prod is behind, read that line
in the output of the mode you found.

The supervisor repairs two things by itself. `tailscale serve` ends whenever the
Tailscale service restarts (its own update, for one), so the share is started again,
at most once a minute. And `npm ci` runs before a build whenever
`frontend/node_modules/.prod-lock-hash` does not match `package-lock.json` (the app's
own version aside): an install cut short, or a lockfile pulled while prod was down,
used to fail the first build and end the process.

A build step that hangs is ended, with everything it started, after 15 minutes
(`STEP_TIMEOUT_SECONDS`), and that commit is tried again 10 minutes later. The server
and the share are looked after during a build too (`keep_serving`). Every wait in the
supervisor's loop needs a limit: a build that stalled on 2026-12-25 stopped updates *and*
health restarts until someone noticed.
