/**
 * Home Assistant discovery from the items seen so far: the CUL is a bridge device, every RF
 * address (`<protocol>/<address>`, or its map-file name) becomes its own device linked to the
 * bridge via `via_device`, with one sensor per scalar field. Devices announce themselves by
 * sending; device classes are derived from the field name. The scaffold (topics, availability,
 * origin) comes from mqtt-interfaces-core.
 */

import {availability, discoveryId, entity} from 'mqtt-interfaces-core';
import {fhtElvAddress, fhtItemParts} from './fht.js';
import {mapItem} from './items.js';

/** field name → HA sensor attributes */
const FIELDS = {
    temperature: {dev_cla: 'temperature', unit_of_meas: '°C', stat_cla: 'measurement'},
    desired_temperature: {dev_cla: 'temperature', unit_of_meas: '°C'},
    measured_temperature: {dev_cla: 'temperature', unit_of_meas: '°C', stat_cla: 'measurement'},
    heater_temperature: {dev_cla: 'temperature', unit_of_meas: '°C', stat_cla: 'measurement'},
    comfort_temperature: {dev_cla: 'temperature', unit_of_meas: '°C', ent_cat: 'config'},
    eco_temperature: {dev_cla: 'temperature', unit_of_meas: '°C', ent_cat: 'config'},
    day_temp: {dev_cla: 'temperature', unit_of_meas: '°C', ent_cat: 'config'},
    night_temp: {dev_cla: 'temperature', unit_of_meas: '°C', ent_cat: 'config'},
    desired_temp: {dev_cla: 'temperature', unit_of_meas: '°C'},
    measured_temp: {dev_cla: 'temperature', unit_of_meas: '°C', stat_cla: 'measurement'},
    measured_low: {dev_cla: 'temperature', unit_of_meas: '°C', stat_cla: 'measurement'},
    humidity: {dev_cla: 'humidity', unit_of_meas: '%', stat_cla: 'measurement'},
    valve_position: {unit_of_meas: '%', ic: 'mdi:valve'},
    actuator: {unit_of_meas: '%', ic: 'mdi:valve'},
    rssi: {dev_cla: 'signal_strength', unit_of_meas: 'dBm', ent_cat: 'diagnostic', stat_cla: 'measurement'},
    battery: {ic: 'mdi:battery', ent_cat: 'diagnostic'},
    battery_state: {ic: 'mdi:battery', ent_cat: 'diagnostic'},
    battery_low: {dev_cla: 'battery', ent_cat: 'diagnostic'},
    current: {ic: 'mdi:flash', stat_cla: 'measurement'},
    peak: {ic: 'mdi:flash'},
    total: {ic: 'mdi:counter', stat_cla: 'total_increasing'},
    voltage: {dev_cla: 'voltage', unit_of_meas: 'V', stat_cla: 'measurement'},
    power: {dev_cla: 'power', unit_of_meas: 'W', stat_cla: 'measurement'},
    energy: {dev_cla: 'energy', unit_of_meas: 'kWh', stat_cla: 'total_increasing'},
    frequency: {dev_cla: 'frequency', unit_of_meas: 'Hz', stat_cla: 'measurement'},
    power_factor: {dev_cla: 'power_factor', stat_cla: 'measurement'},
    open: {dev_cla: 'opening'},
    mode_str: {ic: 'mdi:thermostat'},
};

/** protocol → HA device manufacturer / model */
const MODELS = {
    fs20: {mf: 'ELV', mdl: 'FS20'},
    em: {mf: 'ELV', mdl: 'EM1000'},
    ws: {mf: 'ELV', mdl: 'S300TH / KS300'},
    hms: {mf: 'ELV', mdl: 'HMS'},
    fht: {mf: 'ELV', mdl: 'FHT80b'},
    moritz: {mf: 'eQ-3', mdl: 'MAX!'},
    asksin: {mf: 'eQ-3', mdl: 'HomeMatic'},
};

export function uidFor(item) {
    return item.replace(/[^a-zA-Z0-9_-]+/g, '_');
}

/**
 * Split a published item into its device part and field: `living_room/temperature` →
 * `living_room` + `temperature`; a single-segment item (fully mapped, or an FS20 event) is both.
 */
export function splitItem(item) {
    const i = item.lastIndexOf('/');
    return i < 0 ? {device: item, field: item} : {device: item.slice(0, i), field: item.slice(i + 1)};
}

/**
 * @param {object} input
 * @param {string} input.name instance name / topic prefix
 * @param {Map<string, {val: *, retain: boolean, raw?: string, device?: string}>} input.items items
 *        seen so far (published name → last value, `raw` = unmapped `<protocol>/<address>/<field>`)
 * @param {boolean} input.jsonPayloads
 * @param {string} [input.fhtCentral] central code required for FHT80b climate controls
 * @param {object} [input.map] status topic aliases
 * @returns {Array<{id: string, device: object, components: object, availabilityMin?: number}>}
 */
