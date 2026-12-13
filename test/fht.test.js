import {test} from 'node:test';
import assert from 'node:assert/strict';

import {parse} from 'cul/lib/fht.js';
import {commandFor} from '../lib/commands.js';
import {createFhtSender, fhtElvAddress, fhtMeasuredTemperature, retainedFhtItem} from '../lib/fht.js';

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
    assert.equal(retainedFhtItem('fht/4D3F/mode'), 'fht/4D3F/mode');
    assert.equal(retainedFhtItem('fhttk/1234/open', map), undefined);
});

test('FHT RF addresses are converted byte by byte to the decimal code shown by the thermostat', () => {
    assert.equal(fhtElvAddress('4d3f'), '7763');
    assert.equal(fhtElvAddress('1234'), '1852');
    assert.equal(fhtElvAddress('010a'), '0110');
    assert.equal(fhtElvAddress('64ff'), undefined);
});

test('one central setup serves existing ELV commands and climate setpoints encoded as hex bytes', async () => {
    const frames = [];
    const sender = createFhtSender('1a2b', async (frame) => frames.push(frame));
    const send = (topic, value) => sender.send(commandFor(topic.split('/'), value));

    await Promise.all([
        send('fht/7763/desired-temp', '2A'), // 21 °C from the climate template
        send('fht/7763/mode', 'AUTO'),
        send('fht/1234', {cmd: 'day-temp', value: 21.5}),
        send('fht/1234/night-temp', '21'), // Legacy raw byte interpretation
        send('fht/7763/mode', 'MANU'),
    ]);
    assert.deepEqual(frames, ['T011A2B', 'T4D3F412A', 'T4D3F3E00', 'T0C22822B', 'T0C228421', 'T4D3F3E01']);

    sender.reset();
    await send('fht/7763/desired-temp', '2B'); // 21.5 °C from the climate template
    assert.deepEqual(frames.slice(-2), ['T011A2B', 'T4D3F412B']);
});

test('a disconnect during central setup cancels the queued write and the next connection retries setup', async () => {
    const frames = [];
    let releaseSetup;
    const sender = createFhtSender('1234', async (frame) => {
        frames.push(frame);
        if (frames.length === 1) {
            await new Promise((resolve) => {
                releaseSetup = resolve;
            });
        }
    });
    const command = commandFor(['fht', '7763', 'mode'], 'MANU');
    const pending = sender.send(command);
    sender.reset();
    releaseSetup();
    await assert.rejects(pending, /disconnected during FHT central setup/);
    await sender.send(command);
    assert.deepEqual(frames, ['T011234', 'T011234', 'T4D3F3E01']);
});
