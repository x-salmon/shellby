// Linux's sensors from /sys/class (src/main/health/hwmon.js), on a fake tree.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const hwmon = require('../src/main/health/hwmon');

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-hwmon-'));
  for (const [f, v] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), `${v}\n`);
  }
  return root;
}

test('hwmon: CPU package, an AMD GPU, an NVMe drive, fans and a battery', t => {
  const root = tree({
    'hwmon/hwmon0/name': 'nvme', 'hwmon/hwmon0/temp1_input': 38850, 'hwmon/hwmon0/temp1_label': 'Composite', 'hwmon/hwmon0/device/model': 'Samsung SSD 980',
    'hwmon/hwmon1/name': 'coretemp', 'hwmon/hwmon1/temp1_input': 61000, 'hwmon/hwmon1/temp1_label': 'Package id 0', 'hwmon/hwmon1/temp2_input': 70000, 'hwmon/hwmon1/temp2_label': 'Core 0',
    'hwmon/hwmon2/name': 'amdgpu', 'hwmon/hwmon2/temp1_input': 52000, 'hwmon/hwmon2/temp1_label': 'edge', 'hwmon/hwmon2/temp2_input': 66000, 'hwmon/hwmon2/temp2_label': 'junction', 'hwmon/hwmon2/fan1_input': 1200,
    'hwmon/hwmon3/name': 'nct6798', 'hwmon/hwmon3/fan1_input': 900, 'hwmon/hwmon3/fan2_input': 0, 'hwmon/hwmon3/temp1_input': -1000,
    'power_supply/AC/type': 'Mains',
    'power_supply/BAT0/type': 'Battery', 'power_supply/BAT0/capacity': 80, 'power_supply/BAT0/status': 'Discharging',
    'power_supply/BAT0/energy_full': 45000000, 'power_supply/BAT0/energy_full_design': 50000000, 'power_supply/BAT0/power_now': 12300000,
  });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const s = hwmon.read(root);
  assert.deepEqual(s.cpu, { name: 'Intel CPU', temp: 61, sensor: 'Package id 0', power: null });
  assert.equal(s.gpus.length, 1);
  assert.deepEqual([s.gpus[0].vendor, s.gpus[0].temp, s.gpus[0].hotspot, s.gpus[0].fan], ['amd', 52, 66, 1200]);
  assert.deepEqual(s.storage, [{ name: 'Samsung SSD 980', temp: 38.9, life: null }]);
  assert.deepEqual(s.fans.map(f => f.rpm), [900, 1200], 'a header reading 0 is no fan; the GPU fan comes last');
  assert.deepEqual(s.battery, { name: 'BAT0', level: 80, health: 90, rate: -12.3 });
});

test('hwmon: a machine with no sensors (a VM) says none, and never throws', t => {
  const root = tree({ 'power_supply/AC/type': 'Mains' });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(hwmon.read(root), { error: 'none' });
  assert.deepEqual(hwmon.read(path.join(root, 'missing')), { error: 'none' });
});
