package com.github.terryzhang95.wifitest;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.util.TreeSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final ExecutorService HOST = Executors.newSingleThreadExecutor();
    private static final ExecutorService FILES = Executors.newSingleThreadExecutor();
    private static final int SAVE = 1;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable refresh = this::connect;
    private ConnectivityManager networks;
    private FrameLayout root;
    private WebView dashboard;
    private String endpoint;
    private boolean foreground;
    private long generation;
    private byte[] pending;

    private final ConnectivityManager.NetworkCallback networkChanges =
        new ConnectivityManager.NetworkCallback() {
            @Override public void onLost(Network network) { scheduleRefresh(); }
            @Override public void onLinkPropertiesChanged(Network network, LinkProperties links) {
                scheduleRefresh();
            }
        };

    private void scheduleRefresh() {
        main.removeCallbacks(refresh);
        main.postDelayed(refresh, 300);
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        networks = getSystemService(ConnectivityManager.class);
        root = new FrameLayout(this);
        root.setBackgroundColor(0xff0b0b0a);
        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                var safe = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        status(false);
    }

    @Override protected void onStart() {
        super.onStart();
        foreground = true;
        networks.registerNetworkCallback(new NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET).build(), networkChanges, main);
        connect();
    }

    @Override protected void onStop() {
        foreground = false;
        generation++;
        networks.unregisterNetworkCallback(networkChanges);
        main.removeCallbacks(refresh);
        if (dashboard != null) dashboard.onPause();
        HOST.execute(NativeBridge::cancel);
        super.onStop();
    }

    @Override protected void onDestroy() {
        clearDashboard();
        HOST.execute(NativeBridge::stop);
        super.onDestroy();
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        root.requestApplyInsets();
    }

    @SuppressWarnings("deprecation") // Include local-only Wi-Fi even when cellular is the default.
    private String localLinks() {
        var cidrs = new TreeSet<String>();
        for (Network network : networks.getAllNetworks()) {
            var capabilities = networks.getNetworkCapabilities(network);
            var links = networks.getLinkProperties(network);
            if (capabilities == null || links == null ||
                !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) ||
                !(capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                  capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) continue;
            for (LinkAddress link : links.getLinkAddresses()) {
                if (link.getAddress() instanceof Inet4Address && !link.getAddress().isLoopbackAddress()) {
                    cidrs.add(link.getAddress().getHostAddress() + "/" + link.getPrefixLength());
                }
            }
        }
        return String.join(",", cidrs);
    }

    private void connect() {
        if (!foreground) return;
        long request = ++generation;
        HOST.execute(() -> {
            String url = NativeBridge.start(getFilesDir().getAbsolutePath(), localLinks());
            main.post(() -> {
                if (!foreground || request != generation) return;
                if (dashboard != null && endpoint.equals(url)) {
                    dashboard.onResume();
                    return;
                }
                clearDashboard();
                try {
                    showDashboard(url, new DashboardPolicy(url));
                } catch (IllegalArgumentException invalid) {
                    status(true);
                }
            });
        });
    }

    private void clearDashboard() {
        if (dashboard == null) return;
        root.removeView(dashboard);
        dashboard.removeJavascriptInterface("WiFiTestAndroid");
        dashboard.destroy();
        dashboard = null;
        endpoint = null;
    }

    private void status(boolean failed) {
        root.removeAllViews();
        var stack = new LinearLayout(this);
        stack.setOrientation(LinearLayout.VERTICAL);
        stack.setGravity(Gravity.CENTER);
        var label = new TextView(this);
        label.setTextColor(Color.WHITE);
        label.setText(failed ? R.string.failed : R.string.loading);
        stack.addView(label);
        if (failed) {
            var retry = new Button(this);
            retry.setText(R.string.retry);
            retry.setTextColor(0xffbffb0d);
            retry.setOnClickListener(view -> { status(false); connect(); });
            stack.addView(retry);
        }
        root.addView(stack);
    }

    private void fail(WebView view) {
        if (dashboard != view) return;
        clearDashboard();
        status(true);
    }

    private void showDashboard(String url, DashboardPolicy policy) {
        var page = new WebView(this);
        endpoint = url;
        dashboard = page;
        page.setBackgroundColor(0xff0b0b0a);
        WebSettings settings = page.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        page.setWebChromeClient(new WebChromeClient());
        page.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // The only navigation is the native loadUrl call below.
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (policy.allows(request.getUrl().toString(), request.isForMainFrame())) return null;
                return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", null,
                    new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) fail(view);
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) fail(view);
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                fail(view);
                return true;
            }
        });
        page.addJavascriptInterface(new Object() {
            @JavascriptInterface public void exportFile(String name, String content) {
                byte[] data = DashboardPolicy.payload(name, content);
                main.post(() -> {
                    if (!foreground || dashboard != page || !policy.allows(page.getUrl(), true)) return;
                    if (data == null) toast(R.string.export_error);
                    else chooseDestination(name, data);
                });
            }
        }, "WiFiTestAndroid");
        root.removeAllViews();
        root.addView(page);
        page.loadUrl(url);
    }

    private void chooseDestination(String name, byte[] data) {
        if (pending != null) return;
        pending = data;
        try {
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(name.endsWith(".json") ? "application/json" : "text/csv")
                .putExtra(Intent.EXTRA_TITLE, name), SAVE);
        } catch (ActivityNotFoundException missing) {
            pending = null;
            toast(R.string.export_error);
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent intent) {
        super.onActivityResult(code, result, intent);
        if (code != SAVE) return;
        byte[] data = pending;
        pending = null;
        if (result != RESULT_OK) return;
        Uri uri = intent == null ? null : intent.getData();
        if (data == null || uri == null || !"content".equals(uri.getScheme())) {
            toast(R.string.export_error);
            return;
        }
        FILES.execute(() -> {
            try (OutputStream stream = getContentResolver().openOutputStream(uri, "wt")) {
                if (stream == null) throw new IOException();
                stream.write(data);
            } catch (IOException | RuntimeException failure) {
                main.post(() -> toast(R.string.export_error));
                return;
            }
            main.post(() -> toast(R.string.saved));
        });
    }

    private void toast(int message) {
        Toast.makeText(getApplicationContext(), message, Toast.LENGTH_LONG).show();
    }
}
