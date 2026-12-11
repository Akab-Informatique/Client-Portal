# installer-claude-akab.ps1 - Installe Claude + le portail AKAB (MCP) + la competence akab-portail.
# FICHIER GENERE : ne pas modifier a la main. Pour le regenerer apres un changement de
# akab-portail\SKILL.md ou reference\outils.md : powershell -File .\build-installer.ps1
# Aucun secret dans ce fichier. Peut etre relance sans danger (chaque etape verifie ce qui est deja fait).
param([string]$Portail = 'https://portail.akab.ca')
$ErrorActionPreference = 'Continue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}

$Origin = $Portail.TrimEnd('/')
$McpUrl = $Origin + '/api/mcp'
$Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$Summary = New-Object System.Collections.ArrayList

function Say($Message, $Color = 'Gray') { Write-Host $Message -ForegroundColor $Color }
function Title($Number, $Text) { Write-Host ''; Write-Host ("Étape {0} : {1}" -f $Number, $Text) -ForegroundColor Cyan }
function Ok($Label, $Message) { Say ("  [OK] " + $Message) 'Green'; [void]$Summary.Add(@('Installé', $Label)) }
function Done($Label, $Message) { Say ("  [déjà fait] " + $Message) 'DarkGray'; [void]$Summary.Add(@('Déjà en place', $Label)) }
function Manual($Label, $Message) { Say ("  [à faire à la main] " + $Message) 'Yellow'; [void]$Summary.Add(@('À faire à la main', $Label)) }
function Write-Utf8($Path, $Text) { [IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false))) }
function Read-Utf8($Path) { return [IO.File]::ReadAllText($Path, [Text.Encoding]::UTF8) }
function Update-SessionPath {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

$SkillMd = @'
__SKILL_MD__
'@
$OutilsMd = @'
__OUTILS_MD__
'@

Write-Host ''
Say '=== Claude + portail AKAB : installation ===' 'Cyan'
Say ("Portail : " + $Origin) 'Gray'

# ---------------------------------------------------------------- 1
Title 1 'Vérification de winget'
$winget = Get-Command winget -ErrorAction SilentlyContinue
if ($winget) { Done 'winget' 'winget est disponible.' } else { Manual 'winget' "winget est absent : installe « App Installer » depuis le Microsoft Store, ou installe Node.js et Claude à la main." }

function Install-App($Id, $Label, [scriptblock]$IsInstalled) {
  if (& $IsInstalled) { Done $Label "$Label est déjà installé."; return }
  if (-not $winget) { Manual $Label "winget est absent : installe $Label à la main."; return }
  try {
    & winget install --id $Id -e --accept-package-agreements --accept-source-agreements | Out-Host
    Update-SessionPath
    if (& $IsInstalled) { Ok $Label "$Label installé." }
    elseif ($LASTEXITCODE -eq 0) { Ok $Label "$Label installé (ferme et rouvre PowerShell si une commande reste introuvable)." }
    else { Manual $Label "L'installation de $Label a échoué (code $LASTEXITCODE). Installe-le à la main." }
  } catch { Manual $Label "L'installation de $Label a échoué : $($_.Exception.Message)" }
}

# ---------------------------------------------------------------- 2
Title 2 'Node.js (LTS)'
Install-App 'OpenJS.NodeJS.LTS' 'Node.js' { [bool](Get-Command node -ErrorAction SilentlyContinue) }
Update-SessionPath

# ---------------------------------------------------------------- 3
Title 3 'Claude Desktop et Claude Code'
Install-App 'Anthropic.Claude' 'Claude Desktop' {
  (Test-Path (Join-Path $env:LOCALAPPDATA 'AnthropicClaude')) -or (Test-Path (Join-Path $env:LOCALAPPDATA 'Programs\Claude')) -or (Test-Path (Join-Path $env:APPDATA 'Claude')) -or [bool](Get-Process -Name 'claude' -ErrorAction SilentlyContinue)
}
try {
  if (Get-Command claude -ErrorAction SilentlyContinue) { Done 'Claude Code' 'Claude Code est déjà installé.' }
  else {
    try { Invoke-RestMethod 'https://claude.ai/install.ps1' | Invoke-Expression } catch { Say "  L'installateur officiel a échoué ($($_.Exception.Message)), j'essaie avec npm." 'Yellow' }
    Update-SessionPath
    $localBin = Join-Path $env:USERPROFILE '.local\bin'
    if ((Test-Path $localBin) -and ($env:Path -notlike "*$localBin*")) { $env:Path += ';' + $localBin }
    if (-not (Get-Command claude -ErrorAction SilentlyContinue) -and (Get-Command npm -ErrorAction SilentlyContinue)) {
      & npm install -g '@anthropic-ai/claude-code' | Out-Host
      Update-SessionPath
    }
    if (Get-Command claude -ErrorAction SilentlyContinue) { Ok 'Claude Code' 'Claude Code installé.' }
    else { Manual 'Claude Code' "Claude Code n'est pas installé : ferme et rouvre PowerShell puis relance ce script, ou lance  npm install -g @anthropic-ai/claude-code" }
  }
} catch { Manual 'Claude Code' "Claude Code : $($_.Exception.Message)" }

# ---------------------------------------------------------------- 4
Title 4 'Clé d''API du portail'
$key = $null
$tested = $false
Say '  Tu as besoin de ta clé d''API personnelle (commence par akab_), faite pour toi par Alexandre. Elle ne s''affiche pas et n''est écrite dans aucun journal.' 'Gray'
for ($try = 1; $try -le 3 -and -not $tested; $try++) {
  try {
    $sec = Read-Host ("  Colle ta clé d'API (essai $try/3, Entrée vide = passer)") -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try { $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    if ([string]::IsNullOrWhiteSpace($key)) { $key = $null; Say '  Étape ignorée : relance le script quand tu auras ta clé.' 'DarkGray'; break }
    $found = [regex]::Matches($key, 'akab_[A-Za-z0-9_-]+')
    if ($found.Count -ge 1) { $key = $found[$found.Count - 1].Value } else { $key = ($key -replace '\s', '').Trim() }
    if (-not $key.StartsWith('akab_') -or $key.Length -lt 40) { Say "  Cette clé n'a pas le bon format (akab_ suivi d'environ 43 caractères, sur une seule ligne)." 'Yellow'; $key = $null; continue }

    $headers = @{ Authorization = ('Bearer ' + $key); Accept = 'application/json, text/event-stream' }
    $init = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"installateur-akab","version":"1"}}}'
    [void](Invoke-RestMethod -Method Post -Uri $McpUrl -Headers $headers -ContentType 'application/json' -Body $init)
    $r = Invoke-RestMethod -Method Post -Uri $McpUrl -Headers $headers -ContentType 'application/json' -Body '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
    $count = @($r.result.tools).Count
    Say "  [OK] Clé acceptée : $count outil(s) disponible(s) pour elle." 'Green'
    if ($count -eq 0) { Say "  Attention : aucun droit n'est coché sur cette clé. Demande à Alexandre de l'ajuster." 'Yellow' }
    $tested = $true
    [void]$Summary.Add(@('Installé', 'Clé d''API vérifiée'))
  } catch {
    $code = $null
    if ($_.Exception.Response) { try { $code = [int]$_.Exception.Response.StatusCode } catch {} }
    if ($code -eq 401) { Say "  Le portail refuse la clé (401) : clé mal copiée (texte en trop), révoquée ou expirée." 'Yellow' }
    else { Say "  Le portail ne répond pas comme prévu : $($_.Exception.Message)" 'Yellow' }
    $key = $null
  }
}
if (-not $tested) { if ($key -ne $null) { $key = $null }; Manual 'Connexion au portail (MCP)' "Pas de clé valide : relance le script avec ta clé pour brancher Claude au portail." }

