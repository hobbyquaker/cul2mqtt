# Changelog

## 2.0.0

Unchanged from 2.0.0-rc.0, on the final cul 2.0.0. FHT80b thermostats become Home Assistant climate
entities, and cul2mqtt moves to cul 2.0, whose FHT fixes change what an FHT command payload means.
The only other change is in the lockfile: `ws` 8.23.4 and `ip-address` 10.7.8 (both come with the MQTT
client), which clears the `npm audit` findings for the installed package and the Docker image.

### Breaking

- **`cul/set/fht` values are no longer raw hex bytes.** A two-digit payload used to go to the
  thermostat as a raw byte, so `desired-temp 21` set 16.5 °C (0x21 in half degrees). Temperatures are
  now always degrees Celsius: `21` is 21 °C. The mode is `AUTO` or `MANU`. A raw byte has to be
  written as `0x21`; a bare `2A` is refused. Whoever published hex bytes has to change to
  temperatures or the `0x` form.

### Added

- **FHT80b climate entity in Home Assistant**: setpoint, Auto/Heat mode and the room temperature,
  assembled from the thermostat's two measurement frames and published as
  `cul/status/fht/<address>/measured_temp`. It needs `--fht-central`. Thermostats are restored from
  the retained status at start, so they show up before their next transmission
  ([#2](https://github.com/hobbyquaker/cul2mqtt/pull/2), contributed by @yasapl — thank you!).

### Fixed

- **FHT commands no longer drop each other.** cul sent the central code before every FHT command,
  which makes culfw clear its queue of commands waiting for the thermostat; a second command within
  about two minutes cancelled the first. cul 2.0 sets the code once per connection (found by @yasapl
  in #2).

## 1.2.2

### Fixed

- **TCM97001 sensors on a-culfw were not decoded** — a-culfw appends debug output after the
  telegram (`sF7A009600B;  432: 9552`), and the frame was refused. cul2mqtt now requires cul 1.0.1,
  which ignores the part after the `;`
  ([cul#37](https://github.com/hobbyquaker/cul/pull/37), contributed by @Wallmeier — thank you!).

## 1.2.1

### Fixed

- **Home Assistant refused every device cul2mqtt published.** The availability entries of the
  discovery payload carried `avty_tpl` — the shared one from the core and the per-device online
  one here. Inside an entry of an `availability` list that key expands to `availability_template`,
  which Home Assistant's schema for such an entry does not allow (there the template is `val_tpl`),
  and the device payload is validated as a whole: HA logged "Invalid MQTT device discovery payload"
  through `homeassistant.components.mqtt.discovery` and created nothing of the device. Found on
  lgtv2mqtt ([#20](https://github.com/hobbyquaker/lgtv2mqtt/issues/20)), fixed in
  `mqtt-interfaces-core` 0.15.2 and here.
  **After updating**, clear the retained discovery messages once so nothing of the refused payloads
  is left behind (`mosquitto_sub -t 'homeassistant/device/#' -v` shows them; an empty retained
  message on such a topic removes it).
- The core moves from 0.9 to 0.15.2 with this release.

## 1.2.0

### Added

- **Finding the stick**: `--discover` lists the busware sticks plugged into this host, by the
  stable name udev gave them (`/dev/serial/by-id/usb-busware.de_CUL868-if00`) and the device node
  it points at; `--discover-json` for JSON. `-s auto` runs the same scan at start and opens what
  it found, refusing to start when none or more than one is plugged in rather than talking to the
  wrong radio.
- A stick counts as ours when its serial name contains both **busware** and **CUL** — a CUN, a
  COC, a nanoCUL or another vendor's culfw clone is named differently and stays a job for
  `--serialport`. The by-id path is worth preferring over `/dev/ttyACM0` in any case: it survives
  a replug and a reboot.

- `--install -s auto` persists the by-id path it found rather than leaving every service start to
  scan; `--config-schema` marks `serialport` with `x-discover: "serial"`, which tells a management
  UI (she) that this is a plain instant scan with no network affordances.

### Changed

- Requires mqtt-interfaces-core ^0.9.0 (the scanning itself lives there).

## 1.1.5

### Added

- Docker images on `ghcr.io/hobbyquaker/cul2mqtt`, built for amd64, arm64 and armv7 by the release
  workflow on every tag (`x.y.z`, `x.y`, `latest`). The `docker run` line in the README works
  without building the image first now.

## 1.1.4

- mqtt-interfaces-core 0.8: the instance publishes `<name>/maintenance/stats` (memory, CPU share, event loop lag) every 60 s — `--stats-interval`, 0 = off; she shows it on the Instances tab.

## 1.1.3

- `mqttInterfaces.needs` uses the vocabulary the core documents now: `serial` (was ["serial"]) — shown as badges in she's catalog.
- Package description without the Home Assistant discovery clause (discovery is a given for adapters on the core).

## 1.1.2

### Added

- `--map-file` is declared as a user-maintained JSON file (`x-file` in `--config-schema`, core
  0.6.0) with `example-map.json` and the new `map.schema.json` — she's Services page can edit the
  map with validation and create it from the example.

### Changed

- mqtt-interfaces-core 0.4.0: `--config-schema` marks `--mqtt-password` as secret (`x-secret`).
- package.json carries the npm keyword `mqtt-interfaces` and the `mqttInterfaces` field
  (spec 2.0, env prefix, needs serial port, `SupplementaryGroups=dialout`) so adapter catalogs —
  she's Services page — can find and describe cul2mqtt.

## 1.1.1

### Fixed

- Offline detection fired too early: an S300TH at the edge of range routinely loses 10+ minutes
  of transmissions, so a WS device was marked offline after the 10 min default. Per-protocol
  defaults are now lenient (EM, WS, HMS 30 min, FHT 60 min) and self-learned timeouts only ever
  _widen_ them (median of recent gaps × 3 or largest recent gap × 1.5, whichever is larger) —
  learning adapts to devices that send slower or lose more than expected instead of tightening
  the timeout below the default.

## 1.1.0

### Added

- Device offline detection (on by default): a device that stays silent longer than its timeout gets
  a retained `<protocol>/<address>/online` item (`1`/`0`). Timeouts default to ~3 missed transmit
  cycles per protocol (EM 15 min, WS 10 min, HMS 15 min, FHT 30 min); for EM and WS the actual
  interval is learned per device (median of recent gaps × 3, `--no-learn-intervals` disables).
  Event-only protocols (FS20) are only monitored when opted in. `--no-offline-detection` turns the
  feature off.
- Map file values may be objects: `{"name": "power_dryer", "timeout": 900}` — an explicit
  `timeout` (seconds) always wins and disables learning for that device, `0` disables detection
  for it.
- `--state-dir` (default `$STATE_DIRECTORY`, set by systemd): learned intervals and last-seen
  times survive restarts.
- Home Assistant discovery uses the `online` item as per-device availability (bridge `connected`
  AND device `online`), so a silent device becomes _unavailable_ in HA instead of showing stale
  values.

## 1.0.1

- [mqtt-interfaces-core](https://github.com/hobbyquaker/mqtt-interfaces-core) ^0.3.0: FS20 command
  events (`status/fs20/<address>`, published with `retain: false`) are no longer re-published
  **retained** after an mqtt reconnect.

## 1.0.0

Rewrite on [mqtt-interfaces-core](https://github.com/hobbyquaker/mqtt-interfaces-core)
(mqtt-smarthome spec 2.x). Hard break from 0.1.x.

### Breaking

- Topics: `<name>/status/<protocol>/<address>/<field>` with one item per parsed value (protocol lower
  case, fields snake_case) instead of one JSON blob with a `cul` sub-object per device. FS20
  commands are `status/fs20/<address>` events (not retained).
- Payloads are `{"val", "ts", "lc"}` JSON (`--no-json-payloads` for plain values).
- `--map-file` is optional and has no default (the old `example-cul2mqtt.json` with personal names
  is gone; see `example-map.json`). Map keys may be item prefixes.
- `-u/--url` → `--mqtt-url` (aliases kept), `--cul-mode` choices enforced.
- Node.js ^20.19 || ^22.12 || >= 24, ES module; `yalm`, `xo`, Travis dropped.
- [cul](https://github.com/hobbyquaker/cul) 1.0 (ESM, serialport 13 with prebuilt binaries — no
  build toolchain on the Pi, built-in reconnect, promise API). Field names follow its normalised
  parser output: `battery_low` (boolean) + `battery_state` instead of `battery`, `open` instead of
  `isopen`/`window`, `valve_position`, `until`; `ws` addresses use the FHEM numbering (`1`..`8`).

### Added

- `set/fs20/<address>` (commands, booleans, percentages, JSON with timer), `set/fht/<device>/<cmd>`
  (`--fht-central`), `set/raw` behind `--raw-set`. 0.1.x never sent anything.
- Home Assistant discovery (device-based, on by default): one HA device per RF address (map-file
  name, manufacturer/model from the protocol) linked to the CUL bridge device, a sensor per field
  with device classes for temperature / humidity / rssi / power / energy, booleans as binary
  sensors (`open` → opening, `battery_low` → battery).
- `--coc`, `--scc`, `--baudrate`, `--host`/`--port` (CUNO via telnet), `--publish-raw`.
- Serial port / telnet reconnect every 10 s (by `cul`); unreachable CUL logged once at `warn`.
  Messages without a parser or with a parse error are logged at `debug` and not published.
- `<name>/info`, `maintenance/set/loglevel`, `maintenance/set/restart`, `--config-schema`,
  `--mqtt-username`/`--mqtt-password`/`--mqtt-tls-ca`, `MQTT_*` env fallback, journald-aware logging.
- `--install`/`--uninstall` systemd template unit `cul2mqtt@<name>` (service user in `dialout`),
  Dockerfile, CI, release workflow, unit tests.

## 0.1.3

Last release of the old code base (2018).