export function discoveryModel({name, items, jsonPayloads = true, fhtCentral, map}) {
    const bridgeId = discoveryId('cul2mqtt', name);
    const devices = new Map();
    const thermostats = new Map();
    for (const [item, {val, raw, device: label}] of items) {
        if (!['string', 'number', 'boolean'].includes(typeof val)) {
            continue;
        }
        const {device, field} = splitItem(item);
        const protocol = String((raw || item).split('/')[0]).toLowerCase();
        if (!devices.has(device)) {
            devices.set(device, {
                id: `${bridgeId}_${uidFor(device)}`,
                device: {
                    name: device,
                    via_device: bridgeId,
                    ...(MODELS[protocol] || {mdl: protocol.toUpperCase()}),
                    // the cul parser names the device type for some protocols (S300TH, KS300, ...)
                    ...(label && {mdl: String(label)}),
                },
                components: {},
            });
        }
        const dev = devices.get(device);
        const fht = fhtItemParts(raw || item);
        if (fht?.[1] === 'measured_temp' && typeof val === 'number') {
            thermostats.set(fht[0].toLowerCase(), {item, device: dev});
        }
        if (field === 'online' && device !== item) {
            // offline detection item: per-device availability (bridge connected AND device online,
            // avty_mode 'all' comes from the core), not a sensor
            dev.availability = [
                ...availability(name),
                {
                    t: `${name}/status/${item}`,
                    // the template of an entry of an availability *list* is `val_tpl`; `avty_tpl`
                    // expands to `availability_template`, which Home Assistant's schema for such an
                    // entry does not allow - and it refuses the whole device payload over it
                    // (core 0.15.2)
                    val_tpl: jsonPayloads
                        ? "{{ 'online' if value_json.val else 'offline' }}"
                        : "{{ 'online' if value == '1' else 'offline' }}",
                },
            ];
            continue;
        }
        const {ent_cat: category, ic: icon, ...extra} = FIELDS[field] || {};
        const binary = typeof val === 'boolean';
        dev.components[uidFor(field)] = entity({
            id: dev.id,
            name,
            item,
            uid: uidFor(field),
            platform: binary ? 'binary_sensor' : 'sensor',
            label: field,
            icon,
            category,
            jsonPayloads,
            extra: binary
                ? {
                      ...extra,
                      // booleans (batteryLow, open, ...) as binary sensors
                      val_tpl: jsonPayloads
                          ? "{{ 'ON' if value_json.val else 'OFF' }}"
                          : "{{ 'ON' if value == 'true' else 'OFF' }}",
                  }
                : extra,
        });
    }

    if (/^[0-9a-f]{4}$/i.test(fhtCentral)) {
        const mode = jsonPayloads ? 'value_json.val' : 'value';
        for (const [address, {item, device}] of thermostats) {
            const elvAddress = fhtElvAddress(address);
            if (!elvAddress) {
                continue;
            }
            const rawDevice = `fht/${address}`;
            const dev = devices.get(mapItem(rawDevice, map)) || device;
            const stateTopic = (field) => `${name}/status/${mapItem(`${rawDevice}/${field}`, map)}`;
            const commandBase = `${name}/set/fht/${elvAddress}`;
            dev.components.fht80b_climate = {
                p: 'climate',
                uniq_id: `${dev.id}_fht80b_climate`,
                name: 'Thermostat',
                current_temperature_topic: `${name}/status/${item}`,
                temperature_state_topic: stateTopic('desired_temp'),
                ...(jsonPayloads && {
                    current_temperature_template: '{{ value_json.val }}',
                    temperature_state_template: '{{ value_json.val }}',
                }),
                temperature_command_topic: `${commandBase}/desired-temp`,
                // cul accepts two-character values as raw hex. Encode the entire setpoint
                // as a half-degree byte so a whole number such as 21 is never sent as 0x21.
                temperature_command_template: "{{ '%02X' | format(((value | float) * 2) | round | int) }}",
                mode_state_topic: stateTopic('mode'),
                mode_state_template: `{{ {'AUTO': 'auto', 'MANU': 'heat'}.get(${mode}, 'None') }}`,
                mode_command_topic: `${commandBase}/mode`,
                mode_command_template: "{{ {'auto': 'AUTO', 'heat': 'MANU'}[value] }}",
                modes: ['auto', 'heat'],
                optimistic: false,
                retain: false,
                temperature_unit: 'C',
                min_temp: 10,
                max_temp: 30,
                precision: 0.5,
                temp_step: 0.5,
            };
        }
    }

    const bridge = {
        id: bridgeId,
        device: {mf: 'Busware', mdl: 'CUL'},
        availabilityMin: 1,
        components: {
            connected: entity({
                id: bridgeId,
                name,
                item: 'connected',
                uid: 'connected',
                platform: 'binary_sensor',
                label: 'Connected',
                category: 'diagnostic',
                extra: {
                    stat_t: `${name}/connected`,
                    val_tpl: "{{ 'ON' if (value | int(0)) >= 2 else 'OFF' }}",
                    dev_cla: 'connectivity',
                },
            }),
        },
    };
    return [bridge, ...devices.values()];
}
