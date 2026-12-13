import {cmd as encodeLegacyCommand} from 'cul/lib/fht.js';
import {mapItem} from './items.js';

const RF_ADDRESS = /^[0-9a-f]{4}$/i;
const MEASUREMENT_WINDOW_MS = 10000;
/** FHT80b reports tenths of a degree in two frames, low byte first. */
export function fhtMeasuredTemperature(obj, measurements, now = Date.now()) {
    if (
        String(obj.protocol).toUpperCase() !== 'FHT' ||
        typeof obj.address !== 'string' ||
        !RF_ADDRESS.test(obj.address) ||
        obj.data?.error
    ) {
        return undefined;
    }
    const {cmd, valueRaw} = obj.data || {};
    const address = obj.address.toLowerCase();
    if (cmd === 'measured-low') {
        measurements.delete(address);
        if (/^[0-9a-f]{2}$/i.test(valueRaw)) {
            measurements.set(address, {byte: Number.parseInt(valueRaw, 16), time: now});
        }
    }
    if (cmd !== 'measured-high') {
        return undefined;
    }
    const low = measurements.get(address);
    measurements.delete(address);
    if (!low || now - low.time > MEASUREMENT_WINDOW_MS || !/^[0-9a-f]{2}$/i.test(valueRaw)) {
        return undefined;
    }
    const temperature = (Number.parseInt(valueRaw, 16) * 256 + low.byte) / 10;
    return {item: `fht/${address}/measured_temp`, val: temperature, retain: true};
}

export function fhtItemParts(item) {
    return /^fht\/([0-9a-f]{4})\/([^/]+)$/i.exec(item)?.slice(1);
}

/** Identify the raw FHT item behind a retained status topic, including map-file aliases. */
export function retainedFhtItem(item, map) {
    if (fhtItemParts(item) && mapItem(item, map) === item) {
        return item;
    }
    for (const key of Object.keys(map || {})) {
        const rawPrefix = key.toLowerCase().replace(/^\/+|\/+$/g, '');
        if (!/^fht\/[0-9a-f]{4}(?:\/[^/]+)?$/.test(rawPrefix)) {
            continue;
        }
        const publishedPrefix = mapItem(rawPrefix, map);
        if (item === publishedPrefix || item.startsWith(publishedPrefix + '/')) {
            const raw = rawPrefix + item.slice(publishedPrefix.length);
            if (fhtItemParts(raw) && mapItem(raw, map) === item) {
                return raw;
            }
        }
    }
    return undefined;
}

/** Convert the two RF bytes to the decimal pair shown on the FHT80b display. */
export function fhtElvAddress(address) {
    if (!RF_ADDRESS.test(address)) {
        return undefined;
    }
    const parts = [address.slice(0, 2), address.slice(2)].map((byte) => Number.parseInt(byte, 16));
    if (parts.some((part) => part > 99)) {
        return undefined;
    }
    return parts.map((part) => String(part).padStart(2, '0')).join('');
}

/** Configure the central code once for FHT commands on a CUL connection. */
export function createFhtSender(central, write) {
    let setup;
    return {
        reset() {
            setup = undefined;
        },
        async send({device, cmd, value}) {
            if (!RF_ADDRESS.test(central)) {
                throw new Error('FHT commands need --fht-central with four hexadecimal digits');
            }
            const frame = encodeLegacyCommand(central, device, cmd, value)?.[1];
            if (!frame) {
                throw new Error('invalid FHT command');
            }
            // Repeating T01 clears pending FHT frames in a-culfw.
            setup ??= write(`T01${central.toUpperCase()}`);
            const connection = setup;
            try {
                await connection;
            } catch (error) {
                if (setup === connection) {
                    setup = undefined;
                }
                throw error;
            }
            if (setup !== connection) {
                throw new Error('CUL disconnected during FHT central setup');
            }
            await write(frame);
        },
    };
}
