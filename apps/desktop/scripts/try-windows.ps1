# Starts the built app over another window with scripted lines (demo.jsonl), points at a line and clicks a
# word, and saves a picture of each step beside this script. Fails if the app ends or takes the keyboard.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Native -Name User -MemberDefinition @'
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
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
Write-Host ('Overlay {0}, extended style 0x{1:X}' -f $overlay, [Native.User]::GetWindowLong($overlay, -20))
Get-Content "$PSScriptRoot\app.log" -ErrorAction SilentlyContinue
if ($overlay -eq [IntPtr]::Zero) { throw 'There is no overlay window.' }
if ($app.HasExited) { throw "The app ended with code $($app.ExitCode)." }
Stop-Process $app.Id, $notepad.Id
if ($before -ne $after) { throw "Clicking a word took the keyboard from the window below ($before, now $after)." }
