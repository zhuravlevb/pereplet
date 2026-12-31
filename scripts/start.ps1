# Windows PowerShell 5.1 and later. This file is UTF-8 with BOM.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$env:PYTHONUTF8 = '1'

function Invoke-PerepletDocker {
    & docker.exe @args
    if ($LASTEXITCODE -ne 0) { throw "Ошибка Docker ($LASTEXITCODE). Проверьте Docker Desktop в режиме Linux containers." }
}
function Get-FolderPath([string]$Path) {
    if ($Path -notmatch '^[a-zA-Z]:[\\/]' -or $Path -match '[,\x00-\x1f]' -or $Path.Substring(2) -match '[:*?"<>|]' -or $Path -match '[. ]([\\/]|$)') {
        throw "Укажите полный путь на диске без запятых, точек в конце имён и управляющих символов. $Path"
    }
    $value = [IO.Path]::GetFullPath($Path).TrimEnd('\').Normalize()
    if ($value.Length -lt 3) { throw "Выберите отдельную папку, не корень диска." }
    $dir = [IO.DirectoryInfo]::new($value)
    while ($null -ne $dir) {
        if (Test-Path -LiteralPath $dir.FullName) {
            $entry = Get-Item -LiteralPath $dir.FullName -Force
            if (-not $entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw "Ссылки, junction и перенаправленные папки не поддерживаются. $dir"
            }
        }
        $dir = $dir.Parent
    }
    return $value
}
function Test-Overlap([string]$A, [string]$B) {
    $left = $A.TrimEnd('\') + '\'
    $right = $B.TrimEnd('\') + '\'
    return ($left.StartsWith($right, [StringComparison]::OrdinalIgnoreCase) -or $right.StartsWith($left, [StringComparison]::OrdinalIgnoreCase))
}
function Assert-Independent([string]$Path) {
    if (($userDir + '\').StartsWith(($Path + '\'), [StringComparison]::OrdinalIgnoreCase) -or
        (Test-Overlap $Path $root) -or (Test-Overlap $Path $upstream)) {
        throw "Нужна отдельная папка вне репозиториев и корня профиля. $Path"
    }
}
function Assert-Library([string]$Path) {
    Assert-Independent $Path
    if ((Test-Overlap $Path $config) -or (Test-Path -LiteralPath "$Path\.git")) { throw "Проверьте папку библиотеки. $Path" }
}
function Assert-PlainFile([string]$Path) {
    if (Test-Path -LiteralPath $Path) {
        $item = Get-Item -LiteralPath $Path -Force
        if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Нужен обычный файл без ссылок. $Path"
        }
    }
}
function New-PrivateFolder([string]$Path) {
    [void][IO.Directory]::CreateDirectory($Path)
    [void](Get-FolderPath $Path)
}
function Set-PerepletClient([string]$Name, [string]$File, [string]$Skill) {
    $receipt = "$config\clients\$Name.json"
    if (($askOnce -and (Test-Path -LiteralPath $receipt)) -or ($operation -eq 'remove' -and -not (Test-Path -LiteralPath $receipt))) { return }
    $profileDir = Get-FolderPath (Split-Path -LiteralPath $File)
    $Skill = Get-FolderPath $Skill
    Assert-Independent "$profileDir\$([IO.Path]::GetFileName($File))"
    Assert-Independent $Skill
    Assert-PlainFile $File
    Write-Host "`n$Name · $operation`n  $File`n  $Skill`n  Копия · $config\backups"
    if ((Read-Host 'Изменить эти файлы? [y/N]') -notin @('y','yes','да')) { Write-Host 'Без изменений'; return }

    New-PrivateFolder "$config\staging"
    New-PrivateFolder $Skill
    New-PrivateFolder $profileDir
    $slot = 'client.' + [guid]::NewGuid().ToString('N')
    $stageDir = "$config\staging\$slot"
    New-PrivateFolder $stageDir
    $stage = "$stageDir\$Name"
    $draft = $null
    $present = [IO.File]::Exists($File)
    try {
        if ($present) { [IO.File]::Copy($File, $stage) } else { [IO.File]::WriteAllBytes($stage, [byte[]]@()) }
        $hash = (Get-FileHash -LiteralPath $stage -Algorithm SHA256).Hash
        Invoke-PerepletDocker @isolated --mount "type=bind,source=$Skill,target=/skill" $image python -m scripts.agents $Name $operation $slot
        if ((Get-FileHash -LiteralPath $stage -Algorithm SHA256).Hash -ne $hash) {
            Assert-PlainFile $File
            if ($present -ne [IO.File]::Exists($File) -or ($present -and (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash -ne $hash)) {
                throw "Кто-то изменил профиль во время установки. Проверьте копию в $config\backups."
            }
            $draft = "$File.$([guid]::NewGuid().ToString('N')).tmp"
            [IO.File]::Copy($stage, $draft)
            if ($present) { [IO.File]::Replace($draft, $File, $null) } else { [IO.File]::Move($draft, $File) }
        }
    } finally {
        if ($draft -and [IO.File]::Exists($draft)) { [IO.File]::Delete($draft) }
        [IO.File]::Delete($stage)
        [IO.Directory]::Delete($stageDir)
    }
}

$userDir = Get-FolderPath $env:USERPROFILE
$root = Get-FolderPath (Split-Path -LiteralPath $PSScriptRoot)
$upstream = if ($env:HSEDESIGN_AGENTS_DIR) { Get-FolderPath $env:HSEDESIGN_AGENTS_DIR } else { Get-FolderPath "$(Split-Path -LiteralPath $root)\hsedesign-agents" }
$config = if ($env:PEREPLET_CONFIG) { Get-FolderPath $env:PEREPLET_CONFIG } else { Get-FolderPath "$userDir\.config\pereplet" }
Assert-Independent $config
Set-Location -LiteralPath $root
[void](Get-FolderPath "$root\dist")
foreach ($d in @('keys','data','staging','clients','backups')) { [void](Get-FolderPath "$config\$d") }
foreach ($f in @('mounts.json','libraries.tsv','profile','browser.json')) { Assert-PlainFile "$config\$f" }
Assert-PlainFile "$root\.env"

$opts = @('--windows')
$custom = $env:PEREPLET_HOME
if (-not $custom -and [IO.File]::Exists("$root\.env")) {
    foreach ($line in [IO.File]::ReadAllLines("$root\.env")) {
        if ($line -match '^PEREPLET_HOME=(.*)$') { $custom = $Matches[1].Trim().Trim('"') }
    }
}
if ($custom) {
    $main = Get-FolderPath $custom
    $opts += '--explicit'
} else {
    $main = Get-FolderPath "$userDir\Pereplet"
    if ((Test-Overlap $main $root) -or (Test-Overlap $main $upstream) -or (Test-Path -LiteralPath "$main\.git")) {
        $main = Get-FolderPath "$userDir\Pereplet Projects"
    }
}
Assert-Library $main
$action = if ($args.Count) { $args[0] } else { 'start' }
$sub = if ($args.Count -gt 1) { $args[1] } else { '' }
$extra = $null
$operation = 'install'
$client = 'auto'
$askOnce = $action -ne 'agents'
switch ($action) {
    'start' {}
    'stop' { Invoke-PerepletDocker compose -p pereplet --profile browser stop; exit 0 }
    'library' {
        if ($sub -eq 'add' -and $args.Count -eq 3) {
            $extra = Get-FolderPath $args[2]
            Assert-Library $extra
            $opts += @('--add', $extra)
        } elseif ($sub -eq 'remove' -and $args.Count -eq 3) {
            $opts += @('--remove', $args[2])
        } elseif ($sub -eq 'list') {
            if ([IO.File]::Exists("$config\libraries.tsv")) { [IO.File]::ReadAllLines("$config\libraries.tsv"); exit 0 }
        } else { throw 'library add D:\Folder | remove ID | list' }
    }
    'browser' {
        if ($sub -notin @('on','local','off')) { throw 'browser local | on [https://site] | off' }
        $opts += @('--browser',$sub)
        for ($i=2; $i -lt $args.Count; $i++) { $opts += @('--origin', $args[$i]) }
    }
    'agents' {
        if ($sub) { $operation = $sub }
        if ($args.Count -gt 2) { $client = $args[2] }
        if ($operation -notin @('install','remove') -or $client -notin @('auto','codex','claude')) { throw 'agents install | remove [codex|claude]' }
    }
    default { throw 'start | stop | library | browser | agents' }
}
Invoke-PerepletDocker info | Out-Null
Invoke-PerepletDocker compose version | Out-Null
if ([IO.File]::Exists("$config\libraries.tsv")) {
    foreach ($line in [IO.File]::ReadAllLines("$config\libraries.tsv")) {
        $row = $line.Split("`t")
        if ($row.Count -ne 2) { throw 'Проверьте libraries.tsv' }
        if (-not [IO.Directory]::Exists($row[1])) { $opts += @('--offline',$row[0]); continue }
        $registered = Get-FolderPath $row[1]
        if ($registered -ne $row[1]) { throw "Проверьте путь $registered" }
        Assert-Library $registered
    }
}
New-PrivateFolder $config
New-PrivateFolder "$root\dist"
if (-not [IO.File]::Exists("$config\libraries.tsv") -or $custom) { New-PrivateFolder $main }
if ($extra) { New-PrivateFolder $extra }
$image = 'pereplet-local:0.1.1'
$build = @('build')
if ([IO.File]::Exists("$root\prebuilt\extension\manifest.json")) {
    $build += @('--build-arg','UI_SOURCE=prebuilt')
    $opts += '--prebuilt'
}
if ($env:PEREPLET_BUILD_CA) {
    $build += @('--secret',"id=proxy_ca,src=$env:PEREPLET_BUILD_CA")
    $opts += @('--ca',$env:PEREPLET_BUILD_CA)
}
if ([IO.File]::Exists("$root\prebuilt\extension\manifest.json") -and [IO.Directory]::Exists("$root\images")) {
    [void](Get-FolderPath "$root\images")
    $engine = Invoke-PerepletDocker info --format '{{.Architecture}}'
    if ($engine -in @('amd64','x86_64')) { $arch = 'amd64' }
    elseif ($engine -in @('arm64','aarch64')) { $arch = 'arm64' }
    else { throw 'Нет готового образа для этой платформы.' }
    $bundle = "$root\images\app-linux-$arch"
    Assert-PlainFile "$bundle.sha256"
    Assert-PlainFile "$bundle.tar.gz"
    if (-not ([IO.File]::Exists("$bundle.sha256") -and [IO.File]::Exists("$bundle.tar.gz"))) {
        throw "Нужна сборка Pereplet для $arch. Распакуйте ZIP для этой платформы целиком."
    }
    $expected = [IO.File]::ReadAllText("$bundle.sha256").Trim() -split '\s+'
    if ($expected.Length -ne 2 -or $expected[0] -notmatch '^[a-f0-9]{64}$' -or $expected[1] -notmatch '^[a-f0-9]{64}$') {
        throw "Не удалось прочитать контрольную сумму сборки."
    }
    $tagged = "$image-$arch"
    $ids = @(Invoke-PerepletDocker image ls --filter "label=pereplet_build=$($expected[1])" --quiet $tagged)
    if ($ids.Count -eq 0) {
        if ((Get-FileHash -LiteralPath "$bundle.tar.gz" -Algorithm SHA256).Hash -ne $expected[0]) { throw "Контрольная сумма образа Pereplet не совпала. Проверьте ZIP." }
        Invoke-PerepletDocker image load --input "$bundle.tar.gz"
        if ((Invoke-PerepletDocker image inspect --format '{{.Config.Labels.pereplet_build}}' $tagged) -ne $expected[1]) { throw 'Проверьте версию образа Pereplet.' }
    }
    Invoke-PerepletDocker image tag $tagged $image
} else {
    Invoke-PerepletDocker @build --target app -t $image .
}
function Start-LocalBrowser {
    $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue
    $platform = 'installed'
    if ($node) {
        & $node.Source -e 'process.exit(+process.versions.node.split(String.fromCharCode(46))[0]>=22?0:1)'
        if ($LASTEXITCODE -ne 0) { $node = $null }
    }
    if ($node) { $nodeBin = $node.Source }
    else {
        $platform = 'win-x64'
        Write-Host "Для модуля нужен Node.js 22 или новее. Pereplet загрузит свою копию в dist."
    }
    $runner = Get-FolderPath "$root\dist\worker-$platform"
    Invoke-PerepletDocker @build --target native-worker --build-arg "HOST_NODE=$platform" --output "type=local,dest=$runner" .
    if (-not $node) { $nodeBin = "$runner\runtime\bin\node.exe" }
    & $nodeBin "$runner\worker.mjs" --start-local $config
    if ($LASTEXITCODE -ne 0) { throw 'Не удалось подключить локальный браузер.' }
}
$runAs = '1000:1000'
$isolated = @('run','--rm','--network','none','--user',$runAs,'--cap-drop','ALL','--security-opt','no-new-privileges','--mount',"type=bind,source=$config,target=/state")
Write-Host 'Библиотеки Pereplet'
Invoke-PerepletDocker @isolated --mount "type=bind,source=$root\dist,target=/output" $image python -m scripts.manage --user $runAs --home $userDir --code $root --config $config --main $main --source $upstream @opts
$compose = @('compose','-p','pereplet','-f',"$root\compose.yaml",'-f',"$config\mounts.json")
if ([IO.File]::ReadAllText("$config\profile").Trim() -eq 'browser') {
    Invoke-PerepletDocker @compose --profile browser build browser
    Invoke-PerepletDocker @compose --profile browser up -d --no-build --wait --wait-timeout 160
} else {
    if (Invoke-PerepletDocker @compose --profile browser ps -q browser) { Invoke-PerepletDocker @compose --profile browser stop browser }
    Invoke-PerepletDocker @compose up -d --no-build --wait --wait-timeout 120 app
}
Write-Host "`nPereplet · http://127.0.0.1:8765`nРасширение   $root\dist\extension\manifest.json`nКлюч         $config\keys\extension.key`nMCP          http://127.0.0.1:8765/mcp"
if ($action -in @('start','browser') -and [IO.File]::ReadAllText("$config\profile").Trim() -eq 'local') {
    try { Start-LocalBrowser }
    catch {
        if ($action -eq 'browser') { throw }
        Write-Warning 'Pereplet запущен без проверки превью. Повторите .\start.bat browser local или выберите browser off.'
    }
}
if ($action -eq 'agents' -or ($args.Count -eq 0 -and -not [Console]::IsInputRedirected)) {
    $codex = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { "$userDir\.codex" }
    $claude = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { "$userDir\.claude" }
    $claudeConfig = if ($env:CLAUDE_CONFIG_DIR) { "$claude\.claude.json" } else { "$userDir\.claude.json" }
    if ($client -eq 'codex' -or ($client -eq 'auto' -and ([IO.Directory]::Exists($codex) -or (Get-Command codex -ErrorAction SilentlyContinue)))) {
        Set-PerepletClient 'codex' "$codex\config.toml" "$userDir\.agents\skills\pereplet"
    }
    if ($client -eq 'claude' -or ($client -eq 'auto' -and ([IO.Directory]::Exists($claude) -or [IO.File]::Exists($claudeConfig) -or (Get-Command claude -ErrorAction SilentlyContinue)))) {
        Set-PerepletClient 'claude' $claudeConfig "$claude\skills\pereplet"
    }
}
