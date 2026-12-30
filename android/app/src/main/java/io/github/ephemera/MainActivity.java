package io.github.ephemera;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.util.Rational;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

/** 唯一的一个界面：一整块网页，内容由主程序提供 */
public class MainActivity extends Activity {
    private FrameLayout root;
    private WebView web;
    private View full;
    private WebChromeClient.CustomViewCallback fullDone;
    private boolean inPip;
    private boolean loaded;
    private boolean lightBars;
    private volatile String insets = "[0,0,0,0]";
    private int crashes;

    FrameLayout root() {
        return root;
    }

    WebView web() {
        return web;
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(null);
        Core.activity = this;
        Window w = getWindow();
        boolean dark = dark();
        int back = dark ? Color.BLACK : 0xFFF5F5F7;
        w.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(back));
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            w.setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT >= 29) w.setNavigationBarContrastEnforced(false);
        if (Build.VERSION.SDK_INT >= 30) w.setDecorFitsSystemWindows(false);
        root = new FrameLayout(this);
        root.setBackgroundColor(back);
        setContentView(root);
        root.setOnApplyWindowInsetsListener((v, i) -> {
            measure(i);
            return i;
        });
        // 点开以后先是和主题一样的底色，界面到了就由它自己淡入（App.vue）；系统的启动画面也只留底色，一撤就撤
        if (Build.VERSION.SDK_INT >= 31) getSplashScreen().setOnExitAnimationListener(v -> v.remove());
        rest();
        makeWeb();
        bars(!dark);
        String old = tooOld();
        if (Core.fatal != null) showFatal(Core.fatal);
        else if (old != null) showFatal(old);
        else if (Core.url != null) load();
    }

    /** 平时的方向：手机竖着用，平板随意 */
    private void rest() {
        setRequestedOrientation(getResources().getConfiguration().smallestScreenWidthDp < 600 ? ActivityInfo.SCREEN_ORIENTATION_PORTRAIT : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
    }

    /** 界面靠系统的 WebView 显示，太旧的画不出来：说清楚，让人去更新 */
    private String tooOld() {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("Chrome/(\\d+)").matcher(web.getSettings().getUserAgentString());
        if (!m.find() || Integer.parseInt(m.group(1)) >= 107) return null;
        return "系统的 WebView 版本太旧（" + m.group(1) + "），无法显示界面。\n请在应用商店更新「Android System WebView」到 107 以上，再重新打开。";
    }

    /** 出了没法继续的错：把原因写在屏幕上，可以选中复制 */
    void showFatal(String text) {
        int d = Math.round(getResources().getDisplayMetrics().density);
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextIsSelectable(true);
        t.setGravity(Gravity.CENTER);
        t.setPadding(28 * d, 28 * d, 28 * d, 28 * d);
        t.setBackgroundColor(dark() ? Color.BLACK : 0xFFF5F5F7);
        t.setTextColor(dark() ? 0xFFA1A1A6 : 0xFF6E6E73);
        root.addView(t, new FrameLayout.LayoutParams(-1, -1));
    }

    private boolean dark() {
        String t = Core.prefs().getString("theme", "system");
        return t.equals("dark") || (!t.equals("light") && Core.systemDark());
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    private void makeWeb() {
        dropWeb();
        web = new WebView(this);
        web.setBackgroundColor(dark() ? Color.BLACK : 0xFFF5F5F7);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100); // 字号跟播放器自己的「界面缩放」走
        s.setUseWideViewPort(true);
        if (Build.VERSION.SDK_INT >= 33) s.setAlgorithmicDarkeningAllowed(false);
        web.addJavascriptInterface(new Host(), "AndroidHost");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                if (Core.url != null && u.startsWith(Core.url)) return false;
                if (u.startsWith("http")) {
                    try {
                        Core.open(new Intent(Intent.ACTION_VIEW, Uri.parse(u)));
                    } catch (Exception ignored) {
                    }
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String u) {
                if (Core.url == null || !u.startsWith(Core.url)) return;
                loaded = true;
                send();
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                // 系统内存紧张时会收走网页的进程：重新载入，不让整个程序跟着退
                Log.w(Core.TAG, "界面进程没了，重新载入");
                if (++crashes > 5) return false;
                leaveFull();
                makeWeb();
                load();
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback done) {
                enterFull(view, done);
            }

            @Override
            public void onHideCustomView() {
                leaveFull();
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR) Log.w(Core.TAG + ".ui", m.message() + " @" + m.sourceId() + ":" + m.lineNumber());
                return true;
            }

            @Override
            public android.graphics.Bitmap getDefaultVideoPoster() {
                return android.graphics.Bitmap.createBitmap(1, 1, android.graphics.Bitmap.Config.ARGB_8888); // 不要系统那个灰色的播放图案
            }
        });
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        web.requestFocus();
    }

    private void dropWeb() {
        if (web == null) return;
        root.removeView(web);
        web.destroy();
        web = null;
    }

    void load() {
        if (tooOld() != null) return;
        loaded = false;
        web.loadUrl(Core.url);
    }

    void reload() {
        if (Core.url != null) load();
    }

    // ---------- 状态栏、导航条、刘海、键盘 ----------
    private void measure(WindowInsets i) {
        int t, r, b, l, ime = 0;
        if (Build.VERSION.SDK_INT >= 30) {
            Insets x = i.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            t = x.top;
            r = x.right;
            b = x.bottom;
            l = x.left;
            ime = i.getInsets(WindowInsets.Type.ime()).bottom;
        } else {
            t = i.getSystemWindowInsetTop();
            r = i.getSystemWindowInsetRight();
            b = i.getSystemWindowInsetBottom();
            l = i.getSystemWindowInsetLeft();
        }
        // 键盘弹出来时网页跟着变矮，输入框不会被挡住
        ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) web.getLayoutParams();
        if (lp.bottomMargin != ime) {
            lp.bottomMargin = ime;
            web.setLayoutParams(lp);
        }
        float d = getResources().getDisplayMetrics().density;
        insets = "[" + Math.round(t / d) + "," + Math.round(r / d) + "," + (ime > 0 ? 0 : Math.round(b / d)) + "," + Math.round(l / d) + "]";
        send();
    }

    private void send() {
        if (loaded) web.evaluateJavascript("window.__insets&&window.__insets(" + insets.substring(1, insets.length() - 1) + ")", null);
    }

    @SuppressWarnings("deprecation")
    void bars(boolean light) {
        lightBars = light;
        if (full != null) return;
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            int m = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (c != null) c.setSystemBarsAppearance(light ? m : 0, m);
        } else {
            int f = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
            if (light) f |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            getWindow().getDecorView().setSystemUiVisibility(f);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        if (loaded) web.evaluateJavascript("window.__dark&&window.__dark(" + Core.systemDark() + ")", null);
        root.requestApplyInsets();
    }

    // ---------- 全屏播放、画中画 ----------
    @SuppressWarnings("deprecation")
    private void enterFull(View view, WebChromeClient.CustomViewCallback done) {
        if (full != null) {
            done.onCustomViewHidden();
            return;
        }
        full = view;
        fullDone = done;
        view.setBackgroundColor(Color.BLACK);
        root.addView(view, new FrameLayout.LayoutParams(-1, -1));
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                c.hide(WindowInsets.Type.systemBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    private void leaveFull() {
        if (full == null) return;
        root.removeView(full);
        full = null;
        WebChromeClient.CustomViewCallback done = fullDone;
        fullDone = null;
        if (done != null) done.onCustomViewHidden();
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        rest();
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) c.show(WindowInsets.Type.systemBars());
        }
        bars(lightBars);
    }

    private boolean canPip() {
        return getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    @Override
    public void onPictureInPictureModeChanged(boolean on, Configuration c) {
        super.onPictureInPictureModeChanged(on, c);
        inPip = on;
        // 从小窗回来：退出全屏，回到播放页
        if (!on) web.evaluateJavascript("document.fullscreenElement&&document.exitFullscreen()", null);
    }

    /** 给界面用的几样系统功能 */
    private final class Host {
        @JavascriptInterface
        public boolean dark() {
            return Core.systemDark();
        }

        @JavascriptInterface
        public String insets() {
            return insets;
        }

        /** 全屏播放的视频是横的还是竖的 */
        @JavascriptInterface
        public void face(int w, int h) {
            runOnUiThread(() -> {
                if (full != null) setRequestedOrientation(w >= h ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
            });
        }

        @JavascriptInterface
        public boolean canPip() {
            return MainActivity.this.canPip();
        }

        @JavascriptInterface
        public void pip(int w, int h) {
            runOnUiThread(() -> {
                try {
                    double r = Math.max(0.42, Math.min(2.38, (double) w / Math.max(1, h)));
                    enterPictureInPictureMode(new PictureInPictureParams.Builder().setAspectRatio(new Rational((int) Math.round(r * 1000), 1000)).build());
                } catch (Exception e) {
                    Log.w(Core.TAG, "画中画", e);
                }
            });
        }
    }

    // ---------- 生命周期 ----------
    @Override
    protected void onStart() {
        super.onStart();
        KeepService.set("player", false, "");
        Core.notify("resume", new org.json.JSONObject()); // 在后台停久了连接可能被系统收走：让主程序检查一遍
        if (loaded) web.evaluateJavascript("window.__foreground&&window.__foreground()", null);
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (loaded) web.evaluateJavascript("window.__background&&window.__background()", null);
        Core.notify("save", new org.json.JSONObject());
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (full != null) {
            web.evaluateJavascript("document.exitFullscreen&&document.exitFullscreen()", null);
            leaveFull();
            return;
        }
        if (!loaded) {
            moveTaskToBack(true);
            return;
        }
        web.evaluateJavascript("window.__back?!!window.__back():false", v -> {
            if (!"true".equals(v)) moveTaskToBack(true);
        });
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        Files.result(code, result, data);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        Files.granted(code, results);
    }

    @Override
    protected void onDestroy() {
        if (Core.activity == this) Core.activity = null;
        Pages.closeAll();
        dropWeb();
        super.onDestroy();
    }
}
