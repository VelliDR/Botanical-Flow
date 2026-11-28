# 🥝 Kiwidoro 🍓

**Kiwidoro**, zaman yönetimini katı bir Pomodoro zamanlayıcısı olmaktan çıkarıp Flowtime / Ultradian ritim temelli, **Stüdyo Chibi meyve sepeti** ve **pazar ekonomisi** ile zenginleştirilmiş bir **Offline-First PWA (Progresif Web Uygulaması)**'dır.

Masaüstü ve mobil (özellikle iOS/WebKit) cihazlarda düşük pil tüketimi, sıfır harici runtime bağımlılığı ve OLED karanlık arayüzle çalışacak şekilde **TypeScript + Vite** altyapısıyla tasarlanmıştır.

## ✨ Özellikler

*   **Esnek Kredi Sistemi (Flowtime):** Çalıştığınız süre boyunca mola kredisi biriktirir, dilediğiniz zaman molaya çıkabilirsiniz (75 dakika kredi tavanı).
*   **İki Odak Modu:**
    *   🥝 **Kivi Modu (3:1):** 3 dakika odak = 1 dakika mola kredisi.
    *   🍓 **Çilek Modu (2:1):** 2 dakika odak = 1 dakika mola kredisi.
*   **10 Çeşit Stüdyo Chibi Meyve & Ansiklopedi:**
    *   Her meyvenin verimli odak alışkanlıklarına bağlı **kazanma** ve düzensiz alışkanlıklara bağlı **kaybetme/çürüme** kuralları vardır.
    *   İlk kez keşfedilen meyveler **Ansiklopedi**'de kalıcı olarak saklanır; taze hasatlar **Meyve Sepeti**'ne girer.
*   **Meyve Sepeti, Kombo Tarifler & Pazar Yeri:**
    *   Sepetteki meyveleri tek tek satabilir veya **4 özel Kombo Sepet Tarifi** ile **×1.35 – ×2.20** çarpanlı **Tohum Altını (🪙)** kazanabilirsiniz.
    *   Pazar yerinden **Soğutucu Kalkanı** (çürüme/kayıp koruyucu), **Altın Gübre** (+%30 satış değeri), **Sepet Genişletme** (`6 → 8 → 10 → 12`) ve **OLED Kapsül Temaları** satın alabilirsiniz.
    *   **Mola Kredisi Satın Alma (`+5 dk / 40 🪙`):** Yalnızca **mola (`BREAK`)** durumundayken satın alınabilir. **Odaklanırken (`WORKING`) Pazar ve satış işlemleri hem arayüzde hem çekirdek durum makinesinde tamamen kilitlidir.**
*   **Kanonik Rozetler & 30 Günlük Isı Haritası:** Eski 12 kanonik rozet ek sekmede korunur; son 30 günlük çalışma yoğunluğunuz ısı haritasında izlenir.
*   **AMOLED Ultra Pil Ambiyans (AOD) & Wake Lock Kontrolü:** Tam ekran siyah Ambiyans modu düşük parlaklık, yanma korumalı piksel kaydırma ve dakika bazlı (60× daha az uyandırma) güncellemeyle çalışır; isteğe bağlı saniye görünümü ve Ekranı Açık Tut (`Wake Lock`) anahtarı sunulur.
*   **Çevrimdışı PWA & JSON Yedekleme (v2):** Workbox Service Worker ile çevrimdışı çalışır; oturumlar (IndexedDB), rozetler ve sepet/pazar durumu tek tıkla JSON olarak dışa aktarılıp geri yüklenebilir (eski v1 yedeklerle geriye dönük uyumludur).

## 🧺 10 Stüdyo Chibi Meyve Kuralları

| Meyve | Nadirlik | Taban Değer | Kazanma Koşulu | Kaybetme / Çürüme Koşulu |
| :--- | :--- | :---: | :--- | :--- |
| **Chibi Kivi** | Yaygın | 10 🪙 | Kivi (3:1) modunda 25+ dk kesintisiz odak | -2 dk mola borcu veya 5 dk dolmadan seansı kesme |
| **Chibi Çilek** | Yaygın | 12 🪙 | Çilek (2:1) modunda 25+ dk kesintisiz odak | Üst üste 2 molada borca girme |
| **Chibi Limon** | Nadir | 22 🪙 | 06:00–09:30 arası biten 30+ dk sabah odağı | 48 saat gündüz/sabah odağı yapmama |
| **Chibi Yaban Mersini** | Nadir | 26 🪙 | 22:00–05:00 penceresinde net 45+ dk gece odağı | 90+ dk gece seansını molasız zorlama veya -5 dk borç |
| **Chibi Şeftali** | Nadir | 28 🪙 | 25+ dk çalışma sonrası molayı borçsuz bitirme | Mola süresi aşılıp borca düşüldüğü an |
| **Chibi Mandalina** | Nadir | 32 🪙 | Aynı gün en az 3 geçerli (20+ dk) seans *(günde max 1)* | 10 dk dolmadan bir odak seansını yarım bırakma |
| **Chibi Ananas** | Destansı | 55 🪙 | 75–95 dk Ultradian blok tamamlayıp molaya çıkma | 110+ dk molasız aşırı çalışma veya 72 saat pasiflik |
| **Chibi Üzüm** | Destansı | 65 🪙 | 5 gün üst üste geçerli (20+ dk) seans *(günde max 1)* | Günlük seri bozulduğunda sepetteki salkımların yarısı kurur |
| **Chibi Karpuz** | Destansı | 75 🪙 | Tek günde 4 saat veya hafta sonu 2 saat *(günde max 1)* | Sepette 5 gün satılmadan bekletilme |
| **Chibi Ejder Meyvesi** | Efsanevi | 140 🪙 | 75 dk doğal kredi tavanı + 3 mükemmel döngü *(günde max 1)* | -15 dk ağır mola borcu veya 7 gün tam pasiflik |

