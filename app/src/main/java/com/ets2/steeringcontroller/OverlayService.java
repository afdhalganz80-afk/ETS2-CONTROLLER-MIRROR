
package com.ets2.steeringcontroller;

import android.app.Service;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.PixelFormat;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.Region;
import android.os.Build;
import android.os.IBinder;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewTreeObserver;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.InterfaceAddress;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

public class OverlayService extends Service {

    private static final String TAG = "ETS2Overlay";
    private static final String CHANNEL_ID = "ets2_overlay_channel";
    private static final int NOTIFICATION_ID = 1001;

    private WindowManager windowManager;
    private FrameLayout overlayLayout;
    private WebView webView;
    private TextView closeButton;

    private float density;

    private SharedPreferences prefs;

    private DatagramSocket discoverySocket;
    private Thread discoveryThread;

    private final AtomicBoolean discoveryRunning =
            new AtomicBoolean(false);

    private final Handler mainHandler =
            new Handler(Looper.getMainLooper());

    private final Region controllerTouchRegion = new Region();

    private volatile boolean editModeTouchEnabled = false;
    private boolean touchRegionReady = false;

    private Object insetsListener;
    private Class<?> insetsListenerClass;
    private Method removeInsetsMethod;

    @Override
    public void onCreate() {
        super.onCreate();

        density = getResources()
                .getDisplayMetrics().density;

        prefs = getSharedPreferences("ets2_settings", MODE_PRIVATE);

        createNotificationChannel();

        startForeground(
                NOTIFICATION_ID,
                createNotification()
        );

        if (!Settings.canDrawOverlays(this)) {
            stopSelf();
            return;
        }

        windowManager = (WindowManager)
                getSystemService(WINDOW_SERVICE);

        createOverlay();
    }

    private int dp(float value) {
        return (int) (value * density + 0.5f);
    }

    private void createNotificationChannel() {

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {

            NotificationChannel channel =
                    new NotificationChannel(
                            CHANNEL_ID,
                            "ETS2 Controller Overlay",
                            NotificationManager.IMPORTANCE_LOW
                    );

            NotificationManager manager =
                    getSystemService(NotificationManager.class);

            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private Notification createNotification() {

        Notification.Builder builder;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder = new Notification.Builder(this, CHANNEL_ID);
        } else {
            builder = new Notification.Builder(this);
        }

        return builder
                .setContentTitle("ETS2 Steering Controller")
                .setContentText("Controller overlay sedang aktif")
                .setSmallIcon(android.R.drawable.ic_menu_compass)
                .setOngoing(true)
                .build();
    }

    private void createOverlay() {

        overlayLayout = new FrameLayout(this);
        overlayLayout.setBackgroundColor(Color.TRANSPARENT);
        overlayLayout.setClipChildren(false);

        webView = new WebView(this);

        WebSettings settings = webView.getSettings();

        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);

        webView.setBackgroundColor(Color.TRANSPARENT);
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setWebViewClient(new WebViewClient());

        webView.addJavascriptInterface(
                new AndroidBridge(),
                "AndroidBridge"
        );

        FrameLayout.LayoutParams webParams =
                new FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT
                );

        overlayLayout.addView(webView, webParams);

        closeButton = new TextView(this);

        closeButton.setText("×");
        closeButton.setTextSize(27);
        closeButton.setTextColor(Color.WHITE);
        closeButton.setGravity(Gravity.CENTER);
        closeButton.setBackgroundColor(
                Color.argb(210, 180, 35, 35)
        );
        closeButton.setElevation(dp(10));
        closeButton.setClickable(true);

        FrameLayout.LayoutParams closeParams =
                new FrameLayout.LayoutParams(
                        dp(42),
                        dp(42),
                        Gravity.TOP | Gravity.RIGHT
                );

        closeParams.setMargins(0, dp(10), dp(10), 0);

        overlayLayout.addView(closeButton, closeParams);

        closeButton.setOnClickListener(v -> stopSelf());