# ---------------------------------------------------------------- 5
Title 5 'Claude Code : brancher le portail'
if ($tested) {
  try {
    if (Get-Command claude -ErrorAction SilentlyContinue) {
      try { & claude mcp remove akab-portail -s user 2>&1 | Out-Null } catch {}
      & claude mcp add --transport http akab-portail $McpUrl --header ('Authorization: Bearer ' + $key) -s user | Out-Host
      if ($LASTEXITCODE -eq 0) { Ok 'Claude Code branché au portail' 'Claude Code branché au portail (akab-portail).' }
      else { Manual 'Claude Code (MCP)' "claude mcp add a échoué : vois la procédure pour la commande à la main." }
    } else { Manual 'Claude Code (MCP)' "Claude Code est introuvable : relance le script après avoir rouvert PowerShell." }
  } catch { Manual 'Claude Code (MCP)' "Claude Code (MCP) : $($_.Exception.Message)" }
} else { Say '  Ignoré (pas de clé valide).' 'DarkGray' }

# ---------------------------------------------------------------- 6
Title 6 'Claude Desktop : brancher le portail'
if ($tested) {
  try {
    $configs = @()
    $appCfg = Join-Path $env:APPDATA 'Claude\claude_desktop_config.json'
    if (Test-Path $appCfg) { $configs += Get-Item $appCfg }
    $localRoot = Join-Path $env:LOCALAPPDATA 'Claude-Data'
    if (Test-Path $localRoot) { $configs += Get-ChildItem -Path $localRoot -Filter 'claude_desktop_config.json' -Recurse -Depth 4 -ErrorAction SilentlyContinue }
    $configs = @($configs | Where-Object { $_ } | Sort-Object FullName -Unique)
    if ($configs.Count -eq 0) {
      $dir = Join-Path $env:APPDATA 'Claude'
      if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
      Write-Utf8 $appCfg '{}'
      $configs = @(Get-Item $appCfg)
      Say "  Aucun fichier de configuration trouvé : $appCfg créé." 'Gray'
    }
    if (Get-Process -Name 'claude' -ErrorAction SilentlyContinue) {
      $a = Read-Host '  Claude Desktop est ouvert : le fermer maintenant ? (O/n)'
      if ($a -notmatch '^[nN]') {
        Get-Process -Name 'claude' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
        Say '  Claude fermé.' 'Gray'
      } else { Say '  Ferme-le toi-même avant de continuer, sinon il réécrit sa configuration.' 'Yellow'; Read-Host "  Appuie sur Entrée quand c'est fait" | Out-Null }
    }
    foreach ($file in $configs) {
      try {
        $cfgText = Read-Utf8 $file.FullName
        $cfg = $null
        if ($cfgText.Trim().Length -eq 0) { $cfg = New-Object PSObject } else { $cfg = $cfgText.TrimStart([char]0xFEFF) | ConvertFrom-Json }
        if ($null -eq $cfg) { $cfg = New-Object PSObject }
        if (-not $cfg.PSObject.Properties['mcpServers']) { Add-Member -InputObject $cfg -NotePropertyName 'mcpServers' -NotePropertyValue (New-Object PSObject) }
        $server = [pscustomobject]@{
          command = 'npx'
          args = @('-y', 'mcp-remote', $McpUrl, '--header', 'Authorization:${AUTH_HEADER}')
          env = [pscustomobject]@{ AUTH_HEADER = ('Bearer ' + $key) }
        }
        Copy-Item $file.FullName ($file.FullName + '.bak-' + $Stamp) -Force
        Add-Member -InputObject $cfg.mcpServers -NotePropertyName 'akab-portail' -NotePropertyValue $server -Force
        Write-Utf8 $file.FullName (ConvertTo-Json -InputObject $cfg -Depth 50)
        Ok ('Claude Desktop : ' + $file.DirectoryName) "akab-portail ajouté dans $($file.FullName) (copie : .bak-$Stamp)"
      } catch { Manual ('Claude Desktop : ' + $file.FullName) "Claude Desktop ($($file.FullName)) : $($_.Exception.Message)" }
    }
  } catch { Manual 'Claude Desktop (MCP)' "Claude Desktop : $($_.Exception.Message)" }
} else { Say '  Ignoré (pas de clé valide).' 'DarkGray' }

