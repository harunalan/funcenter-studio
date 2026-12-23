# Funcenter Studio

Eğlence merkezi yatırımlarını planlamak için web tabanlı bir uygulama. Ürün kataloğundan 2D yerleşime kadar tüm planı tek bir `.fcsproj` proje dosyasında toplar.

## Özellikler

- **Veri ve Katalog:** Tedarikçi PDF'lerinden ve Excel'den ürün verisi çıkarma, doğrulama, kategorilere ayırma ve katalog yönetimi
- **Seçim ve Bütçe:** Senaryolar oluşturma; toplam yatırım, makine adedi, alan, kurulu güç ve enerji hesapları
- **2D Yerleşim:** Plan görseli üzerinde ölçekli makine yerleşimi, engel ve kaçış yolu kontrolleri
- **Karşılaştırma ve Çıktı:** Senaryoları yan yana karşılaştırma; Excel, PDF ve PNG rapor çıktısı
- **Kullanıcı yönetimi:** Oturum açma zorunlu; hesapları yalnızca yönetici açar
- **Güvenli kayıt:** Otomatik kurtarma ve her projenin son 5 sürümünün yedeği
- **Responsive arayüz:** Masaüstü, tablet ve telefonda kullanılabilir

## Klasör yapısı

```
uygulama/
├─ app/dist/        Derlenmiş uygulama (sunucu: server.cjs, arayüz: renderer/)
├─ app/node_modules PDF/PNG çıktısı için gereken kütüphane
├─ node/node.exe    Pakete dahil Node.js (ayrıca kurulum gerekmez)
├─ web.config       IIS yapılandırması
├─ IIS-AYARLA.ps1   IIS kurulum sonrası ayar betiği
└─ KURULUM-IIS.md   Ayrıntılı IIS kurulum rehberi
```

## Hızlı başlangıç (tek bilgisayar)

```powershell
cd uygulama
.\node\node.exe app\dist\server.cjs --local-only
```

Tarayıcıda `http://127.0.0.1:4310` adresini açın. İlk çalıştırmada bir yönetici hesabı (`admin`) ve geçici parolası oluşturulur; parola veri klasöründeki `ILK-YONETICI-PAROLASI.txt` dosyasına yazılır ve ilk girişte değiştirilmesi istenir.

## Sunucu kurulumu (Windows Server / IIS)

Adım adım anlatım için [uygulama/KURULUM-IIS.md](uygulama/KURULUM-IIS.md) dosyasına bakın. Kısaca:

1. Sunucuya Microsoft **HttpPlatformHandler v1.2** kurun.
2. `uygulama` klasörünü sunucuya kopyalayın (ör. `C:\inetpub\funcenter`) ve IIS'te bir site oluşturun.
3. Yönetici PowerShell'de `IIS-AYARLA.ps1` betiğini çalıştırın.
4. `web.config` içindeki `FCS_HOSTS` değerini ve IIS site adını kendi adresinizle değiştirin (varsayılan: `funcenter.local`).

## Ayarlar

| Ortam değişkeni | Komut satırı | Açıklama |
|---|---|---|
| `FCS_PORT` | `--port=4310` | Bağlantı noktası (varsayılan 4310) |
| `FCS_LOCAL_ONLY=1` | `--local-only` | Yalnızca bu bilgisayardan erişim |
| `FCS_DATA_DIR` | `--data-dir=…` | Çalışma verisi klasörü |
| `FCS_PROJECTS_DIR` | `--projects-dir=…` | `.fcsproj` proje klasörü |
| `FCS_HOSTS` | `--hosts=a,b` | Ek izinli sunucu adları / IP'ler |
| `FCS_NO_OPEN=1` | `--no-open` | Başlarken tarayıcıyı açma |
| `FCS_BROWSER_PATH` | | PDF/PNG çıktısı için Edge/Chrome yolu |

## Gereksinimler

- Windows 10/11 veya Windows Server
- PDF/PNG çıktısı için Microsoft Edge
- İnternet bağlantısı gerekmez

## Not

Bu depo uygulamanın derlenmiş halini içerir; içinde kullanıcı hesabı, proje verisi veya yedek bulunmaz. Uygulama ilk çalıştırmada boş başlar.
