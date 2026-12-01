/* =====================================
   PENYIMPANAN PENGATURAN BERSAMA
   (aplikasi dan floating memakai 1 pengaturan)
===================================== */

function readSetting(key) {

    try {

        if (
            typeof AndroidBridge !== "undefined" &&
            AndroidBridge.getSetting
        ) {

            const value = AndroidBridge.getSetting(key);

            if (value) return value;
        }

    } catch (error) {

        console.log("[ETS2] Gagal membaca pengaturan native:", error);
    }

    try {

        return localStorage.getItem(key);

    } catch (error) {

        return null;
    }
}

function writeSetting(key, value) {

    try {

        if (
            typeof AndroidBridge !== "undefined" &&
            AndroidBridge.setSetting
        ) {

            AndroidBridge.setSetting(key, value);
        }

    } catch (error) {

        console.log("[ETS2] Gagal menyimpan pengaturan native:", error);
    }

    try {

        localStorage.setItem(key, value);

    } catch (error) {

        /* abaikan */
    }
}


/* =====================================
   BERANDA DAN KONEKSI PC
===================================== */

const homeScreen = document.getElementById("homeScreen");
const connectButton = document.getElementById("connectButton");
const wifiConnectButton = document.getElementById("wifiConnectButton");
const connectionStatus = document.getElementById("connectionStatus");
const connectionBadge = document.getElementById("connectionBadge");

const CONNECTION_MODE_KEY = "ets2_connection_mode";

let socket = null;
let isSearching = false;
let offlineMode = false;
let reconnecting = false;
let connectionMode = "usb";

const offlineButton = document.getElementById("offlineButton");
const backHomeButton = document.getElementById("backHomeButton");

function setConnectionStatus(message, state) {

    if (connectionStatus) {
        connectionStatus.textContent = message;
    }

    if (!connectionBadge) return;

    connectionBadge.className = "connection-badge";

    if (state === "searching") {

        connectionBadge.classList.add("searching");
        connectionBadge.textContent = "SEARCHING";

    } else if (state === "connected") {

        connectionBadge.classList.add("connected");
        connectionBadge.textContent = "CONNECTED";

    } else {

        connectionBadge.textContent = "DISCONNECTED";
    }
}

function getConnectButton(mode) {

    return mode === "wifi" ? wifiConnectButton : connectButton;
}

/* Label hanya tampil di tombol yang sedang dipakai (USB / WiFi). */
function setConnectButtonState(label, disabled) {

    [connectButton, wifiConnectButton].forEach(button => {

        if (!button) return;

        button.disabled = disabled;

        const span = button.querySelector("span");

        if (span) {

            span.textContent =
                button === getConnectButton(connectionMode)
                    ? label
                    : "SAMBUNGKAN PC";
        }
    });
}


/* =====================================
   PENCARIAN PC
===================================== */

function startPCDiscovery(mode) {

    mode = mode === "wifi" ? "wifi" : "usb";

    if (isSearching) return;

    if (socket && socket.readyState === WebSocket.OPEN) {

        showController();
        return;
    }

    if (typeof AndroidBridge === "undefined") {

        setConnectionStatus(
            "Fitur pencarian membutuhkan aplikasi Android.",
            "error"
        );

        return;
    }

    connectionMode = mode;

    writeSetting(CONNECTION_MODE_KEY, mode);

    isSearching = true;

    setConnectButtonState("MENCARI PC...", true);

    setConnectionStatus(
        mode === "wifi"
            ? "Mencari komputer melalui WiFi..."
            : "Mencari komputer melalui USB tethering...",
        "searching"
    );

    console.log("[ETS2] Memulai pencarian PC:", mode);

    try {

        if (AndroidBridge.startDiscoveryMode) {

            AndroidBridge.startDiscoveryMode(mode);

        } else {

            AndroidBridge.startDiscovery();
        }

    } catch (error) {

        console.error("[ETS2] Discovery gagal:", error);

        isSearching = false;

        setConnectButtonState("SAMBUNGKAN PC", false);

        setConnectionStatus(
            "Gagal memulai pencarian PC.",
            "error"
        );
    }
}

if (connectButton) {
    connectButton.addEventListener("click", () => startPCDiscovery("usb"));
}

if (wifiConnectButton) {
    wifiConnectButton.addEventListener("click", () => startPCDiscovery("wifi"));
}


/* =====================================
   MODE OFFLINE
===================================== */

if (offlineButton) {

    offlineButton.addEventListener("click", () => {

        offlineMode = true;
        isSearching = false;

        if (socket) {
            socket.close();
            socket = null;
        }

        setConnectButtonState("SAMBUNGKAN PC", false);

        setConnectionStatus(
            "Mode offline aktif. Controller siap digunakan.",
            "error"
        );

        document.body.classList.add("offline-mode");

        showController();

        console.log("[ETS2] Mode offline aktif");
    });
}


/* =====================================
   KEMBALI KE BERANDA
===================================== */

if (backHomeButton) {

    backHomeButton.addEventListener("click", () => {

        if (document.body.classList.contains("overlay-mode")) return;

        if (editMode) {
            exitEditMode();
        }

        if (
            typeof steeringSettingsPanel !== "undefined" &&
            steeringSettingsPanel
        ) {
            steeringSettingsPanel.hidden = true;
        }

        offlineMode = false;

        document.body.classList.remove("offline-mode");
        document.body.classList.add("home-screen");

        console.log("[ETS2] Kembali ke beranda");
    });
}


