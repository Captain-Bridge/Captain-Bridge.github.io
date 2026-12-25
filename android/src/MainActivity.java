package top.uesc.marathon;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Insets;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.*;
import android.widget.*;
import android.window.OnBackInvokedDispatcher;
import java.io.IOException;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String SITE = "marathon.uesc.top";
    private static final String HOME = "https://" + SITE + "/";
    private static final String LOCAL = "appassets.androidplatform.net";
    private static final int INK = 0xff0a091b, LIME = 0xffcaff00, CYAN = 0xffa5f9ff;
    private FrameLayout pages;
    private LinearLayout toolbar;
    private TextView toggle, refresh;
    private ProgressBar progress;
    private WebView web, reader;
    private View video;
    private WebChromeClient.CustomViewCallback videoCallback;
    private String failed;
    private boolean offline;
    private int readerReturnIndex = -1;
    private OfflineStore archive;
    private Library library;
    private static final ExecutorService downloads = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable refreshArchive = this::checkArchive;
    private boolean started, checking;
    private volatile boolean refreshing;
    private final ConnectivityManager.NetworkCallback connectivity = new ConnectivityManager.NetworkCallback() {
        @Override public void onAvailable(Network network) { main.post(refreshArchive); }
    };

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        archive = new OfflineStore(getFilesDir(), () -> getAssets().open("index.json"));
        library = Library.get(this);
        LibraryJob.schedule(this);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(INK);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        pages = new FrameLayout(this);
        root.addView(pages, new LinearLayout.LayoutParams(-1, 0, 1));
        web = makeWebView(false);
        pages.addView(web);
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setProgressTintList(ColorStateList.valueOf(LIME));
        pages.addView(progress, new FrameLayout.LayoutParams(-1, dp(3), Gravity.TOP));
        toolbar = new LinearLayout(this);
        toolbar.setBackgroundColor(0xff17152e);
        toolbar.setPadding(0, dp(1), 0, 0);
        root.addView(toolbar, new LinearLayout.LayoutParams(-1, dp(51)));
        button("返回", R.drawable.back, v -> back());
        button("首页", R.drawable.home, v -> visit(HOME));
        toggle = button("离线速查", R.drawable.archive, v -> {
            if (!offline) showReader();
            else if (failed != null) visit(failed);
            else switchPage(false);
        });
        toggle.setTextColor(LIME);
        refresh = button("刷新", R.drawable.refresh, v -> refreshPage());
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        String url = state != null ? state.getString("url", HOME) : HOME;
        visit(onHost(Uri.parse(url), SITE) ? url : HOME);
        if (state != null && state.getBoolean("offline")) showReader();
    }

    private TextView button(String text, int icon, View.OnClickListener action) {
        Button b = new Button(this, null, android.R.attr.borderlessButtonStyle);
        b.setText(text);
        b.setTextSize(12);
        b.setGravity(Gravity.CENTER);
        b.setMinimumWidth(0);
        b.setPadding(0, dp(6), 0, dp(3));
        b.setSingleLine();
        b.setTextColor(CYAN);
        b.setCompoundDrawablesWithIntrinsicBounds(0, icon, 0, 0);
        b.setOnClickListener(action);
        toolbar.addView(b, new LinearLayout.LayoutParams(0, -1, 1));
        return b;
    }

    private static boolean onHost(Uri uri, String host) {
        return "https".equals(uri.getScheme()) && host.equals(uri.getEncodedAuthority());
    }

    private void external(Uri uri) {
        if (!"https".equals(uri.getScheme()) && !"http".equals(uri.getScheme())) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException e) {
            toast("设备上没有可用的浏览器");
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView makeWebView(boolean local) {
        WebView view = new WebView(this);
        view.setBackgroundColor(INK);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(settings.getUserAgentString() + " UESCArchive/1.2.0");
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, false);
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!request.isForMainFrame()) return local;
                if (onHost(uri, SITE)) {
                    if ("/offline/".equals(uri.getPath()) || "/en/offline/".equals(uri.getPath())) {
                        showReader();
                        return true;
                    }
                    if (!local) return false;
                    readerReturnIndex = web.copyBackForwardList().getCurrentIndex() + 1;
                    visit(uri.toString());
                } else if (local && onHost(uri, LOCAL)) {
                    return false;
                } else if (request.hasGesture()) external(uri);
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                if (local) return asset(request.getUrl());
                return onHost(request.getUrl(), SITE) ? library.handle(request,refreshing) : null;
            }
            @Override public void onPageFinished(WebView v, String url) {
                if (!local && refreshing) {
                    finishRefresh();
                    // A page from an older deployment may not strip the one-use parameter.
                    if (onHost(Uri.parse(url), SITE) && url.contains("_uesc_refresh=")) {
                        v.evaluateJavascript("(() => {const u = new URL(location.href);"
                                + "if (!u.searchParams.has('_uesc_refresh')) return;"
                                + "u.searchParams.delete('_uesc_refresh');"
                                + "history.replaceState(history.state, '', u.href)})()", null);
                    }
                }
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError error) {
                if (!local && r.isForMainFrame()) fallback(r);
            }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse response) {
                if (!local && r.isForMainFrame()) fallback(r);
            }
        });
        if (!local) {
            view.setDownloadListener((url, ua, disposition, type, size) -> external(Uri.parse(url)));
            view.setWebChromeClient(new WebChromeClient() {
                @Override public void onProgressChanged(WebView v, int value) {
                    progress.setProgress(value);
                    progress.setVisibility(value < 100 && !offline ? View.VISIBLE : View.GONE);
                }
                @Override public void onShowCustomView(View custom, CustomViewCallback cb) {
                    if (video != null || offline) { cb.onCustomViewHidden(); return; }
                    video = custom;
                    videoCallback = cb;
                    pages.addView(custom);
                    toolbar.setVisibility(View.GONE);
                }
                @Override public void onHideCustomView() { closeVideo(); }
            });
        }
        return view;
    }

    // Never forward a missing or unrecognized offline resource to the network.
    private WebResourceResponse asset(Uri uri) {
        String path = uri.getEncodedPath();
        if (onHost(uri, LOCAL) && path != null) {
            String mime = null;
            switch (path) {
                case "/index.html": mime = "text/html"; break;
                case "/reader.css": mime = "text/css"; break;
                case "/reader.js": mime = "application/javascript"; break;
                case "/index.json": mime = "application/json"; break;
                case "/maratype.otf": mime = "font/otf"; break;
            }
            if (mime != null) try {
                return new WebResourceResponse(mime, "UTF-8", 200, "OK",
                        Collections.singletonMap("Cache-Control", "no-store"),
                        path.equals("/index.json") ? archive.open() : getAssets().open(path.substring(1)));
            } catch (IOException ignored) { }
        }
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, null);
    }

    private void switchPage(boolean local) {
        offline = local;
        web.setVisibility(local ? View.GONE : View.VISIBLE);
        if (reader != null) reader.setVisibility(local ? View.VISIBLE : View.GONE);
        if (local) {
            web.onPause();
            progress.setVisibility(View.GONE);
        } else web.onResume();
        toggle.setText(local ? "在线浏览" : "离线速查");
        refresh.setText(local ? "联网重试" : "刷新");
    }

    private void showReader() {
        readerReturnIndex = -1;
        if (reader == null) {
            reader = makeWebView(true);
            pages.addView(reader);
            reader.loadUrl("https://" + LOCAL + "/index.html");
        }
        switchPage(true);
    }

    private void visit(String url) {
        failed = null;
        switchPage(false);
        web.loadUrl(url);
    }

    private void refreshPage() {
        if (refreshing) return;
        String current = failed != null ? failed : offline ? HOME : web.getUrl();
        if (current == null || !onHost(Uri.parse(current), SITE)) current = HOME;
        if (getSystemService(ConnectivityManager.class).getActiveNetwork() == null) {
            visit(current);
            return;
        }
        library.start("sync",null);
        checkArchive();
        boolean retry = failed != null || offline || web.getUrl() == null;
        failed = null;
        switchPage(false);
        refreshing = true;
        // Bypass the WebView cache for just this navigation, and give the HTML
        // a fresh CDN key. Keep the URL's search, route, and local storage intact.
        web.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
        String fresh = Uri.parse(current).buildUpon()
                .appendQueryParameter("_uesc_refresh", Long.toString(System.currentTimeMillis()))
                .build().toString();
        if (retry) web.loadUrl(fresh);
        else web.evaluateJavascript("location.replace(" + JSONObject.quote(fresh) + ")", null);
    }

    private void finishRefresh() {
        refreshing = false;
        web.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
    }

    private void fallback(WebResourceRequest request) {
        if (!onHost(request.getUrl(), SITE) || isFinishing()) return;
        if (refreshing) {
            finishRefresh();
            // A forced network refresh can fail even while Android considers
            // the network connected. Retry through the local library once.
            visit(request.getUrl().toString());
            return;
        }
        failed = request.getUrl().toString();
        if (!offline) {
            closeVideo();
            showReader();
            toast("网页暂时无法打开，已切换至离线速查");
        }
    }

    private void closeVideo() {
        if (video == null) return;
        pages.removeView(video);
        video = null;
        toolbar.setVisibility(View.VISIBLE);
        videoCallback.onCustomViewHidden();
        videoCallback = null;
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }

    private void back() {
        if (video != null) closeVideo();
        else if (offline && reader.canGoBack()) reader.goBack();
        else if (offline && failed == null) switchPage(false);
        else if (!offline && readerReturnIndex >= 0
                && web.copyBackForwardList().getCurrentIndex() <= readerReturnIndex) showReader();
        else if (!offline && web.canGoBack()) web.goBack();
        else finish();
    }

    private void checkArchive() {
        if (!started || getSystemService(ConnectivityManager.class).getActiveNetwork() == null || !library.allowed()) return;
        library.start("auto",null);
        if (checking) return;
        checking = true;
        main.removeCallbacks(refreshArchive);
        downloads.execute(() -> {
            try {
                boolean changed = archive.update();
                main.post(() -> {
                    if (!isDestroyed() && changed && reader != null) {
                        reader.evaluateJavascript("window.dispatchEvent(new Event('archive-updated'))", null);
                    }
                    scheduleArchiveCheck(30);
                });
            } catch (IOException | JSONException | RuntimeException unavailable) {
                // A weak connection or a partial deployment must never interrupt reading.
                main.post(() -> scheduleArchiveCheck(3));
            }
        });
    }

    private void scheduleArchiveCheck(int minutes) {
        checking = false;
        if (started) main.postDelayed(refreshArchive, minutes * 60000L);
    }

    @Override protected void onStart() {
        super.onStart();
        started = true;
        // Also receives the current default network when returning to the foreground.
        getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(connectivity);
    }

    @Override protected void onStop() {
        started = false;
        getSystemService(ConnectivityManager.class).unregisterNetworkCallback(connectivity);
        main.removeCallbacks(refreshArchive);
        super.onStop();
    }

    @Override public void onBackPressed() { back(); }
    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putString("url", failed != null ? failed : web.getUrl());
        state.putBoolean("offline", offline);
    }
    @Override protected void onPause() {
        (offline ? reader : web).onPause();
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        (offline ? reader : web).onResume();
    }
    @Override protected void onDestroy() {
        closeVideo();
        pages.removeAllViews();
        web.destroy();
        if (reader != null) reader.destroy();
        super.onDestroy();
    }
}
