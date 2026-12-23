# Fun Center Studio — Windows Server / IIS kurulumu

Bu klasör kendi başına yeterlidir: Node.js içindedir (`node\node.exe`), ayrıca Node veya npm kurulmaz.

## 1. Tek seferlik ön koşul: HttpPlatformHandler

IIS'in Node.js'i başlatabilmesi için Microsoft'un **HttpPlatformHandler v1.2** modülü sunucuda kurulu olmalıdır.

- İndirme: https://www.iis.net/downloads/microsoft/httpplatformhandler (64 bit: `httpPlatformHandler_amd64.msi`)
- Kurduktan sonra IIS Yöneticisi → sunucu → **Modules** listesinde `httpPlatformHandler` görünmelidir.

Modül yoksa site açılırken **HTTP 500.19 / 500.21** hatası alınır.

## 2. Siteyi oluşturma

1. Bu klasörü sunucuya kopyalayın (ör. `C:\inetpub\funcenter`). Masaüstü veya bir kullanıcının belgeler klasörü
   **seçmeyin**: IIS uygulama havuzu oraya erişemez (500.19 / 502.5). `C:\inetpub\...` veya `D:\Siteler\...` gibi bir
   klasör uygundur.
2. IIS Yöneticisi → **Sites → Add Website**
   - Site name: `funcenter.local`
   - Physical path: kopyaladığınız klasör (içinde `web.config` olan klasör)
   - Binding: `http`, port `80`, Host name: `funcenter.local` (HTTPS sertifikanız varsa `https` / 443 de ekleyebilirsiniz)
3. Site klasöründe **yönetici** PowerShell açıp şunu çalıştırın (HttpPlatformHandler'ı denetler, uygulama havuzunu
   ve klasör izinlerini ayarlar, siteyi yeniden başlatır):

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\IIS-AYARLA.ps1
   ```
4. Tarayıcıdan `http://funcenter.local` adresini açın. İlk açılış birkaç saniye sürer.

DNS'te `funcenter.local` adının bu sunucuya yönlendirilmiş olması gerekir.

## 3. Veri nerede?

- Kullanıcılar, ayarlar, yedekler, projeler: `C:\ProgramData\FunCenterStudio` (projeler: `...\Projeler`)
- Sunucu günlüğü: `C:\ProgramData\FunCenterStudio\logs\sunucu.log`
- Pakette bir `veri-aktar` klasörü varsa (eski bilgisayardan taşınan kullanıcılar ve projeler) **ilk açılışta bir kez** buraya aktarılır. Yoksa boş başlar.
  `C:\ProgramData\FunCenterStudio` içinde zaten kullanıcı varsa aktarılmaz; mevcut veri asla ezilmez.
- Eski bilgisayardaki hesaplarla (aynı kullanıcı adı ve parola) giriş yapılır.
- Güncelleme yaparken site klasörünü değiştirmeniz veriye dokunmaz.

## 4. Önerilen uygulama havuzu ayarları

IIS uygulama havuzu varsayılan olarak 20 dakika boşta kalınca kapanır; bu durumda açık oturumlar kapanır ve kullanıcılar
yeniden giriş yapar (kaydedilmemiş çalışma kurtarma ile korunur). `IIS-AYARLA.ps1` bunu zaten kapatır; elle yapmak isterseniz (yönetici PowerShell):

```powershell
Import-Module WebAdministration
Set-ItemProperty "IIS:\AppPools\funcenter.local" -Name processModel.idleTimeout -Value ([TimeSpan]::Zero)
Set-ItemProperty "IIS:\AppPools\funcenter.local" -Name recycling.periodicRestart.time -Value ([TimeSpan]::Zero)
```

## 5. PDF raporları

PDF/PNG çıktıları sunucudaki **Microsoft Edge** ile üretilir. Windows Server'da Edge kurulu değilse yalnız PDF/PNG
düğmeleri hata verir; diğer her şey çalışır. Edge başka bir konumdaysa `web.config` içine
`<environmentVariable name="FCS_BROWSER_PATH" value="C:\...\msedge.exe" />` ekleyin.

## 6. Başka bir adla erişim

Site sunucu adıyla veya IP ile de açılacaksa (`http://sunucu-adi`), bu adları `web.config` içindeki `FCS_HOSTS`
değerine virgülle ekleyin. Sunucunun kendi bilgisayar adı ve IP adresleri zaten izinlidir.

## Sorun giderme

| Belirti | Neden / çözüm |
|---|---|
| 500.19 veya 500.21 | HttpPlatformHandler kurulu değil (Adım 1) |
| 502.3 / zaman aşımı | `C:\ProgramData\FunCenterStudio\logs\sunucu.log` dosyasına bakın |
| "İzin verilmeyen adres" / 403 | Tarayıcıdaki ad `FCS_HOSTS` içinde değil (Adım 6) |
| Büyük dosya yüklenmiyor | `web.config` → `maxAllowedContentLength` (varsayılan 500 MB) |