/* =====================================
   PC DITEMUKAN
===================================== */

window.onPCFound = function(ip) {

    if (offlineMode || !isSearching) return;

    isSearching = false;

    setConnectionStatus(
        "PC ditemukan: " + ip + ". Menghubungkan...",
        "searching"
    );

    setConnectButtonState("MENGHUBUNGKAN...", true);

    console.log("[ETS2] PC ditemukan:", ip);

    connectToPC(ip);
};


/* =====================================
   PC TIDAK DITEMUKAN
===================================== */

window.onPCNotFound = function() {

    if (offlineMode || !isSearching) return;

    isSearching = false;

    setConnectButtonState("COBA LAGI", false);

    setConnectionStatus(
        connectionMode === "wifi"
            ? "PC tidak ditemukan. Periksa WiFi dan server PC."
            : "PC tidak ditemukan. Periksa USB tethering dan server PC.",
        "error"
    );

    console.warn("[ETS2] PC tidak ditemukan");
};


/* =====================================
   KONEKSI WEBSOCKET
===================================== */

function connectToPC(ip, port = 8765) {

    if (socket) {

        try {
            socket.close();
        } catch (error) {
            console.warn(error);
        }

        socket = null;
    }

    reconnecting = false;

    console.log(
        "[ETS2] Membuka WebSocket:",
        "ws://" + ip + ":" + port
    );

    try {

        socket = new WebSocket(`ws://${ip}:${port}`);

    } catch (error) {

        console.error("[ETS2] Gagal membuat WebSocket:", error);

        setConnectionStatus(
            "Gagal membuat koneksi WebSocket.",
            "error"
        );

        setConnectButtonState("COBA LAGI", false);

        return;
    }

    const currentSocket = socket;

    currentSocket.onopen = () => {

        if (socket !== currentSocket) return;

        console.log("[ETS2] WebSocket TERHUBUNG:", ip);
        console.log("[ETS2] URL:", currentSocket.url);

        setConnectionStatus(
            "Berhasil terhubung ke PC!",
            "connected"
        );

        setConnectButtonState("TERHUBUNG", false);

        showController();
    };

    currentSocket.onclose = event => {

        if (socket !== currentSocket) return;

        console.warn(
            "[ETS2] WebSocket terputus:",
            event.code,
            event.reason
        );

        setConnectionStatus(
            "Koneksi ke PC terputus.",
            "error"
        );

        setConnectButtonState("COBA LAGI", false);
    };

    currentSocket.onerror = error => {

        console.error("[ETS2] WebSocket error:", error);

        setConnectionStatus(
            "Terjadi kesalahan koneksi WebSocket.",
            "error"
        );
    };
}

window.connectToPC = connectToPC;


/* =====================================
   LINK SOSIAL MEDIA (URL tidak ditampilkan)
===================================== */

document.querySelectorAll(".social-pill[data-social]").forEach(pill => {

    pill.addEventListener("click", () => {

        try {

            if (
                typeof AndroidBridge !== "undefined" &&
                AndroidBridge.openSocial
            ) {

                AndroidBridge.openSocial(
                    pill.getAttribute("data-social")
                );
            }

        } catch (error) {

            console.error("[ETS2] Gagal membuka sosial media:", error);
        }
    });
});


/* =====================================
   MASUK KE LAYAR KONTROL
===================================== */

function showController() {

    document.body.classList.remove("home-screen");

    initializeHUD();

    updateOverlayTouchRegion();
}


/* =====================================
   WEBSOCKET OUTPUT
===================================== */

function sendJSON(data) {

    if (offlineMode) {

        console.log("[ETS2] Offline mode:", data);

        return;
    }

    if (!socket) {

        console.warn(
            "[ETS2] WebSocket belum dibuat:",
            data
        );

        return;
    }

    if (socket.readyState !== WebSocket.OPEN) {

        console.warn(
            "[ETS2] WebSocket belum OPEN. Status:",
            socket.readyState,
            data
        );

        return;
    }

    try {

        const message = JSON.stringify(data);

        socket.send(message);

        console.log("[ETS2] Data terkirim:", message);

    } catch (error) {

        console.error(
            "[ETS2] Gagal mengirim data:",
            error
        );
    }
}


/* =====================================
   HUD ELEMENTS
===================================== */

const steeringContainer = document.getElementById("steering-container");
const steeringWheel = document.getElementById("steeringWheel");

const transmission = document.getElementById("transmissionImage");
const gearKnob = document.getElementById("gearKnob");

const editToggle = document.getElementById("editToggle");
const editToggleLabel = document.getElementById("editToggleLabel");
const finishEdit = document.getElementById("finishEdit");
const resetHud = document.getElementById("resetHud");
const resizeHandle = document.getElementById("resizeHandle");

const hudItems = [
    "steering-container",
    "transmissionImage",
    "clutchWrapper",
    "brakeWrapper",
    "gasWrapper",
    "clutchPercent",
    "brakePercent",
    "gasPercent",
    "leftSignal",
    "rightSignal",
    "wiperButton",
    "lightButton",
    "engineStartButton",
    "handbrakeButton",
    "highBeamButton",
    "hazardButton"
];

const hudElements = {};

hudItems.forEach(id => {

    hudElements[id] = document.getElementById(id);

});


/* =====================================
   CUSTOM STEERING ROTATION SETTINGS
===================================== */

let steeringLeftLimit = 450;
let steeringRightLimit = 450;

const STEERING_SETTINGS_KEY = "ets2_steering_settings";

