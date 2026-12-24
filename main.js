// VKB, a VerseMFD module (not made or endorsed by VKB) (MIT; id vkb).
// Adapted from the VIRPIL module by LordSkippy (MIT).
//
// LEDs: each LED follows a game state with a color per value. Buttons: a game action on a press,
// another on a hold. Both can differ per situation (On foot / EVA / Seated). VerseMFD's editors
// write the settings:
//   leds:  {"<device>|<group>|<n>": {by, tabs: {"*" | value: {follows, also, colors}}}, "#variant", "#on"}
//   keys:  {"<device>|b<n>": {button, name, by, tabs: {"*" | value: {action, hold, when: {path, value}}}}}
// n is VKB's LED ID + 1 (devices.json).
//
// The LED protocol (from pyvkb): HID feature report 0x59, 129 bytes:
//   [59 A5 0A, crc lo, crc hi, random, random, count, count x (id, 3 bytes), 00 ...]
// The 3 bytes are, little-endian, mode:3 (color mode, 0 = color 1) led:3 (0 off, 1 on, 2 slow blink,
// 3 fast blink) b2:3 g2:3 r2:3 b1:3 g1:3 r1:3. The CRC (0xA001, start 0xFFFF) covers the first
// (count + 1) * 3 bytes from the random bytes on.
// A report changes only the LEDs it names. There is no documented "back to the profile" command:
// an LED the module lets go is sent with LED mode off (replugging restores the profile exactly).

var FOLLOW = "vehicle.state.master_mode.mode";
var BY = "actor.state.locomotion";
var HOLD_MS = 500;
var VENDOR = 0x231d;
var ON = 1, SLOW = 2, FAST = 3;
// levels 0-7 a channel
var COLORS = {
  off: [0, 0, 0], red: [7, 0, 0], orange: [7, 3, 0], yellow: [7, 7, 0], green: [0, 7, 0],
  cyan: [0, 7, 7], blue: [0, 0, 7], purple: [4, 0, 7], magenta: [7, 0, 7], white: [7, 7, 7]
};
var BLINKS = { DEPLOYING: SLOW, RETRACTING: SLOW, MINOR_FLASHING: SLOW, MAJOR_FLASHING: FAST };
var SERIOUS = { MAJOR_FLASHING: 4, MAJOR_ON: 3, MINOR_FLASHING: 2, MINOR_ON: 1 };

var DB = JSON.parse(vmfd.readFile("devices.json") || "{}");
var MAX_LEDS = Math.min(DB.maxLeds || 12, 30); // 30 fill the report

// blinking: the color picker's last rows (module.json's grid) are blinking colors, a row per time
// (devices.json's blinkRows), set per LED and state. Their hex is a step off the plain color's, to
// tell them apart. A plain color in a moving or flashing state blinks at devices.json's blinkMs
var DEFAULT_MS = DB.blinkMs === undefined ? 400 : Math.max(0, Number(DB.blinkMs) || 0); // 0: the device's own
(DB.blinkStates || []).forEach(function (s) { if (!BLINKS[s]) BLINKS[s] = SLOW; });
if (DB.blinkStates) Object.keys(BLINKS).forEach(function (s) { if (DB.blinkStates.indexOf(s) < 0) delete BLINKS[s]; });
var SWATCHES = {};    // a blinking square's hex -> its time in ms
(function () {
  var rows = DB.blinkRows || [];
  var setting = (JSON.parse(vmfd.readFile("module.json") || "{}").settings || [])[0] || {};
  var grid = (setting.grid || []).slice(-rows.length);
  grid.forEach(function (row, i) { row.forEach(function (hex) { SWATCHES[hex.toLowerCase()] = Math.max(50, Number(rows[i]) || 0); }); });
})();

var hasBlink = false; // an LED is blinking now
var lastTick = 0, ticks = [], tickLogged = false;

var now = {};      // the followed states' values
var applied = {};  // device id -> {sig, keys}: what it was sent last
var probe = null;  // {id, led, rgb, mode}: the LED the editor is showing
var warnedFull = {};

// ---- rows that change with a situation

function defaultBy(setting) { return (vmfd.settings[setting] || {})["#context"] || BY; }