# ---------------------------------------------------------------- 7
Title 7 'Compétence akab-portail'
try {
  $skillDir = Join-Path $env:USERPROFILE '.claude\skills\akab-portail'
  $refDir = Join-Path $skillDir 'reference'
  New-Item -ItemType Directory -Path $refDir -Force | Out-Null
  $skillText = $SkillMd.Trim() + "`n"
  $outilsText = $OutilsMd.Trim() + "`n"
  $same = (Test-Path (Join-Path $skillDir 'SKILL.md')) -and ((Read-Utf8 (Join-Path $skillDir 'SKILL.md')) -eq $skillText) -and (Test-Path (Join-Path $refDir 'outils.md')) -and ((Read-Utf8 (Join-Path $refDir 'outils.md')) -eq $outilsText)
  if ($same) { Done 'Compétence (Claude Code)' "La compétence est déjà à jour dans $skillDir" }
  else {
    Write-Utf8 (Join-Path $skillDir 'SKILL.md') $skillText
    Write-Utf8 (Join-Path $refDir 'outils.md') $outilsText
    Ok 'Compétence (Claude Code)' "Compétence écrite dans $skillDir"
  }

  # zip pour Claude Desktop (entrées avec des / pour être lues partout)
  $desktop = [Environment]::GetFolderPath('Desktop')
  $zipPath = Join-Path $desktop 'akab-portail.zip'
  Add-Type -AssemblyName System.IO.Compression
  if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
  $fs = [IO.File]::Open($zipPath, [IO.FileMode]::Create)
  $zip = New-Object System.IO.Compression.ZipArchive($fs, [IO.Compression.ZipArchiveMode]::Create)
  foreach ($e in @(@('akab-portail/SKILL.md', $skillText), @('akab-portail/reference/outils.md', $outilsText))) {
    $entry = $zip.CreateEntry($e[0])
    $st = $entry.Open()
    $bytes = (New-Object System.Text.UTF8Encoding($false)).GetBytes($e[1])
    $st.Write($bytes, 0, $bytes.Length)
    $st.Dispose()
  }
  $zip.Dispose(); $fs.Dispose()
  Ok 'Zip pour Claude Desktop' "Fichier créé : $zipPath"
} catch { Manual 'Compétence' "Compétence : $($_.Exception.Message)" }

# ---------------------------------------------------------------- 8
$key = $null
Remove-Variable key -ErrorAction SilentlyContinue
Write-Host ''
Say '=== Résumé ===' 'Cyan'
foreach ($row in $Summary) {
  $color = 'Green'
  if ($row[0] -eq 'Déjà en place') { $color = 'DarkGray' } elseif ($row[0] -eq 'À faire à la main') { $color = 'Yellow' }
  Say ("  {0,-20} {1}" -f $row[0], $row[1]) $color
}
Write-Host ''
Say 'Dans Claude Desktop, il reste 3 clics pour la compétence :' 'Yellow'
Say '  1. Paramètres > Capacités > Compétences (l''exécution de code doit être activée).' 'White'
Say '  2. « Téléverser une compétence » (+).' 'White'
Say '  3. Choisis akab-portail.zip sur ton Bureau.' 'White'
Write-Host ''
Say 'Redémarre Claude Desktop, puis essaie ce message dans une nouvelle conversation :' 'Gray'
Say '  cherche le client Icodev dans le portail' 'White'
Write-Host ''
Read-Host 'Appuie sur Entrée pour fermer' | Out-Null