function loadSteeringSettings() {

    try {

        const saved = readSetting(
            STEERING_SETTINGS_KEY
        );

        if (!saved) return;

        const settings = JSON.parse(saved);

        if (
            Number.isInteger(settings.left) &&
            settings.left >= 90 &&
            settings.left <= 1080
        ) {
            steeringLeftLimit = settings.left;
        }

        if (
            Number.isInteger(settings.right) &&
            settings.right >= 90 &&
            settings.right <= 1080
        ) {
            steeringRightLimit = settings.right;
        }

    } catch (error) {

        console.log(
            "[ETS2] Gagal memuat pengaturan setir:",
            error
        );
    }
}

function saveSteeringSettingsToStorage() {

    try {

        writeSetting(
            STEERING_SETTINGS_KEY,
            JSON.stringify({
                left: steeringLeftLimit,
                right: steeringRightLimit
            })
        );

    } catch (error) {

        console.log(
            "[ETS2] Gagal menyimpan pengaturan setir:",
            error
        );
    }
}

loadSteeringSettings();


/* =====================================
   OVERLAY TOUCH REGION SYNC
===================================== */

let touchRegionFrame = null;

function updateOverlayTouchRegion() {

    if (
        !document.body.classList.contains("overlay-mode") ||
        typeof AndroidBridge === "undefined" ||
        !AndroidBridge.setTouchableRects
    ) {
        return;
    }

    if (touchRegionFrame !== null) {
        cancelAnimationFrame(touchRegionFrame);
    }

    touchRegionFrame = requestAnimationFrame(() => {

        touchRegionFrame = null;

        const ids = [
            "steering-container",
            "transmissionImage",
            "clutchWrapper",
            "brakeWrapper",
            "gasWrapper",
            "leftSignal",
            "rightSignal",
            "wiperButton",
            "lightButton",
            "engineStartButton",
            "handbrakeButton",
            "highBeamButton",
            "hazardButton",
            "hud-toolbar",
            "settingsToggle",
            "settingsMenu",
            "resizeHandle",
            "steeringSettingsButton",
            "steeringSettingsPanel"
        ];

        const rectangles = [];

        ids.forEach(id => {

            const element = document.getElementById(id);

            if (!element) return;

            const rect = element.getBoundingClientRect();

            const style = getComputedStyle(element);

            if (
                rect.width <= 0 ||
                rect.height <= 0 ||
                style.display === "none" ||
                style.visibility === "hidden"
            ) {
                return;
            }

            rectangles.push({

                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom

            });
        });

        try {

            AndroidBridge.setTouchableRects(
                JSON.stringify(rectangles)
            );

        } catch (error) {

            console.log(
                "[ETS2] Gagal memperbarui touch region:",
                error
            );
        }
    });
}


/* =====================================
   HUD STATE
===================================== */

let editMode = false;
let selectedItem = null;
let dragData = null;

const defaultPositions = {};

const hudData = {
    positions: {},
    sizes: {}
};


/* =====================================
   DEFAULT LAYOUT
===================================== */

function getDefaultLayout() {

    const clutchRect =
        hudElements.clutchWrapper.getBoundingClientRect();

    const brakeRect =
        hudElements.brakeWrapper.getBoundingClientRect();

    const gasRect =
        hudElements.gasWrapper.getBoundingClientRect();

    const W = window.innerWidth;
    const H = window.innerHeight;

    /* Kelompok tombol bawah tengah:
       sein kiri | starter | handbrake | sein kanan */
    const bottomX = W / 2 - 127;

    /* Kelompok tombol atas tengah:
       wiper | lampu | lampu jauh | hazard */
    const topX = W / 2 - 132;

    return {

        "steering-container": {
            x: 24,
            y: H - 150
        },

        "transmissionImage": {
            x: W - 167,
            y: H - 250
        },

        "clutchWrapper": {
            x: clutchRect.left,
            y: clutchRect.top
        },

        "brakeWrapper": {
            x: brakeRect.left,
            y: brakeRect.top
        },

        "gasWrapper": {
            x: gasRect.left,
            y: gasRect.top
        },

        "clutchPercent": {
            x: clutchRect.left + 5,
            y: clutchRect.top + 30
        },

        "brakePercent": {
            x: brakeRect.left + 5,
            y: brakeRect.top + 30
        },

        "gasPercent": {
            x: gasRect.left + 5,
            y: gasRect.top + 30
        },

        "leftSignal": {
            x: bottomX,
            y: H - 76
        },

        "engineStartButton": {
            x: bottomX + 58,
            y: H - 84
        },

        "handbrakeButton": {
            x: bottomX + 132,
            y: H - 84
        },

        "rightSignal": {
            x: bottomX + 206,
            y: H - 76
        },

        "wiperButton": {
            x: topX,
            y: 14
        },

        "lightButton": {
            x: topX + 75,
            y: 14
        },

        "highBeamButton": {
            x: topX + 150,
            y: 14
        },

        "hazardButton": {
            x: topX + 212,
            y: 14
        }
    };
}


/* =====================================
   INITIALIZE HUD
===================================== */

let hudInitialized = false;

