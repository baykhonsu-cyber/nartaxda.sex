# NƏRDAX – Uzun nərd

## Qovluqlar
- `engine.js`, `ai.js` – qayda mühərriki və offline süni intellekt (server və tətbiq EYNİ kodu işlədir)
- `server/` – oyun serveri (rəqib axtarışı, otaqlar, dəvətlər, çat, bloklama, reytinq, yenidən qoşulma)
- `client/www/` – tətbiqin interfeysi (HTML/CSS/JS), `client/build.js` mühərriki ona yığır
- `firestore.rules` – Firestore təhlükəsizlik qaydaları (müştəri heç nə yaza bilmir)

## Testlər
```
npm install
npm test                    # mühərrik + AI + server
node client/test_ui.js      # real brauzerdə (Playwright/Chromium) UI testi
node client/test_voice_ui.js  # real WebRTC səs testi (saxta mikrofonla, iki brauzer)
node client/test_friends_ui.js # dostluq: axtarış, təklif, qəbul, oyun dəvəti, səsli zəng
node client/test_splash.js    # giriş efekti
```

## Lokal işə salmaq
```
npm run dev                 # server, test girişi ilə (DEV_AUTH=1)
node client/build.js        # engine.bundle.js yaradır
# client/www/index.html faylını brauzerdə aç (server ünvanı: client/www/config.js)
```

## Android (APK / AAB) – Capacitor ilə
```
cd client
npm init -y && npm i @capacitor/core @capacitor/cli @capacitor/android
npx cap init NERDAX com.nerdax.game --web-dir=www
npx cap add android
npx cap sync android
npx cap open android        # Android Studio: Build > Generate Signed Bundle (AAB) / APK
```
`client/www/config.js` içində `server` ünvanını (wss://...) və `firebase` quraşdırmasını yaz.
Google ilə giriş WebView-da popup ilə işləməyə bilər; Android-də `@capacitor-firebase/authentication` plaginindən
istifadə et və onun verdiyi ID token-i `getToken()` funksiyasında qaytar.

## Dostluq sistemi
- İstifadəçi adı ilə axtarış (prefiks), dostluq təklifi, qəbul/rədd/ləğv, dostluğu bitirmək. Qarşılıqlı təklif avtomatik dostluq yaradır.
- Dostların statusu (onlayn / oyunda / oflayn) real vaxtda yenilənir.
- Oyuna və səsli zəngə YALNIZ qəbul edilmiş dostlar dəvət oluna bilər. Bloklama dostluğu da silir.
- Firestore: `users.nameLower` sahəsi üzərində prefiks axtarışı (avtomatik tək-sahə indeks kifayətdir). Qeyd: istifadəçi adları unikal deyil, axtarış nəticəsində bayraq və reytinq fərqləndirir.

## Səsli danışıq
- Audio birbaşa oyunçular arasında (WebRTC P2P) axır, server yalnız siqnalizasiya edir.
- Zəif şəbəkə və NAT üçün **TURN server mütləq lazımdır** (coturn): `TURN_URLS` və `TURN_SECRET` mühit dəyişənləri ilə verilir,
  server hər oyunçuya müvəqqəti (1 saat) etibarnamə yaradır. Bunsuz səs yalnız eyni şəbəkədə və ya sadə NAT-da işləyir.
- Android: `AndroidManifest.xml`-ə `RECORD_AUDIO` və `MODIFY_AUDIO_SETTINGS` icazələrini əlavə et. Capacitor mikrofon sorğusunu özü idarə edir.
- Mikrofon yalnız istifadəçi razılıq verib danışığa qoşulandan sonra açılır; istənilən vaxt söndürmək və ya tərk etmək olar.
- 4 nəfərə qədər özəl səsli otaq (mesh). Daha çox nəfər üçün SFU (məsələn LiveKit) lazım olacaq.

## İstehsal serveri
```
GOOGLE_APPLICATION_CREDENTIALS=key.json node server/index.js
```
Cloud Run və ya WebSocket dəstəkləyən istənilən VPS uyğundur. `/health` yoxlama ünvanıdır.

## Hazırdır / hələ yoxdur
Hazır və testlənib: qaydalar, AI, server məntiqi, səsli danışıq (real WebRTC), interfeys (oflayn və onlayn, saxta WebSocket körpüsü ilə real Hub-a qarşı).
Real Firebase və real WebSocket ilə sınanmayıb (quraşdırma lazımdır).
Hələ yoxdur: günlük/həftəlik reytinq cədvəli, turnirlər, nailiyyətlər, dostlar siyahısı ekranı.
