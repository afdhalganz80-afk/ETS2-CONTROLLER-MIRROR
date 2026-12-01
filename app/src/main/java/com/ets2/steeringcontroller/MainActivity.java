package com.excavator.controller;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.DhcpInfo;
import android.net.wifi.WifiManager;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicInteger;

public class MainActivity extends Activity {

    private static final int PORT = 5005;
    private static final int SEND_INTERVAL_MS = 20;
    private static final long ACK_TIMEOUT_MS = 3000;
    private static final String DISCOVER_MSG = "EXC_DISCOVER";
    private static final String REPLY_MSG = "EXC_HERE";
    private static final String ACK_MSG = "EXC_ACK";

    // nilai kontrol terbaru (dibaca oleh thread pengirim)
    private volatile float trackL, trackR, x1, y1, x2, y2;

    // true saat app tidak di depan layar: kirim nilai netral
    private volatile boolean paused = false;

    // id sesi: tiap sesi kirim / cari punya id sendiri.
    // Sesi lama otomatis berhenti begitu id berubah (tidak ada tabrakan antar thread).
    private final AtomicInteger sendId = new AtomicInteger(0);
    private final AtomicInteger findId = new AtomicInteger(0);

    private volatile boolean connected = false;
    private volatile boolean searching = false;
    private String currentHost = null;
    private String resumeHost = null;     // host yang dipakai sebelum app ke background
    private boolean autoReconnect = true; // false kalau user menekan DISCONNECT sendiri
    private boolean usbMode = false;      // false = WiFi, true = USB tethering
    private boolean usbFallback = false;