function initializeHUD() {

    if (hudInitialized) {

        updateOverlayTouchRegion();

        return;
    }

    hudInitialized = true;

    const defaults = getDefaultLayout();

    hudItems.forEach(id => {

        const element = hudElements[id];

        if (!element) return;

        const rect = element.getBoundingClientRect();

        defaultPositions[id] = defaults[id] || {

            x: rect.left,
            y: rect.top

        };

        element.style.position = "fixed";

        element.style.left =
            defaultPositions[id].x + "px";

        element.style.top =
            defaultPositions[id].y + "px";

        element.style.right = "auto";
        element.style.bottom = "auto";

        hudData.positions[id] = {

            x: defaultPositions[id].x,
            y: defaultPositions[id].y

        };

        hudData.sizes[id] = 1;

    });

    loadHUD();

    updateOverlayTouchRegion();
}


/* =====================================
   SAVE AND LOAD HUD
===================================== */

const HUD_LAYOUT_KEY = "ets2_hud_layout";

function saveHUD() {

    try {

        const width = window.innerWidth || 1;
        const height = window.innerHeight || 1;

        const positions = {};

        hudItems.forEach(id => {

            const p = hudData.positions[id];

            if (!p) return;

            positions[id] = {
                x: p.x / width,
                y: p.y / height
            };
        });

        writeSetting(
            HUD_LAYOUT_KEY,
            JSON.stringify({
                v: 2,
                positions: positions,
                sizes: hudData.sizes
            })
        );

    } catch (error) {

        console.log("[ETS2] Gagal menyimpan HUD:", error);
    }
}

function loadHUD() {

    try {

        const saved = readSetting(HUD_LAYOUT_KEY);

        if (!saved) return;

        const data = JSON.parse(saved);

        const width = window.innerWidth || 1;
        const height = window.innerHeight || 1;

        /* v2 = posisi relatif (0..1), lama = piksel */
        const relative = data.v === 2;

        hudItems.forEach(id => {

            const element = hudElements[id];

            if (!element) return;

            if (data.positions && data.positions[id]) {

                const p = data.positions[id];

                if (
                    Number.isFinite(p.x) &&
                    Number.isFinite(p.y)
                ) {

                    let x = relative ? p.x * width : p.x;
                    let y = relative ? p.y * height : p.y;

                    x = Math.max(0, Math.min(width - 20, x));
                    y = Math.max(0, Math.min(height - 20, y));

                    hudData.positions[id] = {

                        x: x,
                        y: y

                    };

                    element.style.left = x + "px";
                    element.style.top = y + "px";
                }
            }

            if (
                data.sizes &&
                Number.isFinite(data.sizes[id])
            ) {

                const size = Math.max(
                    0.5,
                    Math.min(2, data.sizes[id])
                );

                hudData.sizes[id] = size;

                applySize(id);
            }
        });

    } catch (error) {

        console.log("[ETS2] Gagal memuat HUD:", error);
    }
}

/* Dipanggil native saat aplikasi kembali aktif,
   agar HUD sama dengan yang diubah di mode floating. */
window.reloadHudSettings = function() {

    if (!hudInitialized || editMode) return;

    loadSteeringSettings();

    loadHUD();

    if (typeof updateResizeHandle === "function") {
        updateResizeHandle();
    }

    updateOverlayTouchRegion();
};


/* =====================================
   RESIZE HUD
===================================== */

function applySize(id) {

    const element = hudElements[id];

    if (!element) return;

    const size = hudData.sizes[id] || 1;

    element.style.transform = `scale(${size})`;

    element.style.transformOrigin = "top left";
}

function updateResizeHandle() {

    if (!editMode || !selectedItem) {

        resizeHandle.classList.remove("visible");

        return;
    }

    const rect =
        hudElements[selectedItem].getBoundingClientRect();

    resizeHandle.style.left =
        (rect.right - 12) + "px";

    resizeHandle.style.top =
        (rect.bottom - 12) + "px";

    resizeHandle.classList.add("visible");
}


/* =====================================
   SELECT AND DRAG HUD
===================================== */

function selectHUD(id) {

    selectedItem = id;

    hudItems.forEach(item => {

        hudElements[item].classList.toggle(
            "selected",
            item === id
        );
    });

    updateResizeHandle();

    updateOverlayTouchRegion();
}

function startDragging(id, event) {

    if (!editMode) return;

    event.preventDefault();
    event.stopPropagation();

    selectHUD(id);

    const rect =
        hudElements[id].getBoundingClientRect();

    dragData = {

        type: "move",
        id: id,
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top

    };
}

hudItems.forEach(id => {

    if (!hudElements[id]) return;

    hudElements[id].addEventListener(
        "pointerdown",
        event => {

            if (!editMode) return;

            startDragging(id, event);
        }
    );
});


/* =====================================
   RESIZE HANDLE
===================================== */

resizeHandle.addEventListener("pointerdown", event => {

    if (!editMode || !selectedItem) return;

    event.preventDefault();
    event.stopPropagation();

    dragData = {

        type: "resize",
        id: selectedItem,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startSize: hudData.sizes[selectedItem]

    };

    resizeHandle.setPointerCapture(event.pointerId);
});


/* =====================================
   HUD POINTER MOVEMENT
===================================== */

window.addEventListener("pointermove", event => {

    if (!editMode || !dragData) return;

    if (event.pointerId !== dragData.pointerId) return;

    event.preventDefault();

    const id = dragData.id;

    const element = hudElements[id];

    if (dragData.type === "move") {

        const rect = element.getBoundingClientRect();

        let x = event.clientX - dragData.offsetX;

        let y = event.clientY - dragData.offsetY;

        x = Math.max(
            0,
            Math.min(window.innerWidth - rect.width, x)
        );

        y = Math.max(
            0,
            Math.min(window.innerHeight - rect.height, y)
        );

        element.style.left = x + "px";
        element.style.top = y + "px";

        hudData.positions[id] = {
            x,
            y
        };

        updateResizeHandle();

        updateOverlayTouchRegion();
    }

    if (dragData.type === "resize") {

        const dx = event.clientX - dragData.startX;

        const dy = event.clientY - dragData.startY;

        let size =
            dragData.startSize + (dx + dy) / 250;

        size = Math.max(
            0.5,
            Math.min(2, size)
        );

        hudData.sizes[id] = size;

        applySize(id);

        updateResizeHandle();

        updateOverlayTouchRegion();
    }
});


