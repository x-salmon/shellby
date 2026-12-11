// Linux's own sensors: the kernel publishes temperatures and fans under
// /sys/class/hwmon and the battery under /sys/class/power_supply, readable by
// any user. No helper app to install, unlike Windows (LibreHardwareMonitor).
// Returns the same snapshot shape as parseLhm, so the monitor can't tell them apart.
'use strict';
const fs = require('fs');
const path = require('path');

// Chips by the driver name in hwmonN/name.
const CPU_CHIPS = new Set(['coretemp', 'k10temp', 'zenpower', 'cpu_thermal', 'k8temp', 'via_cputemp', 'soc_thermal']);
const GPU_CHIPS = { amdgpu: 'amd', radeon: 'amd', nouveau: 'nvidia', i915: 'intel', xe: 'intel' };
const DRIVE_CHIPS = new Set(['nvme', 'drivetemp']);
// The one reading that best means "the CPU": the package, or AMD's control temperature.
const CPU_LABELS = [/^package id 0$/i, /^tctl$/i, /^tdie$/i, /^package/i, /^cpu/i];
const GPU_LABELS = [/^edge$/i, /^gpu/i];
const MAX_FANS = 12;

const plausible = v => Number.isFinite(v) && v > 0 && v < 125;

/** A small sysfs file's text, trimmed, or null. */
function readText(file) {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { return null; }
}
const readNum = file => { const t = readText(file); const n = t == null ? NaN : Number(t); return Number.isFinite(n) ? n : null; };

/** One hwmon chip: its name, temperatures (°C) and fans (rpm). */
function readChip(dir) {
  const name = readText(path.join(dir, 'name')) || path.basename(dir);
  let files = [];
  try { files = fs.readdirSync(dir); } catch { /* gone */ }
  const temps = []; const fans = [];
  for (const f of files) {
    const t = /^temp(\d+)_input$/.exec(f);
    if (t) {
      const v = readNum(path.join(dir, f));
      if (v != null && plausible(v / 1000)) temps.push({ name: readText(path.join(dir, `temp${t[1]}_label`)) || `temp${t[1]}`, value: Math.round(v / 100) / 10 });
      continue;
    }
    const m = /^fan(\d+)_input$/.exec(f);
    if (m) {
      const v = readNum(path.join(dir, f));
      // A header with nothing on it reads 0: not a fan.
      if (v != null && v > 0 && v < 30000) fans.push({ name: readText(path.join(dir, `fan${m[1]}_label`)) || `Fan ${m[1]}`, rpm: Math.round(v) });
    }
  }
  // The device behind it, for a friendlier drive or GPU name.
  const model = readText(path.join(dir, 'device', 'model')) || readText(path.join(dir, 'device', 'device', 'model'));
  return { name, model, temps, fans };
}

const pick = (list, prefs) => {
  for (const re of prefs) { const hit = list.find(t => re.test(t.name)); if (hit) return hit; }
  return null;
};

/** The laptop battery, from /sys/class/power_supply/BAT*. */
function readBattery(root) {
  const dir = path.join(root, 'power_supply');
  /** @type {string[]} */
  let names;
  try { names = fs.readdirSync(dir).filter(n => readText(path.join(dir, n, 'type')) === 'Battery'); } catch { return null; }
  const bat = names.sort()[0];
  if (!bat) return null;
  const at = f => readNum(path.join(dir, bat, f));
  const level = at('capacity');
  // energy_* (µWh) on most laptops, charge_* (µAh) on some.
  const full = at('energy_full') ?? at('charge_full');
  const design = at('energy_full_design') ?? at('charge_full_design');
  const amps = at('current_now');
  const volts = at('voltage_now');
  const powerUw = at('power_now') ?? (amps != null && volts != null ? (amps * volts) / 1e6 : null);
  const status = readText(path.join(dir, bat, 'status')) || '';
  const watts = powerUw != null ? Math.round(powerUw / 1e5) / 10 : 0;
  const rate = /^charging$/i.test(status) ? watts : /^discharging$/i.test(status) ? -watts : 0;
  if (level == null) return null;
  return {
    name: readText(path.join(dir, bat, 'model_name')) || bat,
    level,
    health: full && design ? Math.min(100, Math.round((1000 * full) / design) / 10) : null,
    rate,
  };
}

/**
 * Everything the kernel reports. root: /sys/class, a fake tree in tests.
 * -> { cpu, gpus, storage, fans, battery }, or { error: 'none' } with no sensors at all.
 */
function read(root = '/sys/class') {
  const hw = path.join(root, 'hwmon');
  let dirs = [];
  try { dirs = fs.readdirSync(hw).map(d => path.join(hw, d)); } catch { /* no hwmon: a VM, a container */ }
  const chips = dirs.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map(readChip);

  const cpuChip = chips.find(c => CPU_CHIPS.has(c.name) && c.temps.length);
  const cpuTemp = cpuChip && (pick(cpuChip.temps, CPU_LABELS) || cpuChip.temps.reduce((a, b) => (b.value > a.value ? b : a)));
  const cpu = cpuChip && cpuTemp
    ? { name: cpuChip.name === 'coretemp' ? 'Intel CPU' : /k10temp|zenpower|k8temp/.test(cpuChip.name) ? 'AMD CPU' : 'CPU', temp: cpuTemp.value, sensor: cpuTemp.name, power: null }
    : null;
  const gpus = chips.filter(c => GPU_CHIPS[c.name] && c.temps.length).map((c, i) => {
    const t = pick(c.temps, GPU_LABELS) || c.temps[0];
    const hot = c.temps.find(x => /junction|hot ?spot/i.test(x.name));
    return { index: i, name: c.model || `${GPU_CHIPS[c.name].toUpperCase()} GPU`, vendor: GPU_CHIPS[c.name], temp: t.value, hotspot: hot ? hot.value : null, load: null, memUsed: null, memTotal: null, power: null, fan: c.fans[0]?.rpm ?? null };
  });
  const storage = chips.filter(c => DRIVE_CHIPS.has(c.name) && c.temps.length).map(c => ({
    name: c.model || (c.name === 'nvme' ? 'NVMe drive' : 'Drive'),
    temp: (pick(c.temps, [/^composite$/i]) || c.temps[0]).value,
    life: null,
  }));
  // The board's and CPU's fans first, then the GPUs'.
  const fans = [
    ...chips.filter(c => !GPU_CHIPS[c.name]).flatMap(c => c.fans),
    ...chips.filter(c => GPU_CHIPS[c.name]).flatMap(c => c.fans.map(f => ({ ...f, name: `GPU ${f.name}` }))),
  ].slice(0, MAX_FANS);
  const battery = readBattery(root);
  if (!cpu && !gpus.length && !storage.length && !fans.length && !battery) return { error: 'none' };
  return { cpu, gpus, storage, fans, battery };
}

module.exports = { read, readChip, readBattery };
