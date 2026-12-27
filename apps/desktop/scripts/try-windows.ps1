# Starts the built app over another window with scripted lines (demo.jsonl), points at a line and clicks a
# word, and saves a picture of each step beside this script. Then looks a word up with the keyboard. Fails if the
# app ends, takes the keyboard on a click, or doesn't take it and give it back for the lookup.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Native -Name User -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
[DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr window, int index);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
'@
[void][Native.User]::SetProcessDPIAware()
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
Write-Host "Screen: $screen"

function Save-Picture($name) {
  $picture = New-Object System.Drawing.Bitmap $screen.Width, $screen.Height
  $graphics = [System.Drawing.Graphics]::FromImage($picture)
  $graphics.CopyFromScreen($screen.Location, [System.Drawing.Point]::Empty, $screen.Size)
  $picture.Save("$PSScriptRoot\$name.png")
}
function Move-Mouse($x, $y) { [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point $x, $y }

# Presses these keys together (virtual key codes).
function Send-Keys([byte[]]$keys) {
  foreach ($key in $keys) { [Native.User]::keybd_event($key, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30 }
  [array]::Reverse($keys)
  foreach ($key in $keys) { [Native.User]::keybd_event($key, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30 }
  Start-Sleep -Milliseconds 700
}

$notepad = Start-Process notepad -PassThru -WindowStyle Maximized
Start-Sleep 3
$env:GLOSSA_DEMO = "$PSScriptRoot\demo.jsonl"
$app = Start-Process "$PSScriptRoot\..\src-tauri\target\release\glossa-desktop.exe" -PassThru -RedirectStandardError "$PSScriptRoot\app.log"
$before = [Native.User]::GetForegroundWindow()
$middle = [int]($screen.Width / 2)
# The line's place: above the room left for the taskbar or a player's controls, and above its translation.
$line = $screen.Height - [Math]::Max(48, [int]($screen.Height * 0.08)) - 50

for ($i = 1; $i -le 8; $i++) { Start-Sleep 1; Save-Picture "1-start-$i" }
Move-Mouse $middle $line
for ($i = 1; $i -le 6; $i++) { Start-Sleep 1; Save-Picture "2-hover-$i" }
[Native.User]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [Native.User]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
Start-Sleep 2; Save-Picture '3-click'
$after = [Native.User]::GetForegroundWindow()
Move-Mouse 5 5
Start-Sleep 6; Save-Picture '4-left'

$overlay = [Native.User]::FindWindow([NullString]::Value, 'Glossa')
$shortcut = 0x5B, 0x12, 0x45 # Windows + Alt + E
$steps = [ordered]@{}
Send-Keys $shortcut; Save-Picture '5-key-word'; $steps['the shortcut'] = [Native.User]::GetForegroundWindow() -eq $overlay
Send-Keys 0x27; Send-Keys 0x0D; Start-Sleep 1; Save-Picture '6-key-card'; $steps['Right and Enter'] = [Native.User]::GetForegroundWindow() -eq $overlay
# The page has to get these two for the keyboard to go back.
Send-Keys 0x1B; $steps['Esc in the card'] = [Native.User]::GetForegroundWindow() -eq $overlay
Send-Keys 0x1B; $steps['Esc on the word'] = [Native.User]::GetForegroundWindow() -eq $before
Send-Keys $shortcut; $steps['the shortcut again'] = [Native.User]::GetForegroundWindow() -eq $overlay
Send-Keys $shortcut; $steps['the shortcut to stop'] = [Native.User]::GetForegroundWindow() -eq $before
Save-Picture '7-key-done'
# The history's own window opens with the keyboard, and the lookup's end doesn't take it away again.
Send-Keys $shortcut; Send-Keys 0x48; Start-Sleep 4
$history = [Native.User]::FindWindow([NullString]::Value, 'Glossa history')
$steps['H for the history'] = $history -ne [IntPtr]::Zero -and [Native.User]::GetForegroundWindow() -eq $history
Send-Keys 0x45; Send-Keys 0x26; Send-Keys 0x0D; Start-Sleep 1; Save-Picture '8-history'
Send-Keys 0x1B; $steps['a word in the history'] = [Native.User]::GetForegroundWindow() -eq $history
$steps.GetEnumerator() | ForEach-Object { Write-Host "Keyboard after $($_.Key): $(if ($_.Value) { 'as expected' } else { 'WRONG' })" }
Write-Host ('Overlay {0}, extended style 0x{1:X}' -f $overlay, [Native.User]::GetWindowLong($overlay, -20))
Get-Content "$PSScriptRoot\app.log" -ErrorAction SilentlyContinue
if ($overlay -eq [IntPtr]::Zero) { throw 'There is no overlay window.' }
if ($app.HasExited) { throw "The app ended with code $($app.ExitCode)." }
Stop-Process $app.Id, $notepad.Id
if ($before -ne $after) { throw "Clicking a word took the keyboard from the window below ($before, now $after)." }
if ($steps.Values -contains $false) { throw 'The keyboard was not where it should be during the lookup.' }