function stopDragging(event) {

    if (!dragData) return;

    if (
        event &&
        event.pointerId !== dragData.pointerId
    ) {
        return;
    }

    dragData = null;

    saveHUD();

    updateResizeHandle();

    updateOverlayTouchRegion();
}

window.addEventListener("pointerup", stopDragging);

window.addEventListener("pointercancel", stopDragging);


/* =====================================
   EDIT MODE
===================================== */

function enterEditMode() {

    editMode = true;

    document.body.classList.add("editing");

    if (
        typeof AndroidBridge !== "undefined" &&
        AndroidBridge.setEditMode
    ) {

        AndroidBridge.setEditMode(true);
    }

    editToggle.title = "Keluar dari Edit HUD";

    if (editToggleLabel) {
        editToggleLabel.textContent = "SELESAI EDIT";
    }

    selectHUD("steering-container");

    updateOverlayTouchRegion();
}

function exitEditMode() {

    editMode = false;

    dragData = null;

    document.body.classList.remove("editing");

    if (
        typeof AndroidBridge !== "undefined" &&
        AndroidBridge.setEditMode
    ) {

        AndroidBridge.setEditMode(false);
    }

    editToggle.title = "Edit HUD";

    if (editToggleLabel) {
        editToggleLabel.textContent = "EDIT HUD";
    }

    hudItems.forEach(id => {

        hudElements[id].classList.remove("selected");

    });

    selectedItem = null;

    resizeHandle.classList.remove("visible");

    saveHUD();

    updateOverlayTouchRegion();
}

editToggle.addEventListener("click", () => {

    if (editMode) {

        exitEditMode();

    } else {

        enterEditMode();
    }
});

finishEdit.addEventListener("click", () => {

    if (editMode) {
        exitEditMode();
    }
});


/* =====================================
   RESET HUD
===================================== */

resetHud.addEventListener("click", () => {

    if (!editMode) return;

    hudItems.forEach(id => {

        const position = defaultPositions[id];

        hudData.positions[id] = {

            x: position.x,
            y: position.y

        };

        hudData.sizes[id] = 1;

        hudElements[id].style.left =
            position.x + "px";

        hudElements[id].style.top =
            position.y + "px";

        applySize(id);
    });

    saveHUD();

    if (selectedItem) {
        selectHUD(selectedItem);
    }

    updateOverlayTouchRegion();
});


/* =====================================
   STEERING
===================================== */

let currentRotation = 0;
let lastAngle = 0;
let isSteering = false;
let returnAnimation = null;

function getAngle(event) {

    const rect =
        steeringContainer.getBoundingClientRect();

    return Math.atan2(

        event.clientY - (
            rect.top + rect.height / 2
        ),

        event.clientX - (
            rect.left + rect.width / 2
        )

    ) * 180 / Math.PI;
}

steeringContainer.addEventListener("pointerdown", event => {

    if (editMode) return;

    event.preventDefault();

    isSteering = true;

    if (returnAnimation) {

        cancelAnimationFrame(returnAnimation);

        returnAnimation = null;
    }

    lastAngle = getAngle(event);

    steeringContainer.setPointerCapture(event.pointerId);
});

steeringContainer.addEventListener("pointermove", event => {

    if (!isSteering || editMode) return;

    event.preventDefault();

    const angle = getAngle(event);

    let difference = angle - lastAngle;

    if (difference > 180) difference -= 360;

    if (difference < -180) difference += 360;

    currentRotation += difference;

    currentRotation = Math.max(
        -steeringLeftLimit,
        Math.min(steeringRightLimit, currentRotation)
    );

    lastAngle = angle;

    updateSteering();
});

function stopSteering() {

    if (!isSteering) return;

    isSteering = false;

    returnToCenter();
}

steeringContainer.addEventListener("pointerup", stopSteering);

steeringContainer.addEventListener("pointercancel", stopSteering);

function updateSteering() {

    steeringWheel.style.transform =
        `rotate(${currentRotation}deg)`;

    let steerValue;

    if (currentRotation < 0) {

        steerValue = Math.round(
            (currentRotation / steeringLeftLimit) * 1000
        );

    } else if (currentRotation > 0) {

        steerValue = Math.round(
            (currentRotation / steeringRightLimit) * 1000
        );

    } else {

        steerValue = 0;
    }

    sendJSON({
        steer: steerValue
    });
}

function returnToCenter() {

    let previousTime = 0;

    function animate(time) {

        if (isSteering) return;

        if (!previousTime) previousTime = time;

        const delta = time - previousTime;

        previousTime = time;

        currentRotation *= Math.pow(
            0.90,
            delta / 16.67
        );

        if (Math.abs(currentRotation) < 0.5) {
            currentRotation = 0;
        }

        updateSteering();

        if (currentRotation !== 0) {

            returnAnimation =
                requestAnimationFrame(animate);

        } else {

            returnAnimation = null;
        }
    }

    returnAnimation = requestAnimationFrame(animate);
}


