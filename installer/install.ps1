# ============================================================================
#  Infinite Matrix - установщик готового проекта
#  Запускать через "Установить Infinite Matrix.vbs" (двойной клик)
#  Или:  powershell -ExecutionPolicy Bypass -File install.ps1
#
#  Параметры:
#    -Path  "D:\Учёба"          куда положить проект (по умолчанию Downloads\Введение в ИТ)
#    -Engine "C:\...\UnrealEditor.exe"   если движок не нашёлся сам
#    -NoLaunch                  скачать, но не запускать редактор
# ============================================================================
[CmdletBinding()]
param(
    [string]$Path,
    [string]$Engine,
    [string]$RepoZip = "https://codeload.github.com/workmail23561-spec/new/zip/refs/heads/arena/e6a105ff-new",
    [switch]$NoLaunch
)

$ErrorActionPreference = 'Stop'
try { $Host.UI.RawUI.WindowTitle = "Infinite Matrix - установка" } catch {}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Say($text, $color = 'Gray') { Write-Host $text -ForegroundColor $color }

Say ""
Say "==============================================================" 'Cyan'
Say "  Infinite Matrix - установка готового проекта" 'Cyan'
Say "==============================================================" 'Cyan'
Say ""

# ---------------------------------------------------------------- 1. папка
if ([string]::IsNullOrWhiteSpace($Path)) {
    $def = Join-Path $env:USERPROFILE "Downloads\Введение в ИТ"
    Say "Куда положить проект? (Enter = по умолчанию)" 'White'
    Say "  $def" 'DarkGray'
    $answer = Read-Host "Путь"
    if ([string]::IsNullOrWhiteSpace($answer)) { $Path = $def } else { $Path = $answer }
}
$Path = $Path.Trim('"')
$dest = Join-Path $Path "InfiniteMatrixStarterProject"
Say "Папка проекта: $dest" 'White'
Say ""

# ---------------------------------------------------------------- 2. движок
if ([string]::IsNullOrWhiteSpace($Engine)) {
    Say "Ищу Unreal Engine..." 'Gray'
    $roots = @("C:\Program Files\Epic Games", "C:\Epic Games", "D:\Epic Games",
               "D:\Program Files\Epic Games", "E:\Epic Games", "E:\Program Files\Epic Games")
    $found = @()
    foreach ($r in $roots) {
        if (Test-Path $r) {
            $found += Get-ChildItem $r -Directory -Filter "UE_*" -ErrorAction SilentlyContinue
        }
    }
    $found = $found | Sort-Object Name -Descending
    if ($found.Count -gt 0) {
        foreach ($v in $found) {
            $candidates = @(
                (Join-Path $v.FullName "Engine\Binaries\Win64\UnrealEditor.exe"),   # UE5
                (Join-Path $v.FullName "Engine\Binaries\Win64\UE4Editor.exe")       # UE4
            )
            $hit = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
            if ($hit) { $Engine = $hit; break }
        }
    }
}

if (-not [string]::IsNullOrWhiteSpace($Engine)) {
    if (Test-Path $Engine) { Say ("Движок: " + $Engine) 'Green' }
    else { Say ("Указан неверный путь к движку: " + $Engine) 'Yellow'; $Engine = $null }
} else {
    Say "Unreal Engine не найден в стандартных папках." 'Yellow'
    Say "Проект всё равно скачается - потом открой его двойным кликом по InfiniteMatrix.uproject." 'Yellow'
}
Say ""

# ---------------------------------------------------------------- 3. скачивание
$tmp = Join-Path $env:TEMP ("InfiniteMatrix_" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Path $tmp -Force | Out-Null
$zip = Join-Path $tmp "project.zip"

try {
    Say "Скачиваю проект с GitHub (около 31 МБ)..." 'Gray'
    $oldProgress = $ProgressPreference
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -Uri $RepoZip -OutFile $zip -UseBasicParsing -TimeoutSec 600
    $ProgressPreference = $oldProgress
    $mb = [math]::Round((Get-Item $zip).Length / 1MB, 1)
    Say "Скачано: $mb МБ" 'Green'
    if ($mb -lt 5) { throw "Файл слишком маленький ($mb МБ) - похоже, скачалась страница ошибки, а не архив." }

    # ------------------------------------------------------------ 4. распаковка
    Say "Распаковываю..." 'Gray'
    $extract = Join-Path $tmp "extract"
    Expand-Archive -Path $zip -DestinationPath $extract -Force

    $rp = Get-ChildItem $extract -Directory -Recurse -Filter "ReadyProject" | Select-Object -First 1
    if (-not $rp) { throw "В архиве не нашлась папка ReadyProject." }

    if (Test-Path $dest) {
        $stamp = Get-Date -Format "yyyy-MM-dd_HH-mm-ss"
        $old = "${dest}_old_$stamp"
        Say "Папка уже существует - старую сохраняю как:" 'Yellow'
        Say "  $old" 'DarkGray'
        Move-Item -Path $dest -Destination $old -Force
    }
    New-Item -ItemType Directory -Path $Path -Force | Out-Null
    Copy-Item -Path $rp.FullName -Destination $dest -Recurse -Force

    # скрипт проверки - внутрь проекта, чтобы был под рукой
    $checker = Get-ChildItem $extract -Recurse -Filter "InfiniteMatrix_AutoCheck.py" -ErrorAction SilentlyContinue |
               Select-Object -First 1
    if ($checker) {
        Copy-Item $checker.FullName (Join-Path $dest "InfiniteMatrix_AutoCheck.py") -Force
    }

    $uproject = Join-Path $dest "InfiniteMatrix.uproject"
    if (-not (Test-Path $uproject)) { throw "Не нашёлся InfiniteMatrix.uproject - распаковка не удалась." }

    $files = (Get-ChildItem $dest -Recurse -File).Count
    $size = [math]::Round(((Get-ChildItem $dest -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), 1)
    Say ""
    Say "==============================================================" 'Green'
    Say "  ГОТОВО: $files файлов, $size МБ" 'Green'
    Say "  $dest" 'Green'
    Say "==============================================================" 'Green'

    # ------------------------------------------------------------ 5. запуск
    if ($Engine -and -not $NoLaunch) {
        $running = Get-Process -Name "UnrealEditor" -ErrorAction SilentlyContinue
        if ($running) {
            Say ""
            Say "Unreal Editor уже запущен. Закрой его и открой проект заново:" 'Yellow'
            Say "  $uproject" 'White'
        } else {
            Say ""
            Say "Запускаю Unreal Editor (первый запуск может занять пару минут)..." 'Gray'
            Start-Process -FilePath $Engine -ArgumentList "`"$uproject`"" -WorkingDirectory $dest
            Say "Редактор запускается в отдельном окне." 'Green'
        }
    } else {
        Say ""
        Say "Открой проект: $uproject" 'White'
    }

    Say ""
    Say "Что делать дальше:" 'White'
    Say "  1. В редакторе нажми Play - игрок едет по туннелю, стены вращаются."
    Say "  2. Врежься в стену - появится кнопка рестарта; нажми - игра начнётся заново."
    Say "  3. Проверка проекта скриптом: Tools -> Execute Python Script -> InfiniteMatrix_AutoCheck.py"
    Say ""
}
catch {
    Say ""
    Say "ОШИБКА: $($_.Exception.Message)" 'Red'
    Say "Проверь интернет и запусти ещё раз." 'Yellow'
    exit 1
}
finally {
    if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}

Say "Нажми Enter, чтобы закрыть окно..." 'DarkGray'
Read-Host | Out-Null
