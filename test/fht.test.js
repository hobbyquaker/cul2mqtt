import {test} from 'node:test';
import assert from 'node:assert/strict';

import {cmd as fhtFrame, parse} from 'cul/lib/fht.js';
import {commandFor} from '../lib/commands.js';
import {fhtElvAddress, fhtMeasuredTemperature, retainedFhtItem} from '../lib/fht.js';

test('FHT measurements use the raw byte pair, without mixing addresses or reusing a low byte', () => {
    const measurements = new Map();
    const receive = (frame, time) => fhtMeasuredTemperature(parse(frame), measurements, time);
    assert.equal(receive('T4D3F4200DF', 0), undefined);
    assert.equal(receive('T1234430001', 200), undefined);
    assert.deepEqual(receive('T4D3F430000', 247), {
        item: 'fht/4d3f/measured_temp',
        val: 22.3,
        retain: true,
    });
    assert.equal(receive('T4D3F430000', 400), undefined);
    assert.equal(receive('T4D3F420002', 500), undefined);
    assert.deepEqual(receive('T4D3F430001', 750), {
        item: 'fht/4d3f/measured_temp',
        val: 25.8,
        retain: true,
    });
    assert.equal(receive('T4D3F420001', 1000), undefined);
    assert.equal(receive('T4D3F430001', 100000), undefined);
});

test('restore retained FHT status from device and field aliases', () => {
    const map = {'FHT/4D3F': {name: 'office'}, 'fht/4d3f/desired_temp': 'heating/target'};
    assert.equal(retainedFhtItem('office/measured_temp', map), 'fht/4d3f/measured_temp');
    assert.equal(retainedFhtItem('heating/target', map), 'fht/4d3f/desired_temp');
    assert.equal(retainedFhtItem('office/desired_temp', map), undefined);
    assert.equal(retainedFhtItem('fht/4d3f/mode', map), undefined);
    assert.equal(retainedFhtItem('fht/4d3f/mode'), 'fht/4d3f/mode');
    // the adapter publishes lower-case addresses only: anything else is not one of ours
    assert.equal(retainedFhtItem('fht/4D3F/mode'), undefined);
    assert.equal(retainedFhtItem('fhttk/1234/open', map), undefined);
});

test('FHT RF addresses are converted byte by byte to the decimal code shown by the thermostat', () => {
    assert.equal(fhtElvAddress('4d3f'), '7763');
    assert.equal(fhtElvAddress('1234'), '1852');
    assert.equal(fhtElvAddress('010a'), '0110');
    assert.equal(fhtElvAddress('64ff'), undefined);
});

test('climate setpoints and modes reach cul as temperatures and mode names', () => {
    const frame = (topic, value) => {
        const {device, cmd, value: val} = commandFor(topic.split('/'), value);
        return fhtFrame('1a2b', device, cmd, val);
    };
    // the climate template renders '%.1f'; the core may hand it over as a number
    assert.equal(frame('fht/7763/desired-temp', '21.0'), 'T4D3F412A');
    assert.equal(frame('fht/7763/desired-temp', 21), 'T4D3F412A');
    assert.equal(frame('fht/7763/desired-temp', 14), 'T4D3F411C');
    assert.equal(frame('fht/7763/desired-temp', '5.5'), 'T4D3F410B');
    assert.equal(frame('fht/7763/desired-temp', '30.5'), 'T4D3F413D');
    assert.equal(frame('fht/7763/mode', 'AUTO'), 'T4D3F3E00');
    assert.equal(frame('fht/7763/mode', 'MANU'), 'T4D3F3E01');
    // a raw byte has to be written as 0x..
    assert.equal(frame('fht/1234/night-temp', '0x21'), 'T0C228421');
});