### 🎁 Kombo Sepet Tarifleri
*   ☀️ **Sabah Esintisi Sepeti** (`Kivi + Limon + Mandalina`) → **×1.35**
*   🌙 **Gece Bahçesi Sepeti** (`Çilek + Yaban Mersini + Ananas`) → **×1.45**
*   ⚖️ **Denge Sepeti** (`Kivi + Çilek + Şeftali + Üzüm`) → **×1.50**
*   👑 **10'lu Büyük Hasat Sepeti** (10 meyvenin tamamı) → **×2.20**

## 🛠️ Teknolojiler

*   **Dil & Derleyici:** TypeScript (`strict`, `noUncheckedIndexedAccess`)
*   **Paketleyici & PWA:** Vite + `vite-plugin-pwa` (Workbox `generateSW`, optimize WebP/PNG varlıklar)
*   **Test:** Vitest + JSDOM + `fake-indexeddb`
*   **CI/CD:** GitHub Actions → GitHub Pages
*   **Depolama:** IndexedDB, LocalStorage (JSON v2 yedekleme / geri yükleme)

## 🚀 Kurulum & Çalıştırma

```bash
# Bağımlılıkları yükleyin
npm install

# Geliştirme sunucusunu başlatın
npm run dev

# Tip kontrolü ve tüm testleri çalıştırın
npm run typecheck
npm test

# Üretim derlemesi alın (dist/)
npm run build
npm run preview
```

## 🌐 GitHub Actions ile Yayınlama

Depodaki [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) iş akışı `master` veya `main` dalına yapılan her `push` ve `pull_request` işleminde:

1. `npm run typecheck` ve `npm test` adımlarını çalıştırır.
2. `push` / `workflow_dispatch` olaylarında `actions/configure-pages@v5` ile taban yolunu (`VITE_BASE_PATH`) belirleyip `npm run build` ile `dist/` çıktısını üretir.
3. Üretilen statik PWA uygulamasını GitHub Pages ortamına yayınlar.

İlk yayın öncesinde GitHub deposunda **Settings → Pages → Build and deployment → Source** ayarını **GitHub Actions** olarak seçmeniz yeterlidir.

## 📄 Mimari

*   [`src/core/accrual.ts`](src/core/accrual.ts): Kivi / Çilek kredi kazanım oranları ve matematiksel hesaplamalar.
*   [`src/core/store.ts`](src/core/store.ts): Epoch tabanlı (`Date.now()`) reaktif durum makinesi, borç katmanları, tükenmişlik uyarısı ve satın alınan mola kredisi koruması.
*   [`src/core/fruits.ts`](src/core/fruits.ts): 10 Stüdyo Chibi meyve tanımı, kazanma/kaybetme kuralları ve idempotent pasiflik çürümesi motoru.
*   [`src/core/market.ts`](src/core/market.ts): Meyve sepeti, kombo tarifler, pazar kilitleri, kalkan/gübre/tema ve mola kredisi satışı.
*   [`src/core/badges.ts`](src/core/badges.ts): 12 kanonik rozet değerlendirme motoru.
*   [`src/core/storage.ts`](src/core/storage.ts): IndexedDB oturum kalıcılığı ve v1/v2 JSON yedekleme doğrulaması.
*   [`src/hardware/hardware.ts`](src/hardware/hardware.ts): Web Audio API, Screen Wake Lock ve titreşim / görsel dokunsal geri bildirim.
*   [`src/ui/app.ts`](src/ui/app.ts): DOM önbellekli arayüz senkronizasyonu, Ambient HUD ve 4 sekmeli Hasat & Pazar vitrini.

---
*Kiwidoro ile her dakika, ektiğiniz bir tohumdur.* 🌱
