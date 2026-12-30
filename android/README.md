# Kontinu Kasir (Android)

Aplikasi tablet untuk outlet **Mode Lengkap**: menampilkan kasir Kontinu dan mencetak ke printer LAN.

Build debug (butuh JDK 17 dan Android SDK 35; isi `local.properties` dengan `sdk.dir=...`):

    ./gradlew assembleDebug

APK ada di `app/build/outputs/apk/debug/`. Server dev: tambahkan `-PkontinuUrl=http://localhost:3000`, lalu `adb reverse tcp:3000 tcp:3000`.

Printer tiruan untuk uji: `node android/printer-tiruan.mjs`.
