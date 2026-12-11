# Regenere installer-claude-akab.ps1 a partir du gabarit + des fichiers de la competence.
# Usage : powershell -NoProfile -File .\build-installer.ps1
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$utf8 = New-Object System.Text.UTF8Encoding($false)
$tpl = [IO.File]::ReadAllText((Join-Path $here 'installer-claude-akab.template.ps1'), $utf8)
$skill = ([IO.File]::ReadAllText((Join-Path $here 'akab-portail\SKILL.md'), $utf8)).Trim() -replace "`r`n", "`n"
$outils = ([IO.File]::ReadAllText((Join-Path $here 'akab-portail\reference\outils.md'), $utf8)).Trim() -replace "`r`n", "`n"
foreach ($t in @($skill, $outils)) { if ($t -match "(?m)^'@") { throw "Un fichier contient une ligne commencant par '@." } }
$out = $tpl.Replace('__SKILL_MD__', $skill).Replace('__OUTILS_MD__', $outils)
$out = ($out -replace "`r`n", "`n") -replace "`n", "`r`n"
[IO.File]::WriteAllText((Join-Path $here 'installer-claude-akab.ps1'), $out, (New-Object System.Text.UTF8Encoding($true)))
# zip de la competence (entrees avec /)
Add-Type -AssemblyName System.IO.Compression
$zipPath = Join-Path $here 'akab-portail.zip'
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
$fs = [IO.File]::Open($zipPath, [IO.FileMode]::Create)
$zip = New-Object System.IO.Compression.ZipArchive($fs, [IO.Compression.ZipArchiveMode]::Create)
foreach ($f in @(@('akab-portail/SKILL.md', $skill), @('akab-portail/reference/outils.md', $outils))) {
  $e = $zip.CreateEntry($f[0]); $s = $e.Open(); $b = $utf8.GetBytes($f[1] + "`n"); $s.Write($b, 0, $b.Length); $s.Dispose()
}
$zip.Dispose(); $fs.Dispose()
Write-Host 'installer-claude-akab.ps1 et akab-portail.zip regeneres.'