/* =====================================
   STEERING SETTINGS PANEL
===================================== */

const steeringSettingsButton =
    document.getElementById("steeringSettingsButton");

const steeringSettingsPanel =
    document.getElementById("steeringSettingsPanel");

const steeringLeftInput =
    document.getElementById("steeringLeftInput");

const steeringRightInput =
    document.getElementById("steeringRightInput");

const saveSteeringSettings =
    document.getElementById("saveSteeringSettings");

const closeSteeringSettings =
    document.getElementById("closeSteeringSettings");


function refreshSteeringSettingsInputs() {

    steeringLeftInput.value = steeringLeftLimit;

    steeringRightInput.value = steeringRightLimit;
}


function openSteeringSettings() {

    refreshSteeringSettingsInputs();

    steeringSettingsPanel.hidden = false;

    updateOverlayTouchRegion();
}


function closeSteeringSettingsPanel() {

    steeringSettingsPanel.hidden = true;

    updateOverlayTouchRegion();
}


steeringSettingsButton.addEventListener("click", () => {

    if (steeringSettingsPanel.hidden) {

        openSteeringSettings();

    } else {

        closeSteeringSettingsPanel();
    }
});


closeSteeringSettings.addEventListener("click", () => {

    closeSteeringSettingsPanel();
});


saveSteeringSettings.addEventListener("click", () => {

    const leftValue = Number(steeringLeftInput.value);

    const rightValue = Number(steeringRightInput.value);

    const validLeft =
        Number.isInteger(leftValue) &&
        leftValue >= 90 &&
        leftValue <= 1080;

    const validRight =
        Number.isInteger(rightValue) &&
        rightValue >= 90 &&
        rightValue <= 1080;

    if (!validLeft || !validRight) {

        alert(
            "Masukkan derajat antara 90 sampai 1080 untuk kedua arah."
        );

        return;
    }

    steeringLeftLimit = leftValue;

    steeringRightLimit = rightValue;

    saveSteeringSettingsToStorage();

    /*
       Jika batas baru lebih kecil dari posisi setir
       saat ini, posisi setir disesuaikan agar tetap
       berada dalam batas yang baru.
    */

    currentRotation = Math.max(
        -steeringLeftLimit,
        Math.min(steeringRightLimit, currentRotation)
    );

    updateSteering();

    closeSteeringSettingsPanel();

    console.log(
        "[ETS2] Pengaturan setir disimpan:",
        {
            left: steeringLeftLimit,
            right: steeringRightLimit
        }
    );
});


/* =====================================
   PEDALS
===================================== */

const pedalList = [

    {
        id: "gas",
        wrapper: hudElements.gasWrapper,
        percent: hudElements.gasPercent,
        value: 0
    },

    {
        id: "brake",
        wrapper: hudElements.brakeWrapper,
        percent: hudElements.brakePercent,
        value: 0
    },

    {
        id: "clutch",
        wrapper: hudElements.clutchWrapper,
        percent: hudElements.clutchPercent,
        value: 0
    }

];

function updatePedal(pedal, value) {

    pedal.value = Math.max(
        0,
        Math.min(100, Math.round(value))
    );

    pedal.percent.textContent =
        pedal.value + "%";

    const data = {};

    data[pedal.id] = pedal.value;

    sendJSON(data);
}

pedalList.forEach(pedal => {

    let active = false;

    function calculateValue(event) {

        const rect =
            pedal.wrapper.getBoundingClientRect();

        let percentage =
            (rect.bottom - event.clientY) /
            rect.height * 100;

        percentage = Math.max(
            0,
            Math.min(100, percentage)
        );

        updatePedal(pedal, percentage);
    }

    pedal.wrapper.addEventListener("pointerdown", event => {

        if (editMode) return;

        event.preventDefault();

        active = true;

        pedal.wrapper.classList.add("active");

        pedal.wrapper.setPointerCapture(event.pointerId);

        calculateValue(event);
    });

    pedal.wrapper.addEventListener("pointermove", event => {

        if (!active || editMode) return;

        event.preventDefault();

        calculateValue(event);
    });

    function releasePedal() {

        if (!active) return;

        active = false;

        pedal.wrapper.classList.remove("active");

        updatePedal(pedal, 0);
    }

    pedal.wrapper.addEventListener("pointerup", releasePedal);

    pedal.wrapper.addEventListener(
        "pointercancel",
        releasePedal
    );
});


/* =====================================
   TRANSMISSION H-PATTERN
===================================== */

/* Sisi kiri-kanan gambar transmisi dipangkas (lihat style.css).
   Posisi X pada gambar asli dipetakan ke area yang terlihat. */
const TRANSMISSION_CROP_X = 0.0385;

function cropX(x) {

    return Math.round(
        (x - TRANSMISSION_CROP_X) /
        (1 - 2 * TRANSMISSION_CROP_X) * 10000
    ) / 10000;
}

const gearPositions = {

    "R": [cropX(0.133), 0.911],
    "1": [cropX(0.378), 0.079],
    "2": [cropX(0.378), 0.911],
    "3": [cropX(0.628), 0.079],
    "4": [cropX(0.628), 0.911],
    "5": [cropX(0.872), 0.079],
    "6": [cropX(0.872), 0.911]

};

const shiftTracks = [

    [[cropX(0.133), 0.5], [cropX(0.872), 0.5]],

    [[cropX(0.133), 0.5], [cropX(0.133), 0.911]],

    [[cropX(0.378), 0.079], [cropX(0.378), 0.911]],

    [[cropX(0.628), 0.079], [cropX(0.628), 0.911]],

    [[cropX(0.872), 0.079], [cropX(0.872), 0.911]]

];

