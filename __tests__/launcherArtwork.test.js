const fs = require('fs');
const path = require('path');
const {XMLParser, XMLValidator} = require('fast-xml-parser');

const main = path.resolve(__dirname, '../android/app/src/main');
const resource = file => path.join(main, 'res', file);
const parser = new XMLParser({ignoreAttributes: false, attributeNamePrefix: ''});

function xml(file) {
  const source = fs.readFileSync(file, 'utf8');
  expect(XMLValidator.validate(source)).toBe(true);
  return parser.parse(source);
}

function png(file) {
  const data = fs.readFileSync(file);
  expect(data.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(data.toString('ascii', 12, 16)).toBe('IHDR');
  return [data.readUInt32BE(16), data.readUInt32BE(20), data[25]];
}

test.each([['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]])(
  '%s has a 108dp transparent adaptive layer and 48dp legacy icons', (density, scale) => {
    const tile = 48 * scale, canvas = 108 * scale;
    // PNG color types 2 and 6 are RGB and RGBA respectively.
    expect(png(resource(`drawable-${density}/ic_launcher_foreground.png`))).toEqual([canvas, canvas, 6]);
    expect(png(resource(`mipmap-${density}/ic_launcher.png`))).toEqual([tile, tile, 2]);
    expect(png(resource(`mipmap-${density}/ic_launcher_round.png`))).toEqual([tile, tile, 6]);
  });

test('both manifest icons resolve to the crimson gradient, safe-padded image and themed ring', () => {
  const app = xml(path.join(main, 'AndroidManifest.xml')).manifest.application;
  for (const attr of ['android:icon', 'android:roundIcon']) {
    const name = app[attr].replace('@mipmap/', '');
    expect(name).toBe(attr === 'android:icon' ? 'ic_launcher' : 'ic_launcher_round');
    const adaptive = xml(resource(`mipmap-anydpi-v26/${name}.xml`))['adaptive-icon'];
    expect(adaptive.background['android:drawable']).toBe('@drawable/ic_launcher_background');
    expect(adaptive.foreground['android:drawable']).toBe('@drawable/ic_launcher_foreground');
    expect(adaptive.monochrome['android:drawable']).toBe('@drawable/ic_launcher_monochrome');
  }
  const {gradient} = xml(resource('drawable/ic_launcher_background.xml')).shape;
  expect(gradient).toMatchObject({'android:type': 'radial', 'android:startColor': '#3D0E1B', 'android:endColor': '#1A1016'});
  const {inset} = xml(resource('drawable-v26/ic_launcher_monochrome.xml'));
  expect(inset['android:drawable']).toBe('@drawable/ic_update_status');
  expect(xml(resource('drawable/ic_update_status.xml')).vector.path['android:fillColor']).toBe('#FFFFFFFF');
  expect(app['android:banner']).toBe('@drawable/tv_banner');
  expect(png(resource('drawable-xhdpi/tv_banner.png'))).toEqual([320, 180, 2]);
});
