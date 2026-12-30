package in.njuregroup.vallam;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import org.json.JSONObject;

/**
 * Vallam on an Android phone. It shows the same screens as the web, either from the company's own address or
 * from the sample company that travels inside the app and works with no connection. This class adds what a
 * web page can't do in here: sharing and saving files, printing, choosing files, and the Back button.
 */
public class MainActivity extends Activity {
    /** A made-up address that never leaves the phone: requests to it are answered from the app's own files. */
    static final String HOST = "appassets.androidplatform.net", HERE = "https://" + HOST;
    static final String START = HERE + "/app/start.html", SAMPLE = HERE + "/sample/index.html";
    private static final int PICK = 1, SAVE = 2;

    private WebView web;
    private FrameLayout frame;
    private SharedPreferences prefs;
    private ValueCallback<Uri[]> picking;
    private File saving;
    private boolean checking;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("vallam", MODE_PRIVATE);
        frame = new FrameLayout(this);
        setContentView(frame);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
                @Override public WindowInsets onApplyWindowInsets(View v, WindowInsets in) {
                    Insets b = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                    v.setPadding(b.left, b.top, b.right, b.bottom);
                    return WindowInsets.CONSUMED;
                }
            });
        }
        bars((getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES);
        makeWeb();
        go();
    }

    private void makeWeb() {
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.addJavascriptInterface(new Bridge(), "VallamApp");
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
                if (picking != null) picking.onReceiveValue(null);
                picking = done;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                try { startActivityForResult(i, PICK); } catch (ActivityNotFoundException none) { picking = null; done.onReceiveValue(null); say("No app on this phone can choose files."); }
                return true;
            }
        });
        frame.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    /** Opens whatever was open last time: the company, the sample, or the first screen. */
    private void go() {
        String a = prefs.getString("address", "");
        web.loadUrl(!a.isEmpty() ? a + "/" : prefs.getBoolean("sample", false) ? SAMPLE : START);
    }

    static String origin(Uri u) {
        if (u == null || u.getHost() == null || u.getScheme() == null) return "";
        int port = u.getPort();
        return u.getScheme().toLowerCase(Locale.ROOT) + "://" + u.getHost().toLowerCase(Locale.ROOT) + (port > 0 && port != 443 ? ":" + port : "");
    }
    private boolean ours(Uri u) { String o = origin(u); return o.equals(HERE) || (!o.isEmpty() && o.equals(prefs.getString("address", ""))); }
    private boolean at(String page) { String u = web.getUrl(); return u != null && (u.equals(page) || u.startsWith(page + "#")); }
    private void say(String t) { Toast.makeText(this, t, Toast.LENGTH_LONG).show(); }

    /** Colours the top and bottom of the phone to match the screens. */
    private void bars(boolean dark) {
        int c = dark ? 0xFF0F2529 : 0xFFFFFFFF;
        frame.setBackgroundColor(c);
        if (Build.VERSION.SDK_INT < 35) { getWindow().setStatusBarColor(c); getWindow().setNavigationBarColor(c); }
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController w = getWindow().getInsetsController();
            int both = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (w != null) w.setSystemBarsAppearance(dark ? 0 : both, both);
        } else {
            frame.setSystemUiVisibility(dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
    }

    // ---- pages -----------------------------------------------------------------------------------------
    private class Pages extends WebViewClient {
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (HOST.equals(u.getHost())) return asset(u.getPath());
            return ours(u) ? null : answer(403, "Not allowed", "text/plain", new ByteArrayInputStream(new byte[0]));
        }
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (ours(u)) return false;
            String s = String.valueOf(u.getScheme()).toLowerCase(Locale.ROOT);
            if (s.equals("https") || s.equals("mailto") || s.equals("tel") || s.equals("upi") || s.equals("otpauth")) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (ActivityNotFoundException none) { say("No app on this phone opens that."); }
            }
            return true;
        }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame() && !HOST.equals(r.getUrl().getHost())) v.loadUrl(START + "#offline");
        }
        @Override public void onPageFinished(WebView v, String url) { if (at(START)) v.clearHistory(); }
        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            frame.removeView(v); v.destroy(); makeWeb(); go();
            return true;
        }
    }

    static WebResourceResponse answer(int code, String why, String type, InputStream body) {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-cache");
        h.put("X-Content-Type-Options", "nosniff");
        return new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null, code, why, h, body);
    }
    static String kind(String p) {
        return p.endsWith(".html") ? "text/html" : p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : p.endsWith(".svg") ? "image/svg+xml" : p.endsWith(".png") ? "image/png" : p.endsWith(".woff2") ? "font/woff2" : p.endsWith(".wasm") ? "application/wasm" : "text/plain";
    }
    private WebResourceResponse asset(String path) {
        try {
            if (path == null || path.contains("..")) throw new IOException("no");
            return answer(200, "OK", kind(path), getAssets().open(path.substring(1)));
        } catch (IOException none) { return answer(404, "Not found", "text/plain", new ByteArrayInputStream(new byte[0])); }
    }

    // ---- what the screens can ask for ----------------------------------------------------------------------
    private class Bridge {
        @JavascriptInterface public void bars(final boolean dark) { runOnUiThread(new Runnable() { @Override public void run() { MainActivity.this.bars(dark); } }); }
        @JavascriptInterface public void print(final String title) {
            runOnUiThread(new Runnable() { @Override public void run() {
                PrintManager m = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                String t = title == null || title.isEmpty() ? "Vallam" : title;
                if (m != null) m.print(t, web.createPrintDocumentAdapter(t), new PrintAttributes.Builder().build()); else say("This phone can’t print.");
            } });
        }
        @JavascriptInterface public void save(String name, String type, String base64) {
            final File f = new File(Files.folder(MainActivity.this), clean(name));
            try {
                byte[] b = Base64.decode(base64, Base64.DEFAULT);
                sweep();
                try (OutputStream o = new FileOutputStream(f)) { o.write(b); }
            } catch (IOException | IllegalArgumentException e) { runOnUiThread(new Runnable() { @Override public void run() { say("The file couldn’t be saved. Is the phone full?"); } }); return; }
            runOnUiThread(new Runnable() { @Override public void run() { offer(f); } });
        }
        /** Back to the first screen, to connect somewhere else. */
        @JavascriptInterface public void home() {
            runOnUiThread(new Runnable() { @Override public void run() { prefs.edit().clear().apply(); web.loadUrl(START); } });
        }
        @JavascriptInterface public void sample() {
            runOnUiThread(new Runnable() { @Override public void run() { if (!at(START)) return; prefs.edit().clear().putBoolean("sample", true).apply(); web.loadUrl(SAMPLE); } });
        }
        @JavascriptInterface public void open(final String address) {
            runOnUiThread(new Runnable() { @Override public void run() { if (at(START)) connect(address); } });
        }
        @JavascriptInterface public String version() { return "1.0"; }
    }

    static String clean(String name) {
        String n = String.valueOf(name).replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "-").replaceAll("^\\.+", "").trim();
        return n.isEmpty() ? "vallam-file" : n.length() > 120 ? n.substring(n.length() - 120) : n;
    }
    /** Files handed over earlier go after a day. */
    private void sweep() {
        File[] all = Files.folder(this).listFiles();
        if (all != null) for (File f : all) if (f.lastModified() < System.currentTimeMillis() - 86400000L) f.delete();
    }
    private void offer(final File f) {
        if (isFinishing()) return;
        new AlertDialog.Builder(this).setTitle(f.getName()).setItems(new CharSequence[] { "Share, for example on WhatsApp", "Open", "Save on this phone" }, new DialogInterface.OnClickListener() {
            @Override public void onClick(DialogInterface d, int which) {
                String type = Files.type(f.getName());
                Uri u = Files.uri(f);
                try {
                    if (which == 0) {
                        Intent i = new Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, u).putExtra(Intent.EXTRA_SUBJECT, f.getName()).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        i.setClipData(ClipData.newRawUri(f.getName(), u));
                        startActivity(Intent.createChooser(i, null));
                    } else if (which == 1) {
                        startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(u, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                    } else {
                        saving = f;
                        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_TITLE, f.getName()), SAVE);
                    }
                } catch (ActivityNotFoundException none) { say("No app on this phone can do that. Try Share."); }
            }
        }).show();
    }

    /** Asks the address whether Vallam answers there, and only then keeps it. */
    private void connect(String typed) {
        if (checking) return;
        String t = String.valueOf(typed).trim();
        if (!t.contains("://")) t = "https://" + t;
        final String o = origin(Uri.parse(t));
        if (!o.startsWith("https://") || o.equals(HERE)) { tell("The address has to start with https://"); return; }
        checking = true;
        new Thread(new Runnable() { @Override public void run() {
            String bad = "Vallam doesn’t answer at that address. Check it with whoever set it up.";
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(o + "/api/auth/status").openConnection();
                c.setConnectTimeout(15000); c.setReadTimeout(15000); c.setInstanceFollowRedirects(false); c.setRequestMethod("POST"); c.setDoOutput(true); c.setRequestProperty("Content-Type", "application/json");
                try (OutputStream s = c.getOutputStream()) { s.write("{}".getBytes(StandardCharsets.UTF_8)); }
                if (c.getResponseCode() == 200) {
                    byte[] b = new byte[4000]; int n = 0, k;
                    try (InputStream in = c.getInputStream()) { while (n < b.length && (k = in.read(b, n, b.length - n)) > 0) n += k; }
                    if (new JSONObject(new String(b, 0, n, StandardCharsets.UTF_8)).has("signup")) bad = null;
                }
            } catch (java.net.UnknownHostException e) { bad = "There is nothing at that address, or the phone has no internet."; }
            catch (Exception e) { /* the first message fits */ }
            finally { if (c != null) c.disconnect(); }
            final String say = bad;
            runOnUiThread(new Runnable() { @Override public void run() {
                checking = false;
                if (say != null) { tell(say); return; }
                prefs.edit().clear().putString("address", o).apply();
                web.loadUrl(o + "/");
            } });
        } }).start();
    }
    private void tell(String t) { web.evaluateJavascript("window.vallamSays&&vallamSays(" + JSONObject.quote(t) + ")", null); }

    // ---- coming back from other apps -------------------------------------------------------------------------
    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (code == PICK) {
            ValueCallback<Uri[]> p = picking; picking = null;
            if (p != null) p.onReceiveValue(result == RESULT_OK && data != null && data.getData() != null ? new Uri[] { data.getData() } : null);
        } else if (code == SAVE) {
            File f = saving; saving = null;
            if (f == null || result != RESULT_OK || data == null || data.getData() == null) return;
            try (InputStream in = new FileInputStream(f); OutputStream o = getContentResolver().openOutputStream(data.getData())) {
                byte[] b = new byte[65536]; int n;
                while ((n = in.read(b)) > 0) o.write(b, 0, n);
                say("Saved");
            } catch (Exception e) { say("The file couldn’t be saved there."); }
        } else super.onActivityResult(code, result, data);
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("!!(window.vallamBack&&vallamBack())", new ValueCallback<String>() {
            @Override public void onReceiveValue(String done) {
                if ("true".equals(done)) return;
                if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
            }
        });
    }
    @Override protected void onPause() { super.onPause(); web.onPause(); CookieManager.getInstance().flush(); }
    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onDestroy() { if (picking != null) picking.onReceiveValue(null); picking = null; frame.removeAllViews(); web.destroy(); super.onDestroy(); }
}