        int overlayType;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            overlayType =
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY;
        } else {
            overlayType =
                    WindowManager.LayoutParams.TYPE_PHONE;
        }

        WindowManager.LayoutParams params =
                new WindowManager.LayoutParams(
                        WindowManager.LayoutParams.MATCH_PARENT,
                        WindowManager.LayoutParams.MATCH_PARENT,
                        overlayType,
                        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE |
                        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL |
                        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN |
                        WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS |
                        WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                        PixelFormat.TRANSLUCENT
                );

        // Ukuran sama dengan layar penuh seperti di dalam aplikasi.
        if (Build.VERSION.SDK_INT >= 28) {
            params.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams
                            .LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }

        params.gravity = Gravity.TOP | Gravity.LEFT;
        params.x = 0;
        params.y = 0;

        windowManager.addView(overlayLayout, params);

        setupTouchableRegion();

        webView.loadUrl(
                "file:///android_asset/index.html?overlay=1"
        );
    }

    // =====================================
    // TOUCH REGION
    // =====================================

    private void setupTouchableRegion() {

        try {

            insetsListenerClass = Class.forName(
                    "android.view.ViewTreeObserver$OnComputeInternalInsetsListener"
            );

            insetsListener = Proxy.newProxyInstance(
                    insetsListenerClass.getClassLoader(),
                    new Class<?>[]{insetsListenerClass},
                    (proxy, method, args) -> {

                        if ("onComputeInternalInsets".equals(
                                method.getName()
                        )) {

                            if (args == null || args.length == 0) {
                                return null;
                            }

                            updateTouchableRegion(args[0]);
                        }

                        return null;
                    }
            );

            ViewTreeObserver observer =
                    overlayLayout.getViewTreeObserver();

            Method addMethod =
                    ViewTreeObserver.class.getMethod(
                            "addOnComputeInternalInsetsListener",
                            insetsListenerClass
                    );

            removeInsetsMethod =
                    ViewTreeObserver.class.getMethod(
                            "removeOnComputeInternalInsetsListener",
                            insetsListenerClass
                    );

            addMethod.invoke(observer, insetsListener);

            Log.d(TAG, "Touchable region listener aktif");

        } catch (Exception e) {
            Log.e(TAG, "Gagal memasang touch listener", e);
        }
    }

    private void updateTouchableRegion(Object info) {

        try {

            Field regionField =
                    info.getClass().getDeclaredField("touchableRegion");

            regionField.setAccessible(true);

            Region region = (Region) regionField.get(info);
            region.setEmpty();

            int width = overlayLayout.getWidth();
            int height = overlayLayout.getHeight();

            if (width <= 0 || height <= 0) {
                return;
            }

            if (editModeTouchEnabled) {

                region.set(0, 0, width, height);

            } else {

                synchronized (controllerTouchRegion) {

                    if (touchRegionReady) {
                        region.set(controllerTouchRegion);
                    }
                }

                if (closeButton != null) {

                    Rect closeRect = new Rect(
                            closeButton.getLeft(),
                            closeButton.getTop(),
                            closeButton.getRight(),
                            closeButton.getBottom()
                    );

                    region.union(closeRect);
                }
            }

            Method setInsets =
                    info.getClass().getMethod(
                            "setTouchableInsets",
                            int.class
                    );

            setInsets.invoke(info, 3);

        } catch (Exception e) {
            Log.e(TAG, "Gagal memperbarui touch region", e);
        }
    }

    // =====================================
    // JAVASCRIPT BRIDGE
    // =====================================

    public class AndroidBridge {

        @JavascriptInterface
        public void startDiscovery() {
            startPCDiscovery("usb");
        }

        @JavascriptInterface
        public void startDiscoveryMode(String mode) {
            startPCDiscovery("wifi".equals(mode) ? "wifi" : "usb");
        }

        // Pengaturan HUD / setir dipakai bersama dengan aplikasi utama.
        @JavascriptInterface
        public String getSetting(String key) {
            if (key == null || !key.startsWith("ets2_")) return "";
            String value = prefs.getString(key, "");
            return value == null ? "" : value;
        }

        @JavascriptInterface
        public void setSetting(String key, String value) {
            if (key == null || value == null) return;
            if (!key.startsWith("ets2_")) return;
            prefs.edit().putString(key, value).apply();
        }

        @JavascriptInterface
        public void stopDiscovery() {
            stopPCDiscovery();
        }

        @JavascriptInterface
        public void setEditMode(boolean enabled) {

            editModeTouchEnabled = enabled;

            mainHandler.post(() -> {

                if (overlayLayout != null) {
                    overlayLayout.requestLayout();
                    overlayLayout.invalidate();
                }
            });
        }

        @JavascriptInterface
        public void setTouchableRects(String json) {

            try {

                JSONArray array = new JSONArray(json);
                Region newRegion = new Region();

                for (int i = 0; i < array.length(); i++) {

                    JSONObject item = array.getJSONObject(i);

                    int left = dp((float) item.optDouble("left", 0));
                    int top = dp((float) item.optDouble("top", 0));
                    int right = dp((float) item.optDouble("right", 0));
                    int bottom = dp((float) item.optDouble("bottom", 0));

                    if (right > left && bottom > top) {

                        newRegion.union(
                                new Rect(left, top, right, bottom)
                        );
                    }
                }

                mainHandler.post(() -> {

                    synchronized (controllerTouchRegion) {
                        controllerTouchRegion.set(newRegion);
                        touchRegionReady = true;
                    }

                    if (overlayLayout != null) {
                        overlayLayout.invalidate();
                    }
                });

            } catch (Exception e) {
                Log.e(TAG, "Gagal membaca koordinat HUD", e);
            }
        }
    }

    // =====================================
    // PC DISCOVERY - DIPERBAIKI
    // =====================================

    private void startPCDiscovery(final String mode) {

        stopPCDiscovery();

        discoveryRunning.set(true);

        discoveryThread = new Thread(() -> {

            DatagramSocket socket = null;
            boolean found = false;

            try {

                // Gunakan port sementara seperti MainActivity.
                socket = new DatagramSocket();
                socket.setBroadcast(true);
                socket.setSoTimeout(700);

                discoverySocket = socket;

                byte[] message = "ETS2_DISCOVER".getBytes(
                        StandardCharsets.UTF_8
                );

                long startTime = System.currentTimeMillis();

                while (
                        discoveryRunning.get() &&
                        System.currentTimeMillis() - startTime < 12000
                ) {

                    // Broadcast sesuai mode koneksi (USB / WiFi).
                    for (InetAddress target :
                            collectBroadcastTargets(mode)) {

                        try {

                            DatagramPacket packet =
                                    new DatagramPacket(
                                            message,
                                            message.length,
                                            target,
                                            8766
                                    );

                            socket.send(packet);

                        } catch (Exception e) {
                            Log.w(TAG, "Interface broadcast gagal", e);
                        }
                    }

                    // Broadcast tambahan.
                    try {

                        InetAddress broadcast =
                                InetAddress.getByName("255.255.255.255");

                        DatagramPacket packet =
                                new DatagramPacket(
                                        message,
                                        message.length,
                                        broadcast,
                                        8766
                                );

                        socket.send(packet);

                    } catch (Exception e) {
                        Log.w(TAG, "Global broadcast gagal", e);
                    }

                    // Menunggu balasan PC.
                    try {

                        byte[] buffer = new byte[1024];

                        DatagramPacket response =
                                new DatagramPacket(
                                        buffer,
                                        buffer.length
                                );

                        socket.receive(response);

                        String reply = new String(
                                response.getData(),
                                0,
                                response.getLength(),
                                StandardCharsets.UTF_8
                        ).trim();

                        if (reply.startsWith("ETS2_SERVER")) {

                            final String pcIP =
                                    response.getAddress().getHostAddress();

                            found = true;
                            discoveryRunning.set(false);

                            Log.d(TAG, "PC ditemukan: " + pcIP);

                            runOnMainThread(() -> {

                                if (webView != null) {

                                    String safeIP =
                                            JSONObject.quote(pcIP);

                                    webView.evaluateJavascript(
                                            "if(window.onPCFound){" +
                                            "window.onPCFound(" +
                                            safeIP +
                                            ");}",
                                            null
                                    );
                                }
                            });

                            break;
                        }

                    } catch (SocketTimeoutException ignored) {
                        // Ulangi pencarian.
                    }

                    try {
                        Thread.sleep(300);
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        break;
                    }
                }

            } catch (Exception e) {

                Log.e(TAG, "Discovery error", e);

            } finally {

                discoveryRunning.set(false);

                if (socket != null) {
                    socket.close();
                }

                if (discoverySocket == socket) {
                    discoverySocket = null;
                }
            }

            if (!found && webView != null) {

                Log.w(TAG, "PC tidak ditemukan dari overlay");

                runOnMainThread(() -> {

                    if (webView != null) {

                        webView.evaluateJavascript(
                                "if(window.onPCNotFound){" +
                                "window.onPCNotFound();" +
                                "}",
                                null
                        );
                    }
                });
            }

        }, "ETS2-PC-Discovery");

        discoveryThread.start();
    }

    private boolean isWifiInterface(String name) {

        if (name == null) return false;

        String n = name.toLowerCase();

        return n.startsWith("wlan") ||
                n.startsWith("swlan") ||
                n.startsWith("wifi") ||
                n.startsWith("softap") ||
                n.startsWith("ap") ||
                n.startsWith("p2p");
    }

    // Mode "wifi": hanya interface WiFi / hotspot.
    // Mode "usb": interface selain WiFi (USB tethering / ethernet).
    // Jika tidak ada yang cocok, semua interface dipakai.
    private List<InetAddress> collectBroadcastTargets(String mode) {

        List<InetAddress> preferred = new ArrayList<InetAddress>();
        List<InetAddress> all = new ArrayList<InetAddress>();

        try {

            Enumeration<NetworkInterface> interfaces =
                    NetworkInterface.getNetworkInterfaces();

            while (interfaces != null && interfaces.hasMoreElements()) {

                NetworkInterface network = interfaces.nextElement();

                try {

                    if (!network.isUp() || network.isLoopback()) {
                        continue;
                    }

                    boolean wifi = isWifiInterface(network.getName());
                    boolean matches = "wifi".equals(mode) ? wifi : !wifi;

                    for (InterfaceAddress address :
                            network.getInterfaceAddresses()) {

                        InetAddress broadcast = address.getBroadcast();

                        if (broadcast == null) continue;

                        all.add(broadcast);

                        if (matches) {
                            preferred.add(broadcast);
                        }
                    }

                } catch (Exception e) {
                    Log.w(TAG, "Interface dilewati", e);
                }
            }

        } catch (Exception e) {
            Log.e(TAG, "Gagal membaca interface", e);
        }

        return preferred.isEmpty() ? all : preferred;
    }

    private void stopPCDiscovery() {

        discoveryRunning.set(false);

        if (discoverySocket != null) {
            discoverySocket.close();
            discoverySocket = null;
        }

        if (discoveryThread != null) {
            discoveryThread.interrupt();
            discoveryThread = null;
        }
    }

    private void runOnMainThread(Runnable runnable) {
        mainHandler.post(runnable);
    }

    // =====================================
    // SERVICE
    // =====================================

    @Override
    public int onStartCommand(
            Intent intent,
            int flags,
            int startId
    ) {
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {

        stopPCDiscovery();

        try {

            if (overlayLayout != null &&
                    insetsListener != null &&
                    removeInsetsMethod != null) {

                ViewTreeObserver observer =
                        overlayLayout.getViewTreeObserver();

                if (observer.isAlive()) {

                    removeInsetsMethod.invoke(
                            observer,
                            insetsListener
                    );
                }
            }

        } catch (Exception e) {
            Log.e(TAG, "Gagal melepas listener", e);
        }

        if (webView != null) {

            webView.stopLoading();
            webView.loadUrl("about:blank");
            webView.removeJavascriptInterface("AndroidBridge");
            webView.destroy();

            webView = null;
        }

        if (overlayLayout != null && windowManager != null) {

            try {
                windowManager.removeView(overlayLayout);
            } catch (Exception ignored) {
            }

            overlayLayout = null;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }

        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
