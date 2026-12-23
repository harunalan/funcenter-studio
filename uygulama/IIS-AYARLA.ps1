# Fun Center Studio - IIS son ayarları
# IIS Yöneticisi'nde siteyi (Add Website) oluşturduktan SONRA, yönetici PowerShell'de çalıştırın:
#   powershell -ExecutionPolicy Bypass -File .\IIS-AYARLA.ps1
# Site adı farklıysa: .\IIS-AYARLA.ps1 -SiteAdi "baska.ad"
param([string]$SiteAdi = "funcenter.local")

$ErrorActionPreference = "Stop"
Import-Module WebAdministration

$tamam = $true

# 1. HttpPlatformHandler kurulu mu?
if (-not (Get-WebGlobalModule -Name "httpPlatformHandler" -ErrorAction SilentlyContinue)) {
    Write-Host "[EKSIK] HttpPlatformHandler kurulu degil." -ForegroundColor Red
    Write-Host "        https://www.iis.net/downloads/microsoft/httpplatformhandler adresinden"
    Write-Host "        httpPlatformHandler_amd64.msi indirip kurun, sonra bu betigi yeniden calistirin."
    $tamam = $false
} else {
    Write-Host "[OK] HttpPlatformHandler kurulu." -ForegroundColor Green
}

# 2. Site var mı?
$site = Get-Website | Where-Object { $_.Name -eq $SiteAdi }
if (-not $site) {
    Write-Host "[EKSIK] '$SiteAdi' adli site yok. Once IIS Yoneticisi > Sites > Add Website ile olusturun." -ForegroundColor Red
    exit 1
}
$havuz = $site.applicationPool
$klasor = [Environment]::ExpandEnvironmentVariables($site.physicalPath)
Write-Host "[OK] Site: $SiteAdi  Havuz: $havuz  Klasor: $klasor" -ForegroundColor Green

if (-not (Test-Path (Join-Path $klasor "node\node.exe"))) {
    Write-Host "[HATA] $klasor icinde node\node.exe yok. Physical path, web.config'in bulundugu klasor olmali." -ForegroundColor Red
    exit 1
}
if ($klasor -match "\\Users\\") {
    Write-Host "[UYARI] Site klasoru bir kullanici klasorunde (Masaustu/Belgeler). C:\inetpub\... gibi bir yere tasimaniz onerilir." -ForegroundColor Yellow
}

# 3. Uygulama havuzu: .NET yok, hiç uyumasın, periyodik geri dönüşüm kapalı
$h = "IIS:\AppPools\$havuz"
Set-ItemProperty $h -Name managedRuntimeVersion -Value ""
Set-ItemProperty $h -Name startMode -Value "AlwaysRunning"
Set-ItemProperty $h -Name processModel.idleTimeout -Value ([TimeSpan]::Zero)
Set-ItemProperty $h -Name recycling.periodicRestart.time -Value ([TimeSpan]::Zero)
Set-ItemProperty $h -Name enable32BitAppOnWin64 -Value $false
Write-Host "[OK] Uygulama havuzu ayarlandi (No Managed Code, AlwaysRunning, bosta kapanma yok)." -ForegroundColor Green

# 4. Klasör izinleri: havuz kimliği site klasörünü okuyup çalıştırabilsin, veri klasörüne yazabilsin
$kimlik = "IIS AppPool\$havuz"
icacls "$klasor" /grant "${kimlik}:(OI)(CI)RX" /T /Q | Out-Null
$veri = Join-Path $env:ProgramData "FunCenterStudio"
if (-not (Test-Path $veri)) { New-Item -ItemType Directory -Path $veri | Out-Null }
icacls "$veri" /grant "${kimlik}:(OI)(CI)M" /T /Q | Out-Null
Write-Host "[OK] Izinler verildi: $klasor (okuma), $veri (yazma)." -ForegroundColor Green

# 5. Yeniden başlat
Restart-WebAppPool -Name $havuz -ErrorAction SilentlyContinue
Stop-Website -Name $SiteAdi -ErrorAction SilentlyContinue
Start-Website -Name $SiteAdi
Write-Host "[OK] Site yeniden baslatildi." -ForegroundColor Green

if ($tamam) {
    Write-Host ""
    Write-Host "Hazir. Tarayicida http://$SiteAdi adresini acin (ilk acilis birkac saniye surer)." -ForegroundColor Cyan
    Write-Host "Gunluk: $veri\logs\sunucu.log"
}