const neutralPosition = [cropX(0.628), 0.5];

let currentGear = "N";
let shifting = false;

let knobX = neutralPosition[0];
let knobY = neutralPosition[1];

function setKnobPosition(x, y, animated = false) {

    knobX = x;

    knobY = y;

    gearKnob.style.transition = animated

        ? "left 0.18s cubic-bezier(.2,.8,.3,1), top 0.18s cubic-bezier(.2,.8,.3,1)"

        : "none";

    gearKnob.style.left = (x * 100) + "%";

    gearKnob.style.top = (y * 100) + "%";
}

function nearestTrackPoint(x, y) {

    const rect =
        transmission.getBoundingClientRect();

    const px = x * rect.width;

    const py = y * rect.height;

    let best = null;

    let bestDistance = Infinity;

    shiftTracks.forEach(track => {

        const a = track[0];

        const b = track[1];

        const ax = a[0] * rect.width;

        const ay = a[1] * rect.height;

        const bx = b[0] * rect.width;

        const by = b[1] * rect.height;

        const dx = bx - ax;

        const dy = by - ay;

        const length = dx * dx + dy * dy;

        let t = (

            (px - ax) * dx +
            (py - ay) * dy

        ) / length;

        t = Math.max(
            0,
            Math.min(1, t)
        );

        const nx = ax + t * dx;

        const ny = ay + t * dy;

        const distance = Math.hypot(
            px - nx,
            py - ny
        );

        if (distance < bestDistance) {

            bestDistance = distance;

            best = [

                nx / rect.width,
                ny / rect.height

            ];
        }
    });

    return best;
}

function selectNearestGear(x, y) {

    const rect =
        transmission.getBoundingClientRect();

    const targets = {

        "N": neutralPosition,

        ...gearPositions

    };

    let selected = "N";

    let bestDistance = Infinity;

    Object.entries(targets).forEach(([gear, position]) => {

        const dx =
            (x - position[0]) * rect.width;

        const dy =
            (y - position[1]) * rect.height;

        const distance = Math.hypot(dx, dy);

        if (distance < bestDistance) {

            bestDistance = distance;

            selected = gear;
        }
    });

    const snapRange =
        Math.min(rect.width, rect.height) * 0.48;

    if (bestDistance <= snapRange) {

        return selected;
    }

    return "N";
}

function sendGear(gear) {

    if (gear === currentGear) return;

    currentGear = gear;

    sendJSON({

        gear: gear

    });

    console.log("[ETS2] Gigi dipilih:", gear);
}

gearKnob.addEventListener("pointerdown", event => {

    if (editMode) return;

    event.preventDefault();

    event.stopPropagation();

    shifting = true;

    gearKnob.style.transition = "none";

    gearKnob.setPointerCapture(event.pointerId);
});

gearKnob.addEventListener("pointermove", event => {

    if (!shifting || editMode) return;

    event.preventDefault();

    const rect =
        transmission.getBoundingClientRect();

    let x =
        (event.clientX - rect.left) / rect.width;

    let y =
        (event.clientY - rect.top) / rect.height;

    x = Math.max(0, Math.min(1, x));

    y = Math.max(0, Math.min(1, y));

    const point = nearestTrackPoint(x, y);

    if (point) {

        setKnobPosition(
            point[0],
            point[1]
        );
    }
});

function releaseGear() {

    if (!shifting) return;

    shifting = false;

    const gear =
        selectNearestGear(knobX, knobY);

    if (gear === "N") {

        setKnobPosition(
            neutralPosition[0],
            neutralPosition[1],
            true
        );

        sendGear("N");

    } else {

        const position = gearPositions[gear];

        setKnobPosition(
            position[0],
            position[1],
            true
        );

        sendGear(gear);
    }
}

gearKnob.addEventListener("pointerup", releaseGear);

gearKnob.addEventListener("pointercancel", releaseGear);

setKnobPosition(
    neutralPosition[0],
    neutralPosition[1]
);


/* =====================================
   SEIN KIRI DAN KANAN
===================================== */

let leftSignalState = false;
let rightSignalState = false;

function setSignalVisual(id, state) {

    hudElements[id].classList.toggle("active", state);
}

function sendSignalOutput(id, value) {

    const controlName = id === "leftSignal"

        ? "left_signal"

        : "right_signal";

    sendJSON({

        control: controlName,
        value: value

    });

    console.log("[ETS2]", controlName, value);
}

/* Tampilan tetap bergantian ON/OFF, tetapi data yang dikirim
   setiap klik selalu sama dengan klik pertama. */

hudElements.leftSignal.addEventListener("click", () => {

    if (editMode) return;

    leftSignalState = !leftSignalState;

    rightSignalState = false;

    setSignalVisual("leftSignal", leftSignalState);
    setSignalVisual("rightSignal", rightSignalState);

    sendSignalOutput("leftSignal", true);

    sendSignalOutput("rightSignal", false);
});

hudElements.rightSignal.addEventListener("click", () => {

    if (editMode) return;

    rightSignalState = !rightSignalState;

    leftSignalState = false;

    setSignalVisual("leftSignal", leftSignalState);
    setSignalVisual("rightSignal", rightSignalState);

    sendSignalOutput("leftSignal", false);

    sendSignalOutput("rightSignal", true);
});


/* =====================================
   WIPER DAN LAMPU
===================================== */