function byOf(v, setting) {
  if (!v) return "";
  if (v.by !== undefined) return v.by;
  return v.tabs && Object.keys(v.tabs).some(function (k) { return k !== "*"; }) ? defaultBy(setting) : "";
}

function current(v, setting) {
  if (!v) return null;
  if (!v.tabs) {
    if (v.button !== undefined) return null;
    return v.follows ? v : { follows: FOLLOW, colors: v };
  }
  var by = byOf(v, setting);
  var tab = by ? String(now[by]) : "*";
  return v.tabs[tab] || v.tabs["*"] || null;
}

function follows() {
  var paths = [];
  var add = function (f) { if (f && f.charAt(0) !== "#" && paths.indexOf(f) < 0) paths.push(f); };
  ["leds", "keys"].forEach(function (setting) {
    var rows = vmfd.settings[setting] || {};
    Object.keys(rows).forEach(function (k) {
      var v = rows[k];
      if (k.charAt(0) === "#" || !v || typeof v !== "object") return;
      if (!v.tabs) { if (setting === "leds") add(v.follows || FOLLOW); return; }
      add(byOf(v, setting));
      Object.keys(v.tabs).forEach(function (t) {
        var x = v.tabs[t] || {};
        add(x.follows || (setting === "leds" ? FOLLOW : ""));
        (Array.isArray(x.also) ? x.also : []).forEach(add);
        if (x.when) add(x.when.path);
      });
    });
  });
  return paths;
}

// ---- devices

function hex4(n) { return ("000" + n.toString(16).toUpperCase()).slice(-4); }

function entryFor(usb) {
  var list = DB.devices || [];
  for (var i = 0; i < list.length; i++) {
    if (new RegExp(list[i].match || "", "i").test(usb)) return list[i];
  }
  return { kind: "other", variants: [] };
}

function describeDevice(d) {
  var usb = String(d.name).trim();
  var x = { id: d.id, usb: usb, key: usb + " " + d.pid.toString(16).toUpperCase(), name: usb + " · " + hex4(d.pid), label: "" };
  if (entryFor(usb).kind === "stick") {
    if (/(^|\s)L($|[\s-])|left/i.test(usb)) x.label = "Left stick";
    else if (/(^|\s)R($|[\s-])|right/i.test(usb)) x.label = "Right stick";
  }
  return x;
}

function unique(list) {
  list.forEach(function (d) {
    if (d.label && list.filter(function (x) { return x.label === d.label; }).length > 1) d.label = "";
  });
  var rank = function (d) { return (d.label === "Left stick" ? "0" : d.label === "Right stick" ? "1" : "2") + (d.label || d.usb); };
  return list.sort(function (a, b) { return rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0; });
}

// VKB devices usually have only the joystick interface: LEDs and buttons are on it. Where a
// device also has a vendor-defined one, the LEDs go there.
function devices() {
  var all = vmfd.hid.devices();
  var vendor = all.filter(function (d) { return d.usagePage >= 0xff00; });
  var has = vendor.map(function (d) { return d.name + "|" + d.pid; });
  var rest = all.filter(function (d) { return d.usagePage === 1 && has.indexOf(d.name + "|" + d.pid) < 0; });
  return unique(vendor.concat(rest).map(describeDevice));
}

function joysticks() {
  return unique(vmfd.hid.devices().filter(function (d) { return d.usagePage === 1; }).map(describeDevice));
}

// a second and third event for the same LEDs: each group that is on offers a "2nd event" group with
// the same LEDs (once that is on, a "3rd event" one). Their rows are "<device>|<group>~2|<n>"
function withLayers(d, leds, groups) {
  var on = leds["#on"] || [];
  var out = [];
  groups.forEach(function (g) {
    out.push(g);
    if (g.optional && on.indexOf(d.key + "|" + g.id) < 0) return;
    [["~2", "2nd event"], ["~3", "3rd event"]].every(function (l) {
      var id = g.id + l[0];
      out.push({ id: id, label: g.label + ": " + l[1], leds: g.leds, optional: true });
      return on.indexOf(d.key + "|" + id) >= 0;
    });
  });
  return out;
}

function layerOf(group) { return Number(group.split("~")[1] || 1); }

