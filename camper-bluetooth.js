"use strict";
function renderMeasurementVisual(card, type, value, solarMaximum = 330) {
  const visual = card.querySelector(".measurement-visual");
  const known = typeof value === "number" && Number.isFinite(value) && (type === "temperature" || (value >= 0 &&
    (type === "solar" ? Number.isFinite(solarMaximum) && solarMaximum > 0 : type === "autarky" || value <= 100)));
  const low = known && (type === "gas" || type === "battery") && value < 20;
  card.classList.toggle("is-low", low);
  card.querySelector(".low-warning").hidden = !low;
  visual.classList.toggle("is-unknown", !known);
  visual.setAttribute("aria-label", !known ? "Noch kein verifizierter Messwert" :
    type === "solar" ? "Solarleistung: " + value.toLocaleString("de-DE") + " Watt" :
    type === "temperature" ? "Temperatur: " + value.toLocaleString("de-DE") + " Grad Celsius" :
    type === "autarky" ? "Autarkie: " + (value >= 7 ? "7 Tage oder mehr" : value.toLocaleString("de-DE", {maximumFractionDigits:1}) + " Tage") :
    "Fuellstand: " + value.toLocaleString("de-DE") + " Prozent");
  visual.querySelector("[data-unknown]").style.display = known ? "none" : "";
  if (type === "solar") {
    const sun = visual.querySelector("[data-sun]");
    const ratio = known ? Math.min(value / solarMaximum, 1) : 0;
    sun.setAttribute("transform", "scale(" + (known ? 0.4 + 0.6 * ratio : 0.55) + ")");
    sun.style.display = known && value === 0 ? "none" : "";
  } else {
    const height = {gas:45, battery:48, temperature:42, autarky:26}[type];
    // The thermometer scale spans -10 to 50 deg C; the hourglass is full at 7 days.
    const percent = type === "temperature" ? Math.min(Math.max((value + 10) / 60 * 100, 0), 100)
      : type === "autarky" ? Math.min(value / 7 * 100, 100) : value;
    const filled = known ? height * percent / 100 : 0;
    const level = visual.querySelector("[data-level]");
    level.setAttribute("y", String(height - filled));
    level.setAttribute("height", String(filled));
  }
}
(() => {
  // After the first scroll, the Bluetooth Browser (iOS) no longer lets the page return to the very top: it springs
  // back to a fixed offset (62 px on the tested iPhone, the notch height), hiding the heading. When scrolling up comes
  // to rest near the top, try to reach the top once; if the browser refuses, pad the page by the remaining offset.
  const probe = document.createElement("div");
  probe.className = "safe-area-probe";
  document.body.append(probe);
  let scheduled = false;
  let compensation = 0;
  let lastY = scrollY;
  let lastUpAt = 0;
  let probing = false;
  let settleTimer = null;
  let startValues = null;
  function updateNotch() {
    scheduled = false;
    document.documentElement.style.setProperty("--notch-fallback", compensation + "px");
    const info = document.getElementById("notch-diagnosis");
    if (!info) return;
    const values = "Seite " + Math.round(innerHeight) + " / Aussparung " + Math.round(probe.getBoundingClientRect().height) +
      " / Scroll " + Math.round(scrollY) + " / Kopf " + Math.round(document.querySelector("header")?.getBoundingClientRect().top ?? -1) +
      " / Ausgleich " + compensation;
    startValues ??= values;
    info.textContent = "Start: " + startValues + "\nJetzt: " + values;
  }
  const schedule = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(updateNotch); } };
  function settled() {
    if (probing) return;
    const y = scrollY;
    if (compensation && y <= 0) {
      // The browser lets the page reach the top again, so the padding is no longer needed.
      compensation = 0;
      schedule();
    } else if (!compensation && Date.now() - lastUpAt < 1800 && y > 2 && y <= 150) {
      probing = true;
      scrollTo(0, 0);
      setTimeout(() => {
        probing = false;
        const rest = Math.round(scrollY);
        if (rest > 2 && rest <= 150) { compensation = rest; schedule(); }
      }, 450);
    }
  }
  addEventListener("scroll", () => {
    // The browser's spring-back is a small downward move, so look at upward scrolling within the last moment.
    if (scrollY < lastY && !probing) lastUpAt = Date.now();
    lastY = scrollY;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(settled, 300);
    schedule();
  }, {passive:true});
  addEventListener("resize", schedule);
  addEventListener("orientationchange", schedule);
  updateNotch();
})();
(() => {
  const $ = id => document.getElementById(id);
  const types = ["gas", "battery", "temperature", "solar", "heater", "autarky"];
  const brands = {gas:"Gasolina", battery:"Snettbox", temperature:"Snettbox / 12-V-Seite", solar:"Dometic SC330", autarky:"aus Gas + Batterie"};
  const storageKey = "campblick.displays.v1";
  const unnamed = "Unbenanntes Bluetooth-Geraet";
  // Snettbox streams CR-terminated JSON over the Microchip transparent UART service (verified on device FW 1.18).
  const snettbox = {service:"49535343-fe7d-4ae5-8fa9-9fafd205e455", characteristic:"49535343-1e4d-4bd9-ba61-23c647249616"};
  // Gasolina ("UTS Tank Sensor"): 8-byte record 45 LL LL BB xx 00 00 TT; LLLL/10 = fill level in percent
  // (matches the app: 0x0183 = 38.7 % shown as 39 %), BB = sensor battery %, TT = deg C.
  const gasolina = {service:"00001102-0000-1000-8000-00805f9b34fb", characteristic:"00001102-0001-1000-8000-00805f9b34fb"};
  // FEFB (Stollmann Terminal I/O) is requested in advance for the planned SC330 solar evaluation.
  const services = [snettbox.service, gasolina.service, "0000fefb-0000-1000-8000-00805f9b34fb"];
  const knownNames = {battery:[{namePrefix:"Snettbox"}], gas:[{namePrefix:"@UTS"}, {name:"UTS Tank Sensor"}], solar:[{namePrefix:"SC330"}]};
  const states = new Map();
  const diagnosis = new Map();
  let displays = [];
  let selectedId = null;
  let storageValid = true;
  let connectingAll = false;
  let needsTap = false;
  let temperature = null;
  const bluetooth = navigator.bluetooth;
  const supported = window.isSecureContext && typeof bluetooth?.requestDevice === "function";
  // null = still checking; browsers without getAvailability are treated as available.
  let bluetoothAvailable = supported && typeof bluetooth.getAvailability === "function" ? null : supported;
  function errorText(error) {
    return error instanceof Error ? error.message : String(error);
  }
  function report(message) {
    $("display-error").textContent = message;
    $("display-error").hidden = false;
  }
  function save(next) {
    if (!storageValid) {
      report("Gespeicherte Konfiguration ist ungueltig. Vor Aenderungen die Browser-Daten sichern und korrigieren.");
      return false;
    }
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      displays = next;
      $("display-error").hidden = true;
      return true;
    } catch (error) {
      report("Konfiguration nicht gespeichert: " + errorText(error));
      return false;
    }
  }
  function validDisplay(item) {
    return item && typeof item.id === "string" && item.id.length > 0 &&
      types.includes(item.type) && typeof item.name === "string" && item.name.trim().length > 0 && item.name.length <= 32 &&
      (item.deviceId === undefined || typeof item.deviceId === "string") &&
      (item.deviceName === undefined || typeof item.deviceName === "string") &&
      (item.autoConnect === undefined || typeof item.autoConnect === "boolean");
  }
  try {
    const stored = localStorage.getItem(storageKey);
    const temperatureCard = {id:"default-temperature", type:"temperature", name:"Temperatur"};
    const heaterCard = {id:"default-heater", type:"heater", name:"Heizung"};
    const autarkyCard = {id:"default-autarky", type:"autarky", name:"Autarkie"};
    if (stored === null) {
      save([{id:"default-gas", type:"gas", name:"Gas"}, {id:"default-battery", type:"battery", name:"Batterie"},
        temperatureCard, {id:"default-solar", type:"solar", name:"Solar"}, autarkyCard, heaterCard]);
    } else {
      const parsed = JSON.parse(stored);
      if (!Array.isArray(parsed) || !parsed.every(validDisplay) || new Set(parsed.map(item => item.id)).size !== parsed.length) {
        throw new Error("Ungueltige Anzeigenkonfiguration");
      }
      displays = parsed;
      // One-time addition for existing setups; a later removal by the user is respected.
      if (!localStorage.getItem("campblick.temperatureAdded") && !parsed.some(item => item.type === "temperature")) {
        const next = [...parsed];
        const battery = next.findIndex(item => item.type === "battery");
        next.splice(battery < 0 ? next.length : battery + 1, 0, temperatureCard);
        save(next);
      }
      if (!localStorage.getItem("campblick.heaterAdded") && !displays.some(item => item.type === "heater")) {
        save([...displays, heaterCard]);
      }
      if (!localStorage.getItem("campblick.autarkyAdded") && !displays.some(item => item.type === "autarky")) {
        const next = [...displays];
        const heater = next.findIndex(item => item.type === "heater");
        next.splice(heater < 0 ? next.length : heater, 0, autarkyCard);
        save(next);
      }
    }
    localStorage.setItem("campblick.temperatureAdded", "1");
    localStorage.setItem("campblick.heaterAdded", "1");
    localStorage.setItem("campblick.autarkyAdded", "1");
  } catch (error) {
    storageValid = false;
    report("Anzeigen konnten nicht geladen werden: " + errorText(error) + ". Gespeicherte Daten wurden nicht ueberschrieben.");
  }
  function current() { return states.get(selectedId); }
  function connected(state) { return !!state.device?.gatt?.connected; }
  function updateCamper() {
    const assigned = [...states.values()].filter(state => state.display.deviceId);
    const connecting = connectingAll || assigned.some(state => state.busy);
    // offline (grey) -> ready (black) -> connecting (driving) -> connected (green)
    const mode = connecting ? "connecting"
      : assigned.length && assigned.every(connected) ? "connected"
      : supported && bluetoothAvailable === true && assigned.length ? "ready" : "offline";
    const brand = document.querySelector(".brand");
    brand.dataset.camper = mode;
    brand.classList.toggle("is-driving", connecting);
    $("connect-all").disabled = connecting;
    $("connect-all").setAttribute("aria-busy", String(connecting));
    $("connect-all").setAttribute("aria-label", {
      offline:!supported ? "Camper grau: Web Bluetooth nicht verfuegbar"
        : bluetoothAvailable === null ? "Camper grau: Bluetooth wird geprueft"
        : bluetoothAvailable === false ? "Camper grau: Bluetooth ist ausgeschaltet"
        : "Camper grau: noch kein Geraet zugeordnet",
      ready:"Camper bereit: tippen, um alle Geraete zu verbinden",
      connecting:"Camper faehrt: Geraete werden verbunden",
      connected:"Camper gruen: alle Geraete verbunden"
    }[mode]);
  }
  // The temperature card has no device of its own; it mirrors the 12 V side sensors of a live Snettbox.
  function renderTemperature(state) {
    const live = [...states.values()].some(other => other.display.type === "battery" && other.live && connected(other));
    const format = value => Math.round(value).toLocaleString("de-DE");
    state.card.querySelector(".status").textContent = live ? "Ueber Snettbox / Live-Daten" : "Snettbox nicht verbunden";
    state.card.querySelector(".device").textContent = brands.temperature;
    state.card.querySelector(".reading-value").textContent = temperature ? format(temperature.value) + " \u00b0C" : "\u2014";
    renderMeasurementVisual(state.card, "temperature", temperature?.value ?? null);
    state.card.querySelector("dd").textContent = temperature ? temperature.values.map(format).join(" / ") + " \u00b0C" : "\u2014";
    state.card.classList.toggle("is-stale", !!temperature && !live);
    state.card.querySelector(".updated").textContent = temperature
      ? "Stand: " + new Date(temperature.time).toLocaleTimeString("de-DE") : "Noch kein Messwert";
  }
  function refreshTemperature() {
    for (const state of states.values()) if (state.display.type === "temperature") renderTemperature(state);
  }
  // Level history of gas and battery for the autarky estimate; stays in this browser for 7 days. The app does not
  // have to run all the time: the net change between two readings a day apart is enough.
  const historyKey = "campblick.history.v1";
  const hour = 3600000;
  let history = {};
  try { history = JSON.parse(localStorage.getItem(historyKey) || "{}") || {}; } catch { history = {}; }
  function recordLevel(display, level) {
    const now = Date.now();
    let points = Array.isArray(history[display.id]) ? history[display.id] : [];
    const last = points[points.length - 1];
    // A clearly higher gas level means a new or refilled bottle: its history starts over.
    if (last && display.type === "gas" && level - last[1] >= 15) points = [];
    else if (last && now - last[0] < hour / 6 && Math.abs(level - last[1]) < 2) return;
    points = points.filter(point => now - point[0] < 7 * 24 * hour);
    points.push([now, level]);
    history[display.id] = points.slice(-1500);
    try { localStorage.setItem(historyKey, JSON.stringify(history)); } catch { /* estimate then only for this session */ }
  }
  // Net consumption in % per day over the last 24 to 48 hours of readings (solar charging is included for the battery).
  function consumption(id) {
    const points = history[id] || [];
    if (!points.length) return null;
    const last = points[points.length - 1];
    const first = points.find(point => last[0] - point[0] <= 48 * hour);
    const hours = (last[0] - first[0]) / hour;
    return {hours, level:last[1], perDay:hours >= 3 ? (first[1] - last[1]) / hours * 24 : null};
  }
  // The gas sensor cannot measure below about 10 %; the bottle is practically empty there (switch-over in the van).
  const gasReserve = 10;
  // Hours for which the level has stayed within +-1 point up to the latest reading.
  function unchangedHours(id) {
    const points = history[id] || [];
    if (points.length < 2) return 0;
    const last = points[points.length - 1];
    let since = last[0];
    for (let index = points.length - 1; index >= 0 && Math.abs(points[index][1] - last[1]) <= 1; index--) since = points[index][0];
    return (last[0] - since) / hour;
  }
  function formatDuration(days) {
    if (days === Infinity) return ["\u221e", ""];
    if (days >= 100) return ["99+", "Tage"];
    if (days >= 2) return [days.toLocaleString("de-DE", {maximumFractionDigits:1}), "Tage"];
    return [String(Math.round(days * 24)), "Std."];
  }
  function renderAutarky(state) {
    const card = state.card;
    card.querySelector(".device").textContent = brands.autarky;
    const sources = [["gas", "Gas"], ["battery", "Batterie"]].map(([type, label]) => {
      const display = displays.find(item => item.type === type);
      if (!display) return null;
      const data = consumption(display.id) || {hours:0, level:null, perDay:null};
      const level = states.get(display.id)?.values?.level ?? data.level;
      // A gas reading frozen for a day is not "no consumption": cold, gas off or the sensor at its lower limit.
      const stalled = type === "gas" && level !== null && unchangedHours(display.id) >= 24;
      const reserve = type === "gas" ? gasReserve : 0;
      // Below 0.5 % per day there is no measurable consumption (or the battery is charged more than used).
      const days = stalled || data.perDay === null || level === null ? null
        : data.perDay > 0.5 ? Math.max(level - reserve, 0) / data.perDay : Infinity;
      return {...data, label, days, stalled, empty:stalled && level <= gasReserve + 2};
    });
    const rows = card.querySelectorAll("dd");
    sources.forEach((source, index) => {
      rows[index].textContent = !source ? "keine Anzeige" : source.empty ? "leer?" : source.stalled ? "unveraendert" :
        source.perDay === null ? "lernt" :
        source.perDay < -0.5 ? "+" + Math.abs(source.perDay).toLocaleString("de-DE", {maximumFractionDigits:1}) + " %/Tag" :
        source.perDay <= 0.5 ? "kein Verbrauch" :
        source.perDay.toLocaleString("de-DE", {maximumFractionDigits:1}) + " %/Tag";
    });
    const gasCheck = sources[0]?.stalled;
    // Gas present but not part of the estimate (frozen or still learning): the value is shown greyed out.
    const gasUnsure = !!sources[0] && sources[0].days === null;
    card.classList.toggle("is-warn", !!gasCheck);
    const known = sources.filter(source => source && source.days !== null);
    const value = card.querySelector(".reading-value");
    if (!known.length) {
      const hours = Math.max(0, ...sources.filter(Boolean).map(source => source.hours));
      value.textContent = "\u2014";
      renderMeasurementVisual(card, "autarky", null);
      card.classList.remove("is-stale");
      card.querySelector(".status").textContent = gasCheck ? (sources[0].empty ? "Gas vermutlich leer" : "Gas pruefen (unveraendert)")
        : sources.some(Boolean) ? "Lernt noch" : "Gas oder Batterie anlegen";
      card.querySelector(".updated").textContent = hours ? "Lernzeit: " + Math.floor(hours) + " von 24 h" : "Noch keine Messdaten";
      return;
    }
    const limit = known.reduce((low, source) => source.days < low.days ? source : low);
    const hours = Math.min(...known.map(source => source.hours));
    const ready = hours >= 24;
    const [number, unit] = formatDuration(limit.days);
    const unitLabel = document.createElement("span");
    unitLabel.className = "unit";
    unitLabel.textContent = unit;
    value.replaceChildren(number, unitLabel);
    renderMeasurementVisual(card, "autarky", Math.min(limit.days, 7));
    card.classList.toggle("is-stale", !ready || gasUnsure);
    card.querySelector(".status").textContent = gasCheck ? (sources[0].empty ? "Gas vermutlich leer" : "Gas pruefen, nur Batterie")
      : gasUnsure ? "Gas lernt noch, nur Batterie"
      : !ready ? "Vorlaeufig, lernt noch"
      : limit.days === Infinity ? "Kein Verbrauch messbar" : limit.label + " begrenzt";
    card.querySelector(".updated").textContent = ready ? "Basis: " + Math.round(hours) + " h Messdaten"
      : "Lernzeit: " + Math.floor(hours) + " von 24 h";
  }
  function refreshAutarky() {
    for (const state of states.values()) if (state.display.type === "autarky") renderAutarky(state);
  }
  function update(state, status = state.status) {
    updateCamper();
    if (state.display.type === "temperature") { renderTemperature(state); return; }
    if (state.display.type === "autarky") { renderAutarky(state); return; }
    if (state.display.type === "battery") refreshTemperature();
    const isConnected = connected(state);
    state.status = status;
    state.card.querySelector(".status").textContent = status;
    state.card.querySelector(".device").textContent = state.display.deviceName || brands[state.display.type];
    state.card.classList.toggle("is-stale", !!state.values && !(isConnected && state.live));
    state.card.querySelector(".updated").textContent = state.values
      ? (isConnected && state.live ? "Live: " : "Letzter Wert: ") + new Date(state.values.time).toLocaleTimeString("de-DE")
      : "Noch kein verifizierter Messwert";
    if (selectedId === state.display.id) {
      $("device-state").textContent = status + (state.display.deviceName ? " / " + state.display.deviceName : "");
      $("choose-device").disabled = !supported || state.busy;
      $("choose-any-device").disabled = !supported || state.busy;
      $("reconnect-device").disabled = !supported || state.busy || !state.display.deviceId || isConnected;
      $("disconnect-device").disabled = state.busy || !isConnected;
      $("forget-device").disabled = state.busy || !state.display.deviceId;
    }
  }
  function clearRetry(state) {
    clearTimeout(state.retryTimer);
    state.retryTimer = null;
  }
  function stopLive(state) {
    if (!state.live) return;
    if (state.live.listener) state.live.characteristic.removeEventListener("characteristicvaluechanged", state.live.listener);
    clearInterval(state.live.timer);
    state.live = null;
  }
  function release(state) {
    clearRetry(state);
    stopLive(state);
    if (state.device) {
      state.device.removeEventListener("gattserverdisconnected", state.onDisconnect);
      if (state.device.gatt?.connected) state.device.gatt.disconnect();
    }
    state.device = null;
  }
  function attach(state, device) {
    if (!device.gatt) throw new Error("Dieses Geraet bietet keinen erreichbaren GATT-Server.");
    if ([...states.values()].some(other => other !== state &&
      (other.device?.id === device.id || other.display.deviceId === device.id))) {
      throw new Error("Dieses Geraet ist bereits einer anderen Anzeige zugeordnet.");
    }
    release(state);
    state.device = device;
    device.addEventListener("gattserverdisconnected", state.onDisconnect);
  }
  function persistState(state, changes) {
    const next = {...state.display, ...changes};
    const saved = save(displays.map(item => item.id === next.id ? next : item));
    state.display = next;
    if (!saved) report("Zuordnung nur fuer diese Sitzung aktiv; Speichern fehlgeschlagen.");
  }
  function withTimeout(promise, ms, onTimeout = () => {}) {
    let timer;
    return Promise.race([promise, new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        onTimeout();
        reject(new Error("Zeitlimit erreicht. Geraetenaehe, Bluetooth und Hersteller-App pruefen."));
      }, ms);
    })]).finally(() => clearTimeout(timer));
  }
  function renderValues(state) {
    const level = state.values?.level ?? null;
    const power = state.values?.power ?? null;
    state.card.querySelector(".reading-value").textContent = level === null ? "\u2014" : level.toLocaleString("de-DE") + " %";
    renderMeasurementVisual(state.card, state.display.type, level);
    if (state.display.type === "gas") {
      // The sensor reading stops at about 10 % (11 % in the cold); a value frozen for a day is flagged.
      const stalled = level !== null && unchangedHours(state.display.id) >= 24;
      const empty = stalled && level <= gasReserve + 2;
      state.card.querySelector(".low-warning").textContent = empty ? "Gas vermutlich leer/umgeschaltet" : "Fuellstand unter 20 %";
      state.card.querySelector(".stall-warning").hidden = !stalled || level < 20;
    }
    const powerOutput = state.card.querySelector("dd");
    if (powerOutput) {
      // Snettbox reports negative battery power while charging (verified against rising SoC/voltage and the app).
      powerOutput.textContent = power === null ? "\u2014" : Math.abs(power).toLocaleString("de-DE") + " W" +
        (power < 0 ? " (laedt)" : power > 0 ? " (entlaedt)" : "");
    }
  }
  function clearValues(state) {
    state.values = null;
    renderValues(state);
  }
  function showValues(state, values) {
    state.values = {...values, time:Date.now()};
    const tracked = values.level !== undefined && (state.display.type === "gas" || state.display.type === "battery");
    // Recorded first so the gas tile can already judge the new reading against its history.
    if (tracked) recordLevel(state.display, values.level);
    renderValues(state);
    update(state);
    if (tracked) refreshAutarky();
  }
  function applySnettbox(state, text) {
    let message;
    try { message = JSON.parse(text); } catch { return; }
    const root = message.SBC || message.SB;
    // Only the detailed messages (roughly every few seconds to minutes) carry the 12 V side temperatures.
    const temps = ["Tc", "T12", "T34"].map(key => root?.P?.[key]).filter(value => Number.isFinite(value) && value > -40 && value < 120);
    if (temps.length) {
      temperature = {value:Math.max(...temps), values:temps, time:Date.now()};
      refreshTemperature();
    }
    const battery = root?.B;
    if (!battery) return;
    const values = {...state.values};
    if (Number.isFinite(battery.SoC) && battery.SoC >= 0 && battery.SoC <= 100) values.level = battery.SoC;
    if (Number.isFinite(battery.P)) values.power = battery.P;
    if (values.level !== undefined || values.power !== undefined) showValues(state, values);
  }
  function applyGasolina(state, view) {
    if (!view || view.byteLength < 8 || view.getUint8(0) !== 0x45) return;
    const level = view.getUint16(1) / 10;
    if (level >= 0 && level <= 100) showValues(state, {level:Math.round(level)});
  }
  const adapters = {
    battery:{...snettbox, async start(state, characteristic) {
      const decoder = new TextDecoder();
      let buffer = "";
      state.live.listener = event => {
        buffer += decoder.decode(event.target.value, {stream:true});
        const lines = buffer.split("\r");
        buffer = lines.pop();
        if (buffer.length > 8192) buffer = "";
        for (const line of lines) if (line.trim()) applySnettbox(state, line.trim());
      };
      characteristic.addEventListener("characteristicvaluechanged", state.live.listener);
      await withTimeout(characteristic.startNotifications(), 10000);
    }},
    gas:{...gasolina, async start(state, characteristic) {
      const live = state.live;
      const read = async () => {
        if (live.reading) return;
        live.reading = true;
        try { applyGasolina(state, await withTimeout(characteristic.readValue(), 10000)); }
        catch { /* the next poll retries; a lost connection is reported by gattserverdisconnected */ }
        finally { live.reading = false; }
      };
      await read();
      if (state.live === live) live.timer = setInterval(read, 20000);
    }}
  };
  async function startLive(state) {
    const adapter = adapters[state.display.type];
    if (!adapter) return false;
    let service;
    try { service = await withTimeout(state.device.gatt.getPrimaryService(adapter.service), 10000); }
    catch (error) {
      if (error.name === "NotFoundError") return false;
      if (error.name === "SecurityError") throw new Error("Freigabe fuer den Datendienst fehlt. Bitte Geraet einmal neu auswaehlen.");
      throw error;
    }
    const characteristic = await withTimeout(service.getCharacteristic(adapter.characteristic), 10000);
    state.live = {characteristic, listener:null, timer:null};
    await adapter.start(state, characteristic);
    return true;
  }
  async function connect(state, retry = false) {
    if (state.busy || !state.device || !states.has(state.display.id)) return;
    if (state.pendingConnect) {
      update(state, "Vorheriger Verbindungsversuch laeuft noch. Bitte warten oder Bluetooth im Browser neu starten.");
      return;
    }
    clearRetry(state);
    if (!retry) state.retries = 0;
    state.busy = true;
    const device = state.device;
    const operation = ++state.operation;
    // The gas sensor sits in a shielded gas locker and advertises rarely, so allow it more time.
    const slow = state.display.type === "gas";
    update(state, slow ? "Verbindung wird aufgebaut (bis 45 s)" : "Verbindung wird aufgebaut");
    try {
      const pending = device.gatt.connect();
      state.pendingConnect = pending;
      pending.then(() => {
        state.pendingConnect = null;
        if (operation !== state.operation && device.gatt.connected) device.gatt.disconnect();
      }, () => { state.pendingConnect = null; });
      await withTimeout(pending, slow ? 45000 : 15000, () => { state.operation++; });
      if (operation !== state.operation) return;
      if (!device.gatt.connected) throw new Error("Geraet hat die Verbindung beendet.");
      let live = false;
      try { live = await startLive(state); }
      catch (error) {
        stopLive(state);
        update(state, "Verbunden / Live-Daten nicht verfuegbar: " + errorText(error));
        return;
      }
      if (operation !== state.operation) return;
      update(state, live ? "Verbunden / Live-Daten" : "Verbunden / Datenformat offen");
    } catch (error) {
      update(state, "Verbindungsfehler: " + errorText(error));
    } finally {
      state.busy = false;
      update(state);
    }
  }
  function scheduleRetry(state) {
    if (!state.display.autoConnect || !state.device || state.retries >= 2 || document.hidden) return;
    state.retries++;
    state.retryTimer = setTimeout(() => {
      state.retryTimer = null;
      if (states.has(state.display.id) && state.display.autoConnect && !document.hidden) {
        connect(state, true).then(() => {
          if (!connected(state) && !state.busy) scheduleRetry(state);
        });
      }
    }, state.retries * 3000);
  }
  // The Truma iNet Box is not reachable via Web Bluetooth, so the heater tile only opens the Truma app through an
  // iOS shortcut. It has no Bluetooth state and is kept out of `states`. The plain link keeps the tap a user action;
  // if the page is still in front afterwards, the shortcut could not be opened and a setup hint is shown.
  let heaterTimer = null;
  function hideHeaterHint() { clearTimeout(heaterTimer); $("heater-hint").hidden = true; }
  function addHeater(display) {
    const card = $("heater-template").content.firstElementChild.cloneNode(true);
    card.dataset.id = display.id;
    card.querySelector("h3").textContent = display.name;
    card.querySelector(".heater-link").setAttribute("aria-label", display.name + ": Truma App oeffnen");
    card.querySelector(".heater-link").addEventListener("click", () => {
      clearTimeout(heaterTimer);
      heaterTimer = setTimeout(() => { if (!document.hidden) $("heater-hint").hidden = false; }, 2500);
    });
    const remove = card.querySelector(".remove-display");
    remove.setAttribute("aria-label", display.name + ": Anzeige entfernen");
    remove.addEventListener("click", () => {
      if (!confirm('Anzeige "' + display.name + '" wirklich entfernen?')) return;
      if (!save(displays.filter(item => item.id !== display.id))) return;
      card.remove();
      if (!document.querySelector(".heater")) hideHeaterHint();
      $("add-display").focus();
    });
    $("add-display").before(card);
  }
  function addCard(display) {
    if (display.type === "heater") { addHeater(display); return; }
    const card = $("card-template").content.firstElementChild.cloneNode(true);
    card.dataset.id = display.id;
    card.classList.add(display.type);
    card.querySelector("h3").textContent = display.name;
    const value = document.createElement("span");
    value.className = "reading-value";
    value.textContent = "\u2014";
    const visual = document.createElement("span");
    visual.className = "measurement-visual";
    visual.setAttribute("role", "img");
    const art = $("visual-" + display.type).content.cloneNode(true);
    // Every card gets its own clip path ids, otherwise several gas cards would share one definition.
    for (const node of art.querySelectorAll("[id]")) {
      const id = node.id + "-" + display.id;
      for (const user of art.querySelectorAll('[clip-path="url(#' + node.id + ')"]')) user.setAttribute("clip-path", "url(#" + id + ")");
      node.id = id;
    }
    visual.append(art);
    card.querySelector(".reading").replaceChildren(visual, value);
    renderMeasurementVisual(card, display.type, null);
    const details = {battery:["Leistung"], temperature:["Tc / T12 / T34"], autarky:["Gas", "Batterie"]}[display.type];
    if (details) {
      const dl = document.createElement("dl");
      for (const detail of details) {
        const row = document.createElement("div");
        const dt = document.createElement("dt");
        dt.textContent = detail;
        const dd = document.createElement("dd");
        dd.textContent = "\u2014";
        row.append(dt, dd);
        dl.append(row);
      }
      card.querySelector(".card-footer").before(dl);
    }
    const state = {display, card, device:null, busy:false, operation:0, retries:0, retryTimer:null, live:null, values:null,
      status:display.deviceId ? "Gespeichert / nicht verbunden" : "Nicht eingerichtet"};
    state.onDisconnect = () => {
      stopLive(state);
      update(state, "Getrennt / keine aktuellen Messwerte");
      scheduleRetry(state);
    };
    states.set(display.id, state);
    const button = card.querySelector(".bluetooth-button");
    button.hidden = display.type === "temperature" || display.type === "autarky";
    button.setAttribute("aria-label", "Bluetooth-Geraet fuer " + display.name + " verwalten");
    button.addEventListener("click", () => {
      selectedId = display.id;
      $("device-dialog-title").textContent = state.display.name + " / Bluetooth";
      update(state);
      $("device-dialog").showModal();
    });
    const remove = card.querySelector(".remove-display");
    remove.setAttribute("aria-label", display.name + ": Anzeige entfernen");
    remove.addEventListener("click", () => {
      if (state.busy) { report("Bitte den laufenden Bluetooth-Vorgang vor dem Entfernen abwarten."); return; }
      if (!confirm('Anzeige "' + state.display.name + '" wirklich entfernen?')) return;
      if (!save(displays.filter(item => item.id !== display.id))) return;
      state.operation++;
      release(state);
      states.delete(display.id);
      updateCamper();
      refreshTemperature();
      refreshAutarky();
      card.remove();
      $("add-display").focus();
    });
    $("add-display").before(card);
    update(state);
  }
  function showDiagnosis(key, text) {
    diagnosis.set(key, text);
    $("reconnect-diagnosis").textContent = [...diagnosis.values()].join("\n");
  }
  function savedFilters(state) {
    const name = state.display.deviceName;
    return [...new Map([...(name && name !== unnamed ? [{name}] : []),
      ...(knownNames[state.display.type] || [])].map(filter => [JSON.stringify(filter), filter])).values()];
  }
  async function findSavedDevice(state) {
    if (state.device) return true;
    if (typeof bluetooth.getDevices !== "function") {
      showDiagnosis("browser", "getDevices wird von diesem Browser nicht unterstuetzt -> Bestaetigung pro Geraet noetig.");
      return requestSavedDevice(state);
    }
    try {
      const devices = await withTimeout(bluetooth.getDevices(), 10000);
      let device = devices.find(item => item.id === state.display.deviceId);
      let how = "Kennung";
      if (!device) {
        // iOS browsers may hand out a new device ID per session; fall back to the saved/known device name.
        const filters = savedFilters(state);
        const taken = new Set([...states.values()].filter(other => other !== state)
          .flatMap(other => [other.display.deviceId, other.device?.id]).filter(Boolean));
        device = devices.find(item => !taken.has(item.id) && item.name &&
          filters.some(f => f.name === item.name || (f.namePrefix && item.name.startsWith(f.namePrefix))));
        how = "Name";
      }
      showDiagnosis(state.display.id, state.display.name + ": getDevices liefert " + devices.length + " Geraet(e)" +
        (devices.length ? " (" + devices.map(item => item.name || "ohne Namen").join(", ") + ")" : "") +
        " -> " + (device ? "automatisch gefunden ueber " + how : "nicht gefunden, Bestaetigung noetig"));
      if (device) {
        attach(state, device);
        if (device.id !== state.display.deviceId) persistState(state, {deviceId:device.id});
        return true;
      }
    } catch (error) {
      showDiagnosis(state.display.id, state.display.name + ": getDevices-Fehler: " + errorText(error));
    }
    return requestSavedDevice(state);
  }
  // Browsers without persistent permissions (e.g. Bluetooth Browser on iOS) need a new, filtered picker per session.
  async function requestSavedDevice(state) {
    const name = state.display.deviceName;
    const filters = savedFilters(state);
    update(state, "Bitte " + (name || "Geraet") + " in der Bluetooth-Auswahl bestaetigen");
    let device;
    try {
      device = await bluetooth.requestDevice(filters.length ? {filters, optionalServices:services}
        : {acceptAllDevices:true, optionalServices:services});
    } catch (error) {
      if (error.name === "NotFoundError") { update(state, "Auswahl abgebrochen. Zum Verbinden auf den Camper tippen."); return false; }
      if (error.name === "SecurityError" || error.name === "NotAllowedError") {
        needsTap = true;
        update(state, "Zum Verbinden auf den Camper tippen.");
        return false;
      }
      throw error;
    }
    attach(state, device);
    persistState(state, {deviceId:device.id, deviceName:device.name || name});
    return true;
  }
  async function prepareSaved(state, enableAutoConnect = false) {
    if (!state || !states.has(state.display.id) || !state.display.deviceId || state.busy) return false;
    if (state.pendingConnect) {
      update(state, "Vorheriger Verbindungsversuch laeuft noch. Bitte warten oder Bluetooth im Browser neu starten.");
      return false;
    }
    if (enableAutoConnect) persistState(state, {autoConnect:true});
    if (connected(state)) return false;
    clearRetry(state);
    state.busy = true; update(state);
    try { return await findSavedDevice(state); }
    catch (error) { update(state, "Wiederverbindung nicht moeglich: " + errorText(error)); return false; }
    finally { state.busy = false; update(state); }
  }
  // Name filters make browsers check the advertised name; Nuviu omits name-only devices from its "all devices" list.
  async function chooseDevice(all) {
    const state = current();
    if (!state || state.busy || !supported) return;
    const filters = knownNames[state.display.type];
    state.busy = true;
    clearRetry(state);
    update(state, "Bitte Geraet in der Bluetooth-Auswahl waehlen");
    try {
      // requestDevice must run directly inside the click, before awaiting any other work.
      const device = await bluetooth.requestDevice(all || !filters ? {acceptAllDevices:true, optionalServices:services}
        : {filters, optionalServices:services});
      attach(state, device);
      persistState(state, {deviceId:device.id, deviceName:device.name || unnamed, autoConnect:true});
      clearValues(state);
      update(state, "Geraet ausgewaehlt");
    } catch (error) {
      update(state, error.name === "NotFoundError"
        ? "Auswahl abgebrochen oder kein Geraet gefunden" + (all ? "" : ". Sonst \"Alle Geraete anzeigen\" verwenden.")
        : "Geraeteauswahl fehlgeschlagen: " + errorText(error));
      return;
    } finally {
      state.busy = false;
      update(state);
    }
    await connect(state);
  }
  $("choose-device").addEventListener("click", () => chooseDevice(false));
  $("choose-any-device").addEventListener("click", () => chooseDevice(true));
  $("reconnect-device").addEventListener("click", async () => {
    const state = current();
    try { if (await prepareSaved(state, true)) await connect(state); }
    catch (error) { report("Wiederverbindung fehlgeschlagen: " + errorText(error)); }
  });
  $("disconnect-device").addEventListener("click", () => {
    const state = current();
    if (!state || state.busy) return;
    persistState(state, {autoConnect:false});
    state.operation++;
    // Keep the device object so the next camper tap reconnects without a new picker.
    clearRetry(state);
    stopLive(state);
    if (connected(state)) state.device.gatt.disconnect();
    update(state, "Getrennt / automatisch verbinden pausiert");
  });
  $("forget-device").addEventListener("click", () => {
    const state = current();
    if (!state || state.busy || !confirm("Gespeicherte Geraetezuordnung wirklich loeschen?")) return;
    const next = {id:state.display.id, type:state.display.type, name:state.display.name};
    if (!save(displays.map(item => item.id === next.id ? next : item))) return;
    state.display = next;
    state.operation++;
    release(state);
    clearValues(state);
    update(state, "Nicht eingerichtet");
  });
  const camperName = $("camper-name");
  const nameError = text => { $("name-error").textContent = text; $("name-error").hidden = false; };
  let savedName = "Name";
  try { savedName = localStorage.getItem("campblick.camperName") || "Name"; }
  catch (error) { nameError("Name nicht geladen: " + errorText(error)); }
  camperName.value = savedName;
  camperName.addEventListener("change", () => {
    const name = camperName.value.trim();
    // An emptied field falls back to the last saved name instead of leaving the header blank.
    if (!name) { camperName.value = savedName; return; }
    try {
      localStorage.setItem("campblick.camperName", name); savedName = name; camperName.value = name; $("name-error").hidden = true;
    } catch (error) { nameError("Name nicht gespeichert: " + errorText(error)); }
  });
  camperName.addEventListener("keydown", event => { if (event.key === "Enter") camperName.blur(); });
  // Vehicle brand under the name: plain text, or a logo image the user picks; the image stays in this browser only
  // (no manufacturer logos are shipped with the app).
  const brandKey = "campblick.brand";
  const logoKey = name => "campblick.brandLogo." + name.toLowerCase();
  const brandError = text => { $("brand-error").textContent = text; $("brand-error").hidden = !text; };
  function renderBrand() {
    let name = "";
    let logo = null;
    try {
      name = localStorage.getItem(brandKey) || "";
      logo = name ? localStorage.getItem(logoKey(name)) : null;
    } catch (error) { brandError("Marke nicht geladen: " + errorText(error)); }
    const button = $("camper-brand");
    button.replaceChildren();
    button.classList.toggle("is-empty", !name);
    button.classList.toggle("is-text", !!name && !logo);
    if (logo) {
      const image = new Image();
      image.alt = name;
      // Square-ish logos (symbols) are shown a bit larger together with the brand name.
      image.onload = () => {
        if (image.naturalWidth / image.naturalHeight > 1.8 || button.querySelector("span")) return;
        const label = document.createElement("span");
        label.textContent = name;
        button.classList.add("is-icon");
        button.append(label);
      };
      button.classList.remove("is-icon");
      image.src = logo;
      button.append(image);
    } else { button.classList.remove("is-icon"); button.textContent = name || "Marke waehlen"; }
    button.setAttribute("aria-label", name ? "Marke " + name + " aendern" : "Marke waehlen");
    $("brand-select").value = name;
    $("brand-file").disabled = !name;
    $("brand-logo-remove").disabled = !logo;
  }
  $("camper-brand").addEventListener("click", () => {
    // The brand is chosen in edit mode only (the button is inert and the placeholder hidden otherwise).
    if (!editing) return;
    brandError(""); renderBrand(); $("brand-dialog").showModal();
  });
  // Makes a white background around a logo transparent so it also fits the dark mode. Only white that is connected
  // to the image border is removed, so white parts inside the logo stay.
  function clearOuterWhite(context, width, height) {
    const data = context.getImageData(0, 0, width, height);
    const pixels = data.data;
    const white = pixel => pixels[pixel * 4] > 225 && pixels[pixel * 4 + 1] > 225 && pixels[pixel * 4 + 2] > 225;
    const seen = new Uint8Array(width * height);
    const stack = [];
    for (let x = 0; x < width; x++) stack.push(x, (height - 1) * width + x);
    for (let y = 0; y < height; y++) stack.push(y * width, y * width + width - 1);
    while (stack.length) {
      const pixel = stack.pop();
      if (seen[pixel]) continue;
      seen[pixel] = 1;
      if (!white(pixel)) continue;
      pixels[pixel * 4 + 3] = 0;
      const x = pixel % width;
      if (x > 0) stack.push(pixel - 1);
      if (x < width - 1) stack.push(pixel + 1);
      if (pixel >= width) stack.push(pixel - width);
      if (pixel < width * (height - 1)) stack.push(pixel + width);
    }
    context.putImageData(data, 0, 0);
  }
  // Cuts away empty (transparent) margins so the logo uses the available height.
  function trimTransparent(canvas) {
    const {width, height} = canvas;
    const pixels = canvas.getContext("2d").getImageData(0, 0, width, height).data;
    let left = width, right = -1, top = height, bottom = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (pixels[(y * width + x) * 4 + 3] < 16) continue;
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
    if (right < 0) return canvas;
    const result = document.createElement("canvas");
    result.width = right - left + 1;
    result.height = bottom - top + 1;
    result.getContext("2d").drawImage(canvas, left, top, result.width, result.height, 0, 0, result.width, result.height);
    return result;
  }
  $("brand-select").addEventListener("change", () => {
    try { localStorage.setItem(brandKey, $("brand-select").value); brandError(""); }
    catch (error) { brandError("Marke nicht gespeichert: " + errorText(error)); }
    renderBrand();
  });
  $("brand-file").addEventListener("change", () => {
    const file = $("brand-file").files[0];
    const name = $("brand-select").value;
    if (!file || !name) return;
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      // Scaled down so the stored image stays small (localStorage holds only a few MB).
      const scale = Math.min(1, 480 / image.width, 160 / image.height);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext("2d", {willReadFrequently:true});
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      clearOuterWhite(context, canvas.width, canvas.height);
      const trimmed = trimTransparent(canvas);
      URL.revokeObjectURL(url);
      try { localStorage.setItem(logoKey(name), trimmed.toDataURL("image/png")); brandError(""); }
      catch (error) { brandError("Logo nicht gespeichert: " + errorText(error)); }
      $("brand-file").value = "";
      renderBrand();
    };
    image.onerror = () => { URL.revokeObjectURL(url); brandError("Bild konnte nicht gelesen werden."); };
    image.src = url;
  });
  $("brand-logo-remove").addEventListener("click", () => {
    const name = $("brand-select").value;
    try { if (name) localStorage.removeItem(logoKey(name)); } catch (error) { brandError("Logo nicht entfernt: " + errorText(error)); }
    renderBrand();
  });
  renderBrand();
  $("add-display").addEventListener("click", () => {
    $("display-form").reset(); $("display-name").setCustomValidity(""); $("add-dialog").showModal();
  });
  $("cancel-display").addEventListener("click", () => $("add-dialog").close());
  $("display-name").addEventListener("input", () => $("display-name").setCustomValidity(""));
  $("display-form").addEventListener("submit", event => {
    event.preventDefault();
    const name = $("display-name").value.trim();
    if (!name) { $("display-name").setCustomValidity("Bitte einen Namen eintragen."); $("display-name").reportValidity(); return; }
    const display = {id:crypto.randomUUID(), type:$("display-type").value, name};
    if (save([...displays, display])) { addCard(display); $("add-dialog").close(); }
  });
  displays.forEach(addCard);
  // Edit mode (like the iOS home screen): a long press on a tile starts it and can be dragged on directly;
  // tiles are reordered by dragging, removed with x, added with the + tile. Outside edit mode nothing can be changed.
  const cards = document.querySelector(".cards");
  let editing = false;
  let press = null;
  let drag = null;
  let suppressUntil = 0;
  function setEditing(on) {
    editing = on;
    cards.classList.toggle("is-editing", on);
    document.body.classList.toggle("is-editing", on);
    $("edit-bar").hidden = !on;
    $("add-display").hidden = !on;
    // The name is only editable in edit mode; leaving it saves a pending change (blur fires "change").
    camperName.readOnly = !on;
    if (!on && document.activeElement === camperName) camperName.blur();
    if (on) hideHeaterHint();
  }
  function cancelPress() {
    if (press) clearTimeout(press.timer);
    press = null;
  }
  function startDrag(tile, pointerId, x, y) {
    const rect = tile.getBoundingClientRect();
    drag = {tile, pointerId, x, y, grabX:x - rect.left, grabY:y - rect.top, moved:false};
  }
  function moveDrag(x, y) {
    const tile = drag.tile;
    tile.style.transform = "";
    // The dragged tile ignores pointer events, so this finds the tile underneath the finger.
    const over = document.elementFromPoint(x, y)?.closest(".card, .add-display");
    if (over && over !== tile && cards.contains(over)) {
      const items = [...cards.children];
      if (over.id === "add-display" || items.indexOf(over) < items.indexOf(tile)) over.before(tile);
      else over.after(tile);
    }
    const rect = tile.getBoundingClientRect();
    tile.style.transform = "translate(" + (x - drag.grabX - rect.left) + "px," + (y - drag.grabY - rect.top) + "px)";
  }
  function saveOrder() {
    const ids = [...cards.querySelectorAll(":scope > [data-id]")].map(tile => tile.dataset.id);
    const next = ids.map(id => displays.find(item => item.id === id)).filter(Boolean);
    if (next.length === displays.length) save(next);
  }
  function endDrag() {
    if (!drag) return;
    const {tile, moved} = drag;
    drag = null;
    tile.classList.remove("is-dragging");
    tile.style.transform = "";
    if (moved) { suppressUntil = Date.now() + 500; saveOrder(); }
  }
  cards.addEventListener("pointerdown", event => {
    if (event.button > 0 || press || drag) return;
    const tile = event.target.closest(".card");
    if (!tile || event.target.closest(".remove-display")) return;
    if (editing) { startDrag(tile, event.pointerId, event.clientX, event.clientY); return; }
    const pointerId = event.pointerId;
    press = {pointerId, x:event.clientX, y:event.clientY, cx:event.clientX, cy:event.clientY, timer:setTimeout(() => {
      const {cx, cy} = press;
      press = null;
      setEditing(true);
      suppressUntil = Date.now() + 800;
      navigator.vibrate?.(15);
      startDrag(tile, pointerId, cx, cy);
    }, 550)};
  });
  addEventListener("pointermove", event => {
    if (press && event.pointerId === press.pointerId) {
      press.cx = event.clientX;
      press.cy = event.clientY;
      if (Math.hypot(press.cx - press.x, press.cy - press.y) > 10) cancelPress();
      return;
    }
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.moved) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
      drag.moved = true;
      drag.tile.classList.add("is-dragging");
    }
    moveDrag(event.clientX, event.clientY);
  });
  const endPointer = event => {
    if (press && event.pointerId === press.pointerId) cancelPress();
    if (drag && event.pointerId === drag.pointerId) endDrag();
  };
  addEventListener("pointerup", endPointer);
  addEventListener("pointercancel", endPointer);
  // Keeps iOS from scrolling the page while a tile is held after the long press.
  document.addEventListener("touchmove", event => { if (drag) event.preventDefault(); }, {passive:false});
  cards.addEventListener("contextmenu", event => event.preventDefault());
  // No device dialog or Truma link from the release of a long press or while editing.
  cards.addEventListener("click", event => {
    const allowed = editing && event.target.closest(".remove-display, #add-display");
    if (!allowed && (editing || Date.now() < suppressUntil)) { event.preventDefault(); event.stopPropagation(); }
  }, true);
  $("edit-done").addEventListener("click", () => setEditing(false));
  // The theme (dark by default) is already applied by a small script in <head> to avoid a flash; this switches and saves it.
  const darkMode = $("dark-mode");
  function applyTheme(dark) {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]').content = dark ? "#111418" : "#f5f6f8";
    darkMode.checked = dark;
  }
  applyTheme(document.documentElement.dataset.theme === "dark");
  darkMode.addEventListener("change", () => {
    applyTheme(darkMode.checked);
    try { localStorage.setItem("campblick.theme", darkMode.checked ? "dark" : "light"); }
    catch (error) { report("Darstellung nicht gespeichert: " + errorText(error)); }
  });
  $("edit-start").addEventListener("click", event => {
    event.stopPropagation();
    $("hints").open = false;
    setEditing(true);
  });
  document.addEventListener("click", event => {
    // composedPath() still knows the tile when the x button has already removed it from the page.
    const inside = event.composedPath().some(node => node === cards || node.id === "edit-bar" || node.id === "camper-brand" || node.id === "camper-name" || node.localName === "dialog");
    if (editing && Date.now() >= suppressUntil && !inside) setEditing(false);
  });
  document.addEventListener("keydown", event => {
    if (editing && event.key === "Escape" && !document.querySelector("dialog[open]")) setEditing(false);
  });
  async function connectAll(manual = false) {
    if (connectingAll) return;
    const status = $("quick-start-status");
    const showStatus = text => { status.textContent = text; status.hidden = false; };
    if (!supported) {
      if (manual) showStatus("Web Bluetooth ist in diesem Browser nicht verfuegbar.");
      return;
    }
    const assigned = [...states.values()].filter(state => state.display.deviceId && (manual || state.display.autoConnect));
    if (!assigned.length) {
      if (manual) showStatus("Bitte zuerst ueber Geraet eine Bluetooth-Zuordnung einrichten.");
      return;
    }
    connectingAll = true;
    needsTap = false;
    updateCamper();
    showStatus("Zugeordnete Bluetooth-Geraete werden verbunden ...");
    try {
      // Confirm all pickers first (they need the user's taps), then connect in parallel so a slow sensor blocks nothing.
      const ready = [];
      for (const state of assigned) {
        if (await prepareSaved(state, manual)) ready.push(state);
      }
      await Promise.all(ready.map(state => connect(state)));
      const remaining = assigned.filter(state => states.has(state.display.id) && state.display.deviceId);
      const count = remaining.filter(connected).length;
      showStatus(!remaining.length ? "Keine zugeordneten Geraete mehr vorhanden."
        : count === remaining.length ? "Alle " + count + " zugeordneten Geraete sind verbunden."
        : count + " von " + remaining.length + " Geraeten verbunden. " +
          (needsTap ? "Zum Verbinden der uebrigen auf den Camper tippen." : "Details unter Geraet."));
    } finally {
      connectingAll = false;
      updateCamper();
    }
  }
  $("connect-all").addEventListener("click", () => {
    connectAll(true).catch(error => report("Quick-Start fehlgeschlagen: " + errorText(error)));
  });
  // Back in the foreground: reconnect devices already approved in this session; no picker, so no tap is needed.
  let resumeTimer = null;
  function resumeConnections(source) {
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      if (document.hidden || connectingAll) return;
      const waiting = [...states.values()].filter(state => state.device && state.display.autoConnect &&
        !connected(state) && !state.busy && !state.pendingConnect);
      if (!waiting.length) return;
      showDiagnosis("resume", "Zurueck im Vordergrund (" + source + "): " + waiting.length + " Geraet(e) werden ohne Auswahl neu verbunden.");
      waiting.forEach(state => connect(state));
    }, 800);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) resumeConnections("Seite sichtbar"); });
  if (supported && typeof bluetooth.addEventListener === "function") {
    bluetooth.addEventListener("backgroundstatechanged", event => {
      // Bluefy-specific event; its payload is undocumented, so a value of true is read as "went to background".
      const background = event?.isInBackground ?? event?.background ?? event?.value ?? event?.detail;
      if (background !== true) resumeConnections("Bluefy");
    });
  }
  // Opening the hints realigns the page in the Bluetooth Browser after scrolling; this button does the same
  // invisibly (open and close again within two frames) and returns to the top. Values are not touched.
  $("view-refresh").addEventListener("click", () => {
    const hints = $("hints");
    const wasOpen = hints.open;
    hints.open = !wasOpen;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      hints.open = wasOpen;
      scrollTo(0, 0);
    }));
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) hideHeaterHint(); });
  addEventListener("pagehide", hideHeaterHint);
  $("environment-status").textContent = !supported
    ? "Bluetooth ist in diesem Browser nicht verfuegbar. Bitte im Bluetooth Browser oeffnen."
    : "Bluetooth ist in diesem Browser verfuegbar.";
  // No automatic pickers on open: everything starts with one tap on the camper.
  if (bluetoothAvailable === null) {
    bluetooth.getAvailability().then(available => { bluetoothAvailable = available; }, () => { bluetoothAvailable = true; })
      .finally(updateCamper);
    bluetooth.addEventListener?.("availabilitychanged", event => { bluetoothAvailable = !!event.value; updateCamper(); });
  }
  updateCamper();
})();
