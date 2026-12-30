package id.kontinu.kasir;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.URLUtil;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Pembungkus kasir Kontinu untuk tablet. Halaman web yang sama, ditambah objek JavaScript
 * window.KontinuPrinter untuk mencetak ke printer LAN:
 *   kirim  {"id":"1","ip":"192.168.1.50","port":9100,"data":"<base64 ESC/POS>"}
 *   balasan {"id":"1","ok":true} atau {"id":"1","ok":false,"error":"..."}
 * Berhasil berarti byte sampai ke printer, bukan jaminan kertas keluar.
 */
public class MainActivity extends Activity {
    private static final int PICK_FILE = 1;
    private WebView web;
    private ValueCallback<Uri[]> picking;
    /** Foto yang sedang diambil kamera untuk isian file. */
    private File photo;
    // Satu antrean supaya tiket ke printer yang sama tidak bertumpuk.
    private final ExecutorService printing = Executors.newSingleThreadExecutor();

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        FrameLayout root = new FrameLayout(this);
        web = new WebView(this);
        root.addView(web);
        // Android 15 menggambar sampai ke belakang bilah sistem; beri jarak sendiri.
        root.setOnApplyWindowInsetsListener((View view, WindowInsets insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(root);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        CookieManager.getInstance().setAcceptCookie(true);

        Uri base = Uri.parse(BuildConfig.BASE_URL);
        web.setWebChromeClient(new WebChromeClient() {
            // Tanpa ini tombol pilih file (logo struk, foto setoran, impor Excel) tidak berbuat apa-apa.
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (picking != null) picking.onReceiveValue(null);
                picking = callback;
                photo = null;
                if (params.isCaptureEnabled() && openCamera()) return true;
                try {
                    startActivityForResult(params.createIntent(), PICK_FILE);
                } catch (ActivityNotFoundException e) {
                    picking = null;
                    return false;
                }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                boolean own = base.getScheme().equals(url.getScheme()) && base.getEncodedAuthority().equals(url.getEncodedAuthority());
                if (own) return false;
                openOutside(url);
                return true;
            }
        });

        web.setDownloadListener((url, userAgent, disposition, mime, length) -> download(Uri.parse(url), userAgent, disposition, mime, base));

        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // Hanya halaman Kontinu yang mendapat window.KontinuPrinter.
            String origin = base.getScheme() + "://" + base.getEncodedAuthority();
            WebViewCompat.addWebMessageListener(web, "KontinuPrinter", Collections.singleton(origin),
                    (view, message, sourceOrigin, isMainFrame, reply) -> {
                        if (isMainFrame) print(message.getData(), reply);
                    });
        } else {
            Toast.makeText(this, "Perbarui Android System WebView untuk cetak printer LAN.", Toast.LENGTH_LONG).show();
        }

        if (state == null || web.restoreState(state) == null) web.loadUrl(BuildConfig.BASE_URL + "/kasir");
    }

    private void print(String message, JavaScriptReplyProxy reply) {
        printing.execute(() -> {
            String id = "";
            String error = null;
            try {
                JSONObject job = new JSONObject(message);
                id = job.getString("id");
                String ip = job.getString("ip");
                int port = job.optInt("port", 9100);
                if (!PrinterSender.allowed(ip, port)) error = "Alamat printer harus IP jaringan lokal.";
                else PrinterSender.send(ip, port, Base64.decode(job.getString("data"), Base64.DEFAULT));
            } catch (Exception e) {
                error = "Printer tidak menjawab.";
            }
            JSONObject result = new JSONObject();
            try {
                result.put("id", id).put("ok", error == null);
                if (error != null) result.put("error", error);
            } catch (JSONException e) {
                return;
            }
            runOnUiThread(() -> reply.postMessage(result.toString()));
        });
    }

    /** Tautan luar, termasuk rawbt: sebagai cadangan cetak, dibuka aplikasi lain. */
    private void openOutside(Uri url) {
        try {
            Intent intent = "intent".equals(url.getScheme())
                    ? Intent.parseUri(url.toString(), Intent.URI_INTENT_SCHEME)
                    : new Intent(Intent.ACTION_VIEW, url);
            // Tautan tidak boleh memilih komponen aplikasi secara langsung.
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            intent.setComponent(null);
            intent.setSelector(null);
            startActivity(intent);
        } catch (ActivityNotFoundException | java.net.URISyntaxException e) {
            Toast.makeText(this, "Tidak ada aplikasi untuk membuka tautan ini.", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK_FILE || picking == null) return;
        Uri[] chosen;
        if (photo == null) chosen = WebChromeClient.FileChooserParams.parseResult(result, data);
        else chosen = result == RESULT_OK && photo.length() > 0 ? new Uri[] {photoUri(photo)} : null;
        picking.onReceiveValue(chosen);
        picking = null;
        photo = null;
    }

    private Uri photoUri(File file) {
        return FileProvider.getUriForFile(this, getPackageName() + ".foto", file);
    }

    /** Langsung buka kamera (foto setoran). false bila tidak ada aplikasi kamera. */
    private boolean openCamera() {
        File folder = new File(getCacheDir(), "foto");
        if (!folder.isDirectory() && !folder.mkdirs()) return false;
        photo = new File(folder, "foto.jpg");
        if (photo.exists() && !photo.delete()) return false;
        Uri target = photoUri(photo);
        Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, target);
        camera.setClipData(ClipData.newRawUri("foto", target));
        camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivityForResult(camera, PICK_FILE);
            return true;
        } catch (ActivityNotFoundException e) {
            photo = null;
            return false;
        }
    }

    /** Unduhan Excel dari back office, memakai sesi masuk yang sama. Hanya dari server Kontinu. */
    private void download(Uri url, String userAgent, String disposition, String mime, Uri base) {
        if (!base.getScheme().equals(url.getScheme()) || !base.getEncodedAuthority().equals(url.getEncodedAuthority())) {
            openOutside(url);
            return;
        }
        Matcher match = Pattern.compile("filename=\"([^\"]+)\"").matcher(disposition == null ? "" : disposition);
        String name = match.find() ? match.group(1) : URLUtil.guessFileName(url.toString(), disposition, mime);
        name = name.replaceAll("[^A-Za-z0-9._ -]", "_");
        DownloadManager.Request request = new DownloadManager.Request(url);
        String cookie = CookieManager.getInstance().getCookie(url.toString());
        if (cookie != null) request.addRequestHeader("Cookie", cookie);
        request.addRequestHeader("User-Agent", userAgent);
        request.setMimeType(mime);
        request.setTitle(name);
        request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        // Android 9 ke bawah butuh izin penyimpanan untuk folder Unduhan; pakai folder aplikasi saja.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
        else request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name);
        getSystemService(DownloadManager.class).enqueue(request);
        Toast.makeText(this, "Mengunduh " + name, Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        printing.shutdown();
        web.destroy();
        super.onDestroy();
    }
}