    private SliderView sliderL, sliderR;
    private JoystickView joyL, joyR;
    private EditText etIp;
    private Button btnConnect, btnAuto, btnMode;
    private TextView tvStatus;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        usbMode = "usb".equals(getSharedPreferences("cfg", MODE_PRIVATE).getString("mode", "wifi"));
        buildUi();
    }

    private int dp(int v) {
        return (int) (v * getResources().getDisplayMetrics().density + 0.5f);
    }

    private LinearLayout.LayoutParams weight(float w) {
        return new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, w);
    }

    private String modeLabel() {
        return usbMode ? "MODE: USB" : "MODE: WIFI";
    }

    private void buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.HORIZONTAL);
        root.setBackgroundColor(0xFF121212);
        root.setPadding(dp(12), dp(12), dp(12), dp(12));

        sliderL = new SliderView(this, "TRACK L");
        sliderL.setListener(new SliderView.Listener() {
            public void onChange(float v) {
                trackL = v;
            }
        });

        sliderR = new SliderView(this, "TRACK R");
        sliderR.setListener(new SliderView.Listener() {
            public void onChange(float v) {
                trackR = v;
            }
        });

        joyL = new JoystickView(this, "LEFT");
        joyL.setListener(new JoystickView.Listener() {
            public void onMove(float x, float y) {
                x1 = x;
                y1 = y;
            }
        });

        joyR = new JoystickView(this, "RIGHT");
        joyR.setListener(new JoystickView.Listener() {
            public void onMove(float x, float y) {
                x2 = x;
                y2 = y;
            }
        });

        LinearLayout center = new LinearLayout(this);
        center.setOrientation(LinearLayout.VERTICAL);
        center.setGravity(Gravity.CENTER);
        center.setPadding(dp(8), 0, dp(8), 0);

        etIp = new EditText(this);
        etIp.setHint("IP PC (otomatis / manual)");
        etIp.setHintTextColor(0xFF888888);
        etIp.setTextColor(0xFFFFFFFF);
        etIp.setSingleLine(true);
        etIp.setInputType(InputType.TYPE_CLASS_TEXT);
        etIp.setText(getSharedPreferences("cfg", MODE_PRIVATE).getString("ip", ""));

        // ganti mode WiFi <-> USB
        btnMode = new Button(this);
        btnMode.setText(modeLabel());
        btnMode.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                findId.incrementAndGet(); // batalkan pencarian yang sedang jalan
                if (connected) stopSending();
                usbMode = !usbMode;
                SharedPreferences.Editor ed = getSharedPreferences("cfg", MODE_PRIVATE).edit();
                ed.putString("mode", usbMode ? "usb" : "wifi");
                ed.apply();
                btnMode.setText(modeLabel());
                if (usbMode) {
                    setStatus("Mode USB: colok kabel USB, aktifkan USB tethering di HP, lalu tekan AUTO CONNECT");
                } else {
                    setStatus("Mode WiFi: HP dan PC harus satu WiFi, lalu tekan AUTO CONNECT");
                }
            }
        });

        btnAuto = new Button(this);
        btnAuto.setText("AUTO CONNECT");
        btnAuto.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                autoReconnect = true;
                resumeHost = null;
                if (connected) stopSending();
                startDiscovery();
            }
        });

        btnConnect = new Button(this);
        btnConnect.setText("CONNECT");
        btnConnect.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                if (connected) {
                    autoReconnect = false; // user sengaja memutus
                    resumeHost = null;
                    stopSending();
                    setStatus("Terputus");
                } else {
                    String ip = etIp.getText().toString().trim();
                    if (ip.length() == 0) {
                        setStatus("Isi IP PC dulu, atau tekan AUTO CONNECT");
                        return;
                    }
                    autoReconnect = true;
                    startSending(ip);
                }
            }
        });

        tvStatus = new TextView(this);
        tvStatus.setTextColor(0xFFCCCCCC);
        tvStatus.setGravity(Gravity.CENTER);
        tvStatus.setTextSize(12);
        tvStatus.setText("Belum terhubung");

        LinearLayout.LayoutParams full = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        center.addView(etIp, full);
        center.addView(btnMode, full);
        center.addView(btnAuto, full);
        center.addView(btnConnect, full);
        center.addView(tvStatus, full);

        root.addView(sliderL, weight(0.7f));
        root.addView(joyL, weight(1.5f));
        root.addView(center, weight(1.3f));
        root.addView(joyR, weight(1.5f));
        root.addView(sliderR, weight(0.7f));

        setContentView(root);
    }

    private void setStatus(final String s) {
        runOnUiThread(new Runnable() {
            public void run() {
                tvStatus.setText(s);
            }
        });
    }

    /** Ubah status hanya kalau sesi kirim ini masih yang aktif. */
    private void statusFor(int id, String s) {
        if (sendId.get() == id) setStatus(s);
    }

    // ================= ALAMAT BROADCAST =================

    private InetAddress getSubnetBroadcast() {
        try {
            WifiManager wm = (WifiManager) getApplicationContext()
                    .getSystemService(Context.WIFI_SERVICE);
            DhcpInfo d = wm.getDhcpInfo();
            if (d == null || d.ipAddress == 0 || d.netmask == 0) return null;
            int broadcast = (d.ipAddress & d.netmask) | ~d.netmask;
            byte[] q = new byte[4];
            for (int i = 0; i < 4; i++) {
                q[i] = (byte) ((broadcast >> (i * 8)) & 0xFF);
            }
            return InetAddress.getByAddress(q);
        } catch (Exception e) {
            return null;
        }
    }

    private boolean isWifiName(String name) {
        if (name == null) return false;
        String n = name.toLowerCase(Locale.US);
        return n.startsWith("wlan") || n.startsWith("swlan") || n.startsWith("wifi")
                || n.startsWith("softap") || n.startsWith("ap") || n.startsWith("p2p");
    }

    private InetAddress broadcastOf(InterfaceAddress ia) {
        try {
            InetAddress a = ia.getAddress();
            if (!(a instanceof Inet4Address)) return null;
            InetAddress bc = ia.getBroadcast();
            if (bc != null) return bc;
            int prefix = ia.getNetworkPrefixLength();
            byte[] b = a.getAddress();
            int ip = ((b[0] & 0xFF) << 24) | ((b[1] & 0xFF) << 16)
                    | ((b[2] & 0xFF) << 8) | (b[3] & 0xFF);
            int mask = (prefix <= 0) ? 0 : (-1 << (32 - prefix));
            int val = ip | ~mask;
            byte[] q = new byte[]{
                    (byte) (val >>> 24), (byte) (val >>> 16),
                    (byte) (val >>> 8), (byte) val};
            return InetAddress.getByAddress(q);
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * Mode WiFi: interface WiFi / hotspot.
     * Mode USB : interface selain WiFi (USB tethering). Kalau tidak ada, pakai semua.
     */
    private List<InetAddress> collectTargets() {
        List<InetAddress> preferred = new ArrayList<InetAddress>();
        List<InetAddress> all = new ArrayList<InetAddress>();
        try {
            Enumeration<NetworkInterface> en = NetworkInterface.getNetworkInterfaces();
            while (en != null && en.hasMoreElements()) {
                NetworkInterface ni = en.nextElement();
                try {
                    if (!ni.isUp() || ni.isLoopback()) continue;
                    boolean wifi = isWifiName(ni.getName());
                    boolean matches = usbMode ? !wifi : wifi;
                    for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                        InetAddress bc = broadcastOf(ia);
                        if (bc == null) continue;
                        all.add(bc);
                        if (matches) preferred.add(bc);
                    }
                } catch (Exception ignored) {
                }
            }
        } catch (Exception ignored) {
        }

        usbFallback = usbMode && preferred.isEmpty();
        List<InetAddress> out = preferred.isEmpty() ? all : preferred;
        try {
            out.add(InetAddress.getByName("255.255.255.255"));
        } catch (Exception ignored) {
        }
        if (!usbMode) {
            InetAddress sub = getSubnetBroadcast();
            if (sub != null && !out.contains(sub)) out.add(sub);
        }
        return out;
    }

    // ================= AUTO DISCOVERY =================

    private void startDiscovery() {
        if (searching) return;

        final List<InetAddress> targets = collectTargets();
        searching = true;
        final int myId = findId.incrementAndGet();

        if (!connected) {
            if (usbFallback) {
                setStatus("USB tethering tidak terdeteksi, mencoba semua jaringan...");
            } else {
                setStatus(usbMode ? "Mencari PC lewat USB..." : "Mencari PC lewat WiFi...");
            }
        }

        new Thread(new Runnable() {
            public void run() {
                DatagramSocket socket = null;
                String found = null;
                try {
                    socket = new DatagramSocket();
                    socket.setBroadcast(true);
                    socket.setSoTimeout(600);

                    byte[] msg = DISCOVER_MSG.getBytes();
                    byte[] buf = new byte[64];
                    for (int attempt = 0; attempt < 10 && found == null
                            && findId.get() == myId; attempt++) {
                        for (InetAddress t : targets) {
                            try {
                                socket.send(new DatagramPacket(msg, msg.length, t, PORT));
                            } catch (Exception ignored) {
                            }
                        }
                        try {
                            DatagramPacket reply = new DatagramPacket(buf, buf.length);
                            socket.receive(reply);
                            String text = new String(reply.getData(), 0, reply.getLength()).trim();
                            if (text.equals(REPLY_MSG)) {
                                found = reply.getAddress().getHostAddress();
                            }
                        } catch (SocketTimeoutException ste) {
                            // coba lagi
                        }
                    }
                } catch (Exception ex) {
                    if (findId.get() == myId && !connected) {
                        setStatus("Error cari PC: " + ex.getMessage());
                    }
                } finally {
                    if (socket != null) socket.close();
                    searching = false;
                }

                if (findId.get() != myId) return; // dibatalkan (sudah connect / ganti mode)

                if (found != null) {
                    final String ip = found;
                    runOnUiThread(new Runnable() {
                        public void run() {
                            if (findId.get() == myId) startSending(ip);
                        }
                    });
                } else if (!connected) {
                    if (usbMode) {
                        setStatus("PC tidak ketemu lewat USB. Pastikan server jalan, firewall mengizinkan Python, atau isi IP manual.");
                    } else {
                        setStatus("PC tidak ketemu. Pastikan server jalan & satu WiFi, atau isi IP manual.");
                    }
                }
            }
        }).start();
    }

    // ================= PENGIRIMAN DATA =================

    /** Harus dipanggil dari UI thread. */
    private void startSending(final String host) {
        findId.incrementAndGet();                 // batalkan pencarian yang masih jalan
        final int myId = sendId.incrementAndGet(); // sesi baru; sesi lama otomatis berhenti
        currentHost = host;
        connected = true;

        SharedPreferences.Editor ed = getSharedPreferences("cfg", MODE_PRIVATE).edit();
        ed.putString("ip", host);
        ed.apply();
        if (!host.equals(etIp.getText().toString())) etIp.setText(host);
        btnConnect.setText("DISCONNECT");

        Thread t = new Thread(new Runnable() {
            public void run() {
                sendLoop(host, myId);
            }
        });
        t.setDaemon(true);
        t.start();
    }

    /** Harus dipanggil dari UI thread. */
    private void stopSending() {
        sendId.incrementAndGet();
        connected = false;
        currentHost = null;
        btnConnect.setText("CONNECT");
    }

    private void sendLoop(String host, int myId) {
        DatagramSocket socket = null;
        InetAddress addr = null;
        byte[] rbuf = new byte[64];
        long startTime = System.currentTimeMillis();
        long lastAck = 0;
        long lastRediscover = 0;
        String state = "connecting";
        String how = usbMode ? "USB" : "WiFi";

        statusFor(myId, "Menyambung ke " + host + " (" + how + ")...");

        while (sendId.get() == myId) {
            try {
                if (socket == null) {
                    socket = new DatagramSocket();
                    socket.setSoTimeout(SEND_INTERVAL_MS);
                }
                if (addr == null) addr = InetAddress.getByName(host);

                String msg;
                if (paused) {
                    msg = "0.000,0.000,0.000,0.000,0.000,0.000";
                } else {
                    msg = String.format(Locale.US, "%.3f,%.3f,%.3f,%.3f,%.3f,%.3f",
                            trackL, trackR, x1, y1, x2, y2);
                }
                byte[] data = msg.getBytes();
                socket.send(new DatagramPacket(data, data.length, addr, PORT));

                // menunggu konfirmasi dari PC sekaligus jadi jeda antar pengiriman
                try {
                    DatagramPacket reply = new DatagramPacket(rbuf, rbuf.length);
                    socket.receive(reply);
                    String text = new String(reply.getData(), 0, reply.getLength()).trim();
                    if (text.equals(ACK_MSG)) lastAck = System.currentTimeMillis();
                } catch (SocketTimeoutException ste) {
                    // normal
                }
            } catch (Exception ex) {
                // masalah jaringan sesaat: JANGAN putus, buat ulang socket lalu coba lagi
                if (socket != null) {
                    socket.close();
                    socket = null;
                }
                addr = null;
                if (!"neterr".equals(state)) {
                    state = "neterr";
                    statusFor(myId, "Jaringan bermasalah, mencoba lagi...");
                }
                try {
                    Thread.sleep(500);
                } catch (InterruptedException ie) {
                    // abaikan
                }
                continue;
            }

            // tentukan status koneksi berdasarkan konfirmasi dari PC
            long now = System.currentTimeMillis();
            String newState;
            if (lastAck > 0 && now - lastAck <= ACK_TIMEOUT_MS) newState = "ok";
            else if (lastAck > 0) newState = "lost";
            else if (now - startTime > 4000) newState = "legacy";
            else newState = "connecting";

            if (!newState.equals(state)) {
                state = newState;
                if ("ok".equals(state)) {
                    statusFor(myId, "Terhubung ke " + host + " (" + how + ")");
                } else if ("lost".equals(state)) {
                    statusFor(myId, "PC tidak merespon. Mencari ulang...");
                } else if ("legacy".equals(state)) {
                    statusFor(myId, "Mengirim ke " + host + " tanpa konfirmasi. Pakai server_vjoy_v5.py.");
                } else {
                    statusFor(myId, "Menyambung ke " + host + " (" + how + ")...");
                }
            }

            // PC hilang: cari ulang otomatis (IP bisa berubah)
            if ("lost".equals(state) && now - lastRediscover > 8000) {
                lastRediscover = now;
                final int id = myId;
                runOnUiThread(new Runnable() {
                    public void run() {
                        if (connected && sendId.get() == id) startDiscovery();
                    }
                });
            }
        }

        if (socket != null) socket.close();
    }

    // ================= SIKLUS HIDUP APP =================

    @Override
    protected void onResume() {
        super.onResume();
        paused = false;
        if (!connected && autoReconnect) {
            if (resumeHost != null) {
                String h = resumeHost;
                resumeHost = null;
                startSending(h); // sambung lagi ke PC yang sama, tanpa cari ulang
            } else {
                startDiscovery();
            }
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        // cuma kirim nilai netral, TIDAK memutus koneksi
        // (jadi tarik notifikasi / dialog sesaat tidak bikin putus)
        paused = true;
    }

    @Override
    protected void onStop() {
        super.onStop();
        findId.incrementAndGet();
        if (connected) {
            resumeHost = currentHost;
            stopSending();
            setStatus("Terputus sementara (app di background)");
        }
    }

    @Override
    protected void onDestroy() {
        sendId.incrementAndGet();
        findId.incrementAndGet();
        connected = false;
        super.onDestroy();
    }
}