function layout(d, leds) {
  var variants = entryFor(d.usb).variants || [];
  var picked = (leds["#variant"] || {})[d.key];
  var v = variants.filter(function (x) { return x.id === picked; })[0] || variants[0] || { id: "", groups: [] };
  return {
    variantLabel: variants.length > 1 ? "Layout" : "",
    variants: variants.length > 1 ? variants.map(function (x) { return [x.id, x.name]; }) : [],
    variant: variants.length > 1 ? v.id : "",
    groups: withLayers(d, leds, v.groups || [])
  };
}

// ---- the report

function crc16(bytes, length) {
  var crc = 0xffff;
  for (var i = 0; i < length; i++) {
    crc ^= bytes[i];
    for (var b = 0; b < 8; b++) crc = (crc & 1) ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc;
}

// slots: [{led (VKB ID), c1, c2, cm, mode}]
function packet(slots) {
  var body = [Math.floor(Math.random() * 256), Math.floor(Math.random() * 256), slots.length];
  slots.forEach(function (s) {
    var v = (s.cm << 21) | (s.mode << 18) | (s.c2[2] << 15) | (s.c2[1] << 12) | (s.c2[0] << 9) |
      (s.c1[2] << 6) | (s.c1[1] << 3) | s.c1[0];
    body.push(s.led, v & 255, (v >> 8) & 255, (v >> 16) & 255);
  });
  var crc = crc16(body, (slots.length + 1) * 3);
  var p = [0x59, 0xa5, 0x0a, crc & 255, crc >> 8].concat(body);
  while (p.length < 129) p.push(0);
  return p;
}

// sends a device its LEDs, if they changed. keys: the LED IDs in them
function send(id, slots) {
  var sig = slots.map(function (s) { return [s.led, s.c1.join(""), s.c2.join(""), s.cm, s.mode].join(":"); }).join(",");
  var before = applied[id] || { sig: "", keys: [] };
  if (sig === before.sig) return;
  var keys = slots.map(function (s) { return s.led; });
  // the device keeps an LED's last command until it gets another for that LED, so one that has
  // nothing now is released by name: LED mode off (a module's LED goes back to its dim idle)
  var gone = before.keys.filter(function (k) { return keys.indexOf(k) < 0; }).map(function (k) {
    return { led: k, c1: [0, 0, 0], c2: [0, 0, 0], cm: 0, mode: 0 };
  });
  while (gone.length) vmfd.hid.sendFeature(id, packet(gone.splice(0, MAX_LEDS)));
  if (slots.length) vmfd.hid.sendFeature(id, packet(slots));
  applied[id] = { sig: sig, keys: keys };
}

// ---- LEDs

// a color by name, or "#rrggbb"
function rgbOf(name) {
  if (COLORS[name]) return COLORS[name];
  var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(name || "");
  if (!m) return null;
  return [1, 2, 3].map(function (i) { return Math.round(parseInt(m[i], 16) * 7 / 255); });
}

// a picked color: {rgb, ms} (ms 0: no blink of its own), or null
function pick(value) {
  var rgb = rgbOf(value);
  return rgb ? { rgb: rgb, ms: SWATCHES[String(value).toLowerCase()] || 0 } : null;
}

// what an LED's setting gives now (null: nothing): {rgb, mode}. With more warning lights (also),
// the most serious state's color
function colorNow(e) {
  var paths = [e.follows || FOLLOW].concat(Array.isArray(e.also) ? e.also : []);
  var best = null, rank = -1, state = "";
  paths.forEach(function (f) {
    var v = f === "#fixed" ? "on" : now[f];
    if (v === undefined || v === null) return;
    var c = pick((e.colors || {})[String(v)]);
    var r = SERIOUS[v] || 0;
    if (c && r > rank) { best = c; rank = r; state = String(v); }
  });
  if (!best) return null;
  var ms = best.ms || (BLINKS[state] ? DEFAULT_MS : 0);
  return { rgb: best.rgb, ms: ms, mode: ms ? ON : (BLINKS[state] || ON) };
}

// how a picked color goes to an LED: {c1, c2, cm} (color 1, color 2, color mode: 0 color 1,
// 1 color 2, 4 both). RGB LEDs take it in color 1. A two-color LED (devices.json "pair") is picked
// by the color mode, with the brightness in that color. Every LED not marked rgb is two-color.
// null: nothing to light
function fit(rgb, led) {
  var none = [0, 0, 0];
  var lit = function (c) { return c.some(function (x) { return x > 0; }); };
  var grey = function (n) { return [n, n, n]; };
  var pair = led && led.pair;
  // not said otherwise: a module's two-color LED, green (color 1) and red (color 2)
  if (!pair && !(led && (led.rgb || led.channels))) pair = ["green", "red"];
  if (pair) {
    var at = { red: 0, green: 1, blue: 2 };
    var a = rgb[at[pair[0]]], b = rgb[at[pair[1]]];
    if (a && b) return { c1: grey(a), c2: grey(b), cm: 4 };
    if (a || b) return { c1: grey(a || b), c2: grey(a || b), cm: a ? 0 : 1 };
    return null;
  }
  if (!lit(rgb)) return null;
  if (led && led.channels) return { c1: [Math.max(rgb[0], rgb[1], rgb[2]), 0, 0], c2: none, cm: 0 };
  return { c1: rgb, c2: none, cm: 0 };
}

function slotsFor(d, leds) {
  var on = leds["#on"] || [];
  var live = {};
  var defs = {};     // group -> LED ID -> its entry in devices.json (IDs 10, 11: grip or module)
  layout(d, leds).groups.forEach(function (g) {
    if (!g.optional || on.indexOf(d.key + "|" + g.id) >= 0) live[g.id] = true;
    defs[g.id] = {};
    (g.leds || []).forEach(function (l) { defs[g.id][l.n - 1] = l; });
  });
  var byLed = {};
  // the 1st event's rows first: a later one with a color for its state now takes the LED over
  Object.keys(leds).filter(function (k) { return k.charAt(0) !== "#"; }).sort(function (a, b) {
    return layerOf(a.split("|")[1] || "") - layerOf(b.split("|")[1] || "");
  }).forEach(function (k) {
    var p = k.split("|"); // device key | group | n
    if (p[0] !== d.key || !live[p[1]]) return;
    var e = current(leds[k], "leds");
    var c = e && colorNow(e);
    if (c) { c.def = defs[p[1]][Number(p[2]) - 1]; byLed[Number(p[2]) - 1] = c; }
  });
  if (probe && probe.id === d.id) {
    probe.def = (defs[probe.group] || {})[probe.led];
    byLed[probe.led] = probe;
  }
  var ids = Object.keys(byLed).map(Number).sort(function (a, b) { return a - b; });
  // the LED being shown is never the one left out
  if (ids.length > MAX_LEDS) {
    if (!warnedFull[d.id]) vmfd.log(d.name + ": only " + MAX_LEDS + " LEDs can be set at once; the rest keep their profile colors", "warn");
    warnedFull[d.id] = true;
    var keep = ids.slice(0, MAX_LEDS);
    if (probe && probe.id === d.id && keep.indexOf(probe.led) < 0) keep[MAX_LEDS - 1] = probe.led;
    ids = keep;
  }
  return ids.map(function (i) {
    var f = fit(byLed[i].rgb, byLed[i].def);
    // off is "on, with no brightness": LED mode off leaves a module's LED glowing dim
    if (!f) return { led: i, c1: [0, 0, 0], c2: [0, 0, 0], cm: 4, mode: ON };
    var mode = byLed[i].mode;
    // timed here: lit for ms, then dark for ms. The same time on two LEDs blinks them together
    var ms = byLed[i].ms;
    if (ms) {
      hasBlink = true;
      if (Math.floor(Date.now() / ms) % 2) return { led: i, c1: [0, 0, 0], c2: [0, 0, 0], cm: 4, mode: ON };
    }
    return { led: i, c1: f.c1, c2: f.c2, cm: f.cm, mode: byLed[i].mode };
  });
}

// sends every device its LEDs as they are now
function update() {
  var leds = vmfd.settings.leds || {};
  hasBlink = false;
  devices().forEach(function (d) { send(d.id, slotsFor(d, leds)); });
}

function apply() {
  update();
  vmfd.status(setUp());
  warnNow(false);
}

function setUp() {
  var count = function (setting, does) {
    var rows = vmfd.settings[setting] || {};
    var seen = {}; // one LED with several events counts once
    return Object.keys(rows).filter(function (k) {
      var v = rows[k];
      if (k.charAt(0) === "#" || !v || typeof v !== "object") return false;
      if (!v.tabs) return setting === "leds" && Object.keys(v.follows ? v.colors || {} : v).length > 0;
      return Object.keys(v.tabs).some(function (t) { return does(v.tabs[t] || {}); });
    }).filter(function (k) {
      var id = k.replace(/~\d+/, "");
      if (seen[id]) return false;
      return (seen[id] = true);
    }).length;
  };
  var leds = count("leds", function (x) { return x.follows !== "" && Object.keys(x.colors || {}).length > 0; });
  var keys = count("keys", function (x) { return !!(x.action || x.hold); });
  var parts = [];
  if (leds) parts.push(leds + " LED" + (leds === 1 ? "" : "s"));
  if (keys) parts.push(keys + " button" + (keys === 1 ? "" : "s"));
  return parts.length ? parts.join(", ") + " set up" : "Nothing set up yet";
}

function resetAll() {
  devices().forEach(function (d) { send(d.id, []); });
  applied = {};
}

function describe() {
  var leds = vmfd.settings.leds || {};
  var list = devices();
  vmfd.setLeds("leds", list.map(function (d) {
    var l = layout(d, leds);
    return { key: d.key, name: d.name, label: d.label, groups: l.groups, variantLabel: l.variantLabel, variants: l.variants, variant: l.variant };
  }));
  return list.length;
}

// ---- buttons: a press triggers its action, a hold its hold action

var joy = {};
var held = {};
var down = {};
var actionsOk = false;
var actionsWhy = "";
var connected = false;

function watchKeys() {
  joy = {};
  var list = joysticks();
  list.forEach(function (d) { if (vmfd.hid.watchButtons(d.id)) joy[d.id] = d.key; });
  vmfd.setKeys("keys", list.map(function (d) { return { key: d.key, name: d.name, label: d.label, keys: [] }; }));
}

function anyButtonSet() {
  var keys = vmfd.settings.keys || {};
  return Object.keys(keys).some(function (k) { var e = keys[k]; return k.charAt(0) !== "#" && e && e.tabs; });
}

// Linux: hidraw devices are root's until a udev rule allows them
var RULE = 'KERNEL=="hidraw*", ATTRS{idVendor}=="231d", MODE="0660", TAG+="uaccess"';
var RULE_CMD = "echo '" + RULE + "' | sudo tee /etc/udev/rules.d/60-vkb.rules && sudo udevadm control --reload-rules && sudo udevadm trigger --subsystem-match=hidraw --action=add";
var blocked = false;
var blockedAt = 0;
var actionsProblem = "";

function warnNow(force) {
  if (force || Date.now() - blockedAt > 3000) {
    blockedAt = Date.now();
    var was = blocked;
    blocked = vmfd.hid.devices().some(function (d) { return d.access === false; });
    if (was && !blocked) {
      watchKeys();
      describe();
      applied = {};
    }
  }
  if (blocked) vmfd.warn("Linux doesn't let VerseMFD use your VKB devices yet. Run this command in a terminal to allow it. It asks for your password once.", { copy: RULE_CMD });
  else vmfd.warn(actionsProblem);
}

function appStatus(s) {
  actionsOk = !!(s.actions && s.actions.available);
  actionsWhy = (s.actions && s.actions.why) || "";
  var was = connected;
  connected = !!(s.telemetry && s.telemetry.connected);
  var problem = !actionsOk && s.actions && s.actions.reason !== "waiting";
  actionsProblem = problem && anyButtonSet() ? "Buttons can't run game actions: " + actionsWhy : "";
  warnNow(false);
  if (was !== connected) apply();
}

function rowsFor(dev, n) {
  var keys = vmfd.settings.keys || {};
  return Object.keys(keys).filter(function (k) {
    var e = keys[k];
    return k.indexOf(dev + "|") === 0 && e && e.button === n;
  }).map(function (k) { return { id: k, e: keys[k] }; });
}

function fire(row, which) {
  var t = current(row.e, "keys");
  var action = t && t[which];
  if (!action) return;
  if (t.when && t.when.path && String(now[t.when.path]) !== String(t.when.value)) return;
  var name = row.e.name || "button " + row.e.button;
  if (!actionsOk) {
    vmfd.log(name + ": " + action + " not sent: " + actionsWhy, "warn");
    return;
  }
  vmfd.log(name + (which === "hold" ? " (held): " : ": ") + action);
  vmfd.game.trigger(action);
}

function pressed(dev, n) {
  rowsFor(dev, n).forEach(function (row) {
    var t = current(row.e, "keys");
    if (t && t.hold) down[dev + "|" + n] = { at: Date.now(), row: row, done: false };
    else fire(row, "action");
  });
}

function released(dev, n) {
  var d = down[dev + "|" + n];
  delete down[dev + "|" + n];
  if (d && !d.done) fire(d.row, "action");
}

vmfd.onButtons(function (b) {
  var dev = joy[b.id];
  if (!dev) return;
  var before = held[dev] || [];
  held[dev] = b.pressed;
  vmfd.setPressed("keys", dev, b.pressed);
  b.pressed.forEach(function (n) { if (before.indexOf(n) < 0) pressed(dev, n); });
  before.forEach(function (n) { if (b.pressed.indexOf(n) < 0) released(dev, n); });
});

vmfd.onTriggered(function (r) {
  if (r.status !== "OK") vmfd.log(r.action + ": " + r.status + (r.message ? " (" + r.message + ")" : ""), "warn");
});

// ---- start

vmfd.onApp(appStatus);
watchKeys();
appStatus(vmfd.app.status());

var n = describe();
vmfd.log(n + " VKB device" + (n === 1 ? "" : "s") + " found");
vmfd.subscribe(follows(), 5);
apply();

vmfd.onState(function (changes) {
  Object.keys(changes).forEach(function (p) { now[p] = changes[p]; });
  apply();
});

// logs what the LED editor saves, row by row as it changes: to find the fields of new menu settings
var saved = {};
function logSaved(quiet) {
  var rows = vmfd.settings.leds || {};
  Object.keys(rows).forEach(function (k) {
    var text = JSON.stringify(rows[k]);
    if (saved[k] !== text && !quiet) vmfd.log("Saved " + k + " = " + text);
    saved[k] = text;
  });
}
logSaved(true);

vmfd.onSettings(function () {
  logSaved(false);
  describe();
  vmfd.subscribe(follows(), 5);
  apply();
  appStatus(vmfd.app.status());
});

// from the LED editor: "identify" blinks an LED white while the pointer is on it;
// "show" previews a color on it; off: back to the states now
vmfd.onAction(function (a) {
  if (a.action !== "identify" && a.action !== "show") return;
  var d = devices().filter(function (x) { return x.key === a.device; })[0];
  if (!d) return;
  if (!a.on) probe = null;
  else if (a.action === "identify") probe = { id: d.id, group: a.group, led: Number(a.led) - 1, rgb: COLORS.white, mode: FAST };
  else {
    var c = pick(a.color) || { rgb: COLORS.off, ms: 0 };
    probe = { id: d.id, group: a.group, led: Number(a.led) - 1, rgb: c.rgb, ms: c.ms, mode: ON };
  }
  apply();
});

function plugged() {
  return vmfd.hid.devices().map(function (d) { return d.id; }).sort().join("|");
}
var seen = plugged();
var lookAt = Date.now() + 5000;

vmfd.onTick(function () {
  var t = Date.now();
  // blinking can't be quicker than VerseMFD calls here: say how often that is, once
  if (!tickLogged && lastTick) {
    ticks.push(t - lastTick);
    if (ticks.length === 20) {
      tickLogged = true;
      vmfd.log("Timer runs about every " + Math.round(ticks.reduce(function (a, b) { return a + b; }, 0) / 20) + " ms; a blink can't be quicker");
    }
  }
  lastTick = t;
  if (hasBlink) update(); // sends only when an LED's half has turned
  if (t >= lookAt) {
    lookAt = t + 5000;
    var ids = plugged();
    if (ids !== seen) {
      seen = ids;
      var n = describe();
      vmfd.log(n + " VKB device" + (n === 1 ? "" : "s") + " now");
      watchKeys();
      applied = {};
      apply();
    }
  }
  Object.keys(down).forEach(function (k) {
    var d = down[k];
    if (!d.done && t - d.at >= HOLD_MS) {
      d.done = true;
      fire(d.row, "hold");
    }
  });
});

vmfd.onShutdown(function () {
  resetAll();
});