let wiperMode = 0;

let lightMode = 0;

function updateVehicleButton(id, mode) {

    const element = hudElements[id];

    const controlName = id === "wiperButton"

        ? "wiper"

        : "light";

    element.classList.remove(
        "mode-1",
        "mode-2"
    );

    if (mode === 1) {

        element.classList.add("mode-1");

    }

    if (mode === 2) {

        element.classList.add("mode-2");

    }

    /* Tampilan tetap 3 mode (OFF / 1 / 2) lewat titik indikator,
       tetapi yang dikirim setiap ganti mode hanya SATU KALI TEKAN. */
    sendJSON({

        control: controlName,
        value: true

    });

    console.log(
        "[ETS2]",
        controlName,
        mode
    );
}

hudElements.wiperButton.addEventListener("click", () => {

    if (editMode) return;

    wiperMode = (wiperMode + 1) % 3;

    updateVehicleButton(
        "wiperButton",
        wiperMode
    );
});

hudElements.lightButton.addEventListener("click", () => {

    if (editMode) return;

    lightMode = (lightMode + 1) % 3;

    updateVehicleButton(
        "lightButton",
        lightMode
    );
});


/* =====================================
   STARTER MESIN
===================================== */

const engineStartButton =
    hudElements.engineStartButton;

let engineStarting = false;

engineStartButton.addEventListener("pointerdown", event => {

    if (editMode || engineStarting) return;

    event.preventDefault();

    engineStarting = true;

    engineStartButton.classList.add("pressed");

    engineStartButton.setPointerCapture(event.pointerId);

    sendJSON({

        control: "engine_start",
        value: true

    });

    console.log("[ETS2] Starter mesin: DITEKAN");
});

function releaseEngineStart() {

    if (!engineStarting) return;

    engineStarting = false;

    engineStartButton.classList.remove("pressed");

    sendJSON({

        control: "engine_start",
        value: false

    });

    console.log("[ETS2] Starter mesin: DILEPAS");
}

engineStartButton.addEventListener(
    "pointerup",
    releaseEngineStart
);

engineStartButton.addEventListener(
    "pointercancel",
    releaseEngineStart
);

window.addEventListener(
    "blur",
    releaseEngineStart
);


/* =====================================
   HANDBRAKE - TOGGLE
===================================== */

const handbrakeButton =
    hudElements.handbrakeButton;

let handbrakeActive = false;

handbrakeButton.addEventListener("click", () => {

    if (editMode) return;

    handbrakeActive = !handbrakeActive;

    handbrakeButton.classList.toggle(
        "pressed",
        handbrakeActive
    );

    /* data yang dikirim selalu sama setiap klik */
    sendJSON({

        control: "handbrake",
        value: true

    });

    console.log(
        "[ETS2] Handbrake:",
        handbrakeActive ? "ON" : "OFF"
    );
});


/* =====================================
   HAZARD DAN LAMPU JAUH
   (animasi dan fungsi seperti handbrake)
===================================== */

let hazardActive = false;
let highBeamActive = false;

hudElements.hazardButton.addEventListener("click", () => {

    if (editMode) return;

    hazardActive = !hazardActive;

    hudElements.hazardButton.classList.toggle(
        "pressed",
        hazardActive
    );

    /* data yang dikirim selalu sama setiap klik (sekali tekan) */
    sendJSON({

        control: "hazard",
        value: true

    });

    console.log(
        "[ETS2] Hazard:",
        hazardActive ? "ON" : "OFF"
    );
});

hudElements.highBeamButton.addEventListener("click", () => {

    if (editMode) return;

    highBeamActive = !highBeamActive;

    hudElements.highBeamButton.classList.toggle(
        "pressed",
        highBeamActive
    );

    sendJSON({

        control: "high_beam",
        value: true

    });

    console.log(
        "[ETS2] Lampu jauh:",
        highBeamActive ? "ON" : "OFF"
    );
});


/* =====================================
   MENU PENGATURAN (1 TOMBOL)
===================================== */

const settingsToggle = document.getElementById("settingsToggle");
const settingsMenu = document.getElementById("settingsMenu");

function setSettingsMenu(open) {

    if (!settingsMenu || !settingsToggle) return;

    settingsMenu.classList.toggle("open", open);
    settingsToggle.classList.toggle("active", open);

    updateOverlayTouchRegion();
}

if (settingsToggle && settingsMenu) {

    settingsToggle.addEventListener("click", () => {

        setSettingsMenu(
            !settingsMenu.classList.contains("open")
        );
    });

    /* memilih salah satu menu menutup pop-up */
    [backHomeButton, editToggle, steeringSettingsButton].forEach(button => {

        if (!button) return;

        button.addEventListener("click", () => {

            setSettingsMenu(false);
        });
    });
}


/* =====================================
   RESIZE WINDOW
===================================== */

window.addEventListener("resize", () => {

    updateResizeHandle();

    updateOverlayTouchRegion();
});


/* =====================================
   OVERLAY MODE
===================================== */

if (
    new URLSearchParams(window.location.search).get("overlay") === "1"
) {

    document.body.classList.add("overlay-mode");

    document.body.classList.remove("home-screen");

    showController();

    updateOverlayTouchRegion();

    window.setTimeout(() => {

        console.log(
            "[ETS2] Overlay aktif, memulai koneksi PC"
        );

        startPCDiscovery(
            readSetting(CONNECTION_MODE_KEY) === "wifi" ? "wifi" : "usb"
        );

    }, 500);

}