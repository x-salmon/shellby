// What's playing on Linux, from MPRIS over D-Bus (src/main/media-linux.js).
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/main/media-linux');
const { parseNowPlaying, MediaWatcher } = require('../src/main/media');

// As `gdbus call ... GetAll org.mpris.MediaPlayer2.Player` prints it.
const SPOTIFY = `({'CanPlay': <true>, 'Metadata': <{'mpris:trackid': <'/com/spotify/track/1'>, 'xesam:album': <'Album'>, 'xesam:artist': <['Daft Punk', 'Pharrell']>, 'xesam:title': <"Get Lucky (feat. Pharrell's mix)">}>, 'PlaybackStatus': <'Playing'>, 'Volume': <1.0>},)`;
const FIREFOX = `({'Metadata': <{'xesam:title': <'A video \\u00e9t\\u00e9'>}>, 'PlaybackStatus': <'Paused'>},)`;

test('mpris: a player\'s title, first artist and status, with either quote style and escapes', () => {
  assert.deepEqual(M.parsePlayer(SPOTIFY), { status: 'Playing', title: "Get Lucky (feat. Pharrell's mix)", artist: 'Daft Punk' });
  assert.deepEqual(M.parsePlayer(FIREFOX), { status: 'Paused', title: 'A video été', artist: '' });
  assert.deepEqual(M.parsePlayer(''), { status: '', title: '', artist: '' });
});

test('mpris: the players among the bus names', () => {
  const names = "(['org.freedesktop.DBus', ':1.2', 'org.mpris.MediaPlayer2.spotify', 'org.mpris.MediaPlayer2.firefox.instance_1_42'],)";
  assert.deepEqual(M.parseNames(names), ['org.mpris.MediaPlayer2.spotify', 'org.mpris.MediaPlayer2.firefox.instance_1_42']);
});

test('mpris: the playing one wins over a paused one, and the line reads as Windows\' does', () => {
  const line = M.lineFor([
    { name: 'org.mpris.MediaPlayer2.firefox.instance_1_42', status: 'Paused', title: 'x', artist: '' },
    { name: 'org.mpris.MediaPlayer2.spotify', status: 'Playing', title: 'Get Lucky', artist: 'Daft Punk' },
  ]);
  assert.deepEqual(parseNowPlaying(line), { title: 'Get Lucky', artist: 'Daft Punk', app: 'Spotify', status: 'playing', playing: true });
  assert.equal(M.lineFor([{ name: 'org.mpris.MediaPlayer2.vlc', status: 'Stopped', title: 'x', artist: '' }]), 'null');
});

test('mpris: the watcher on Linux asks gdbus, and says unavailable without a session bus', async () => {
  const answers = {
    'org.freedesktop.DBus.ListNames': "(['org.mpris.MediaPlayer2.spotify'],)",
    'org.freedesktop.DBus.Properties.GetAll': SPOTIFY,
  };
  const execImpl = (cmd, args, opts, cb) => { const m = args[args.indexOf('--method') + 1]; cb(null, answers[m]); };
  const w = new MediaWatcher({ platform: 'linux', pollMs: 60000, execImpl });
  const track = new Promise(resolve => w.once('track', resolve));
  w.start();
  assert.equal((await track).title, "Get Lucky (feat. Pharrell's mix)");
  w.stop();

  const none = new MediaWatcher({ platform: 'linux', pollMs: 60000, execImpl: (c, a, o, cb) => cb(new Error('no bus')) });
  const status = new Promise(resolve => none.on('status', s => s === 'unavailable' && resolve(s)));
  none.start();
  assert.equal(await status, 'unavailable');
  none.stop();
});
