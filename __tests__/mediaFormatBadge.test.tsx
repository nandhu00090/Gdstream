import React from 'react';
import Renderer from 'react-test-renderer';
import {Image, StyleSheet, Text, View} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import {MicroPill} from '../src/components/CatalogArt';
import {MediaFormatBadge} from '../src/components/MediaFormatBadge';
import {mediaFormats} from '../src/components/mediaFormats';

const resolutions = ['4K', '1080p', '720p', '540p', '480p'];
const formats = ['Dolby Vision', 'Atmos', 'DD+', 'HDR', 'HDR10', 'HDR10+', ...resolutions];
const style = (node: Renderer.ReactTestInstance) => StyleSheet.flatten(node.props.style);
const text = (node: Renderer.ReactTestInstance) => node.findAllByType(Text).map(t => t.props.children);
const marks = (node: Renderer.ReactTestInstance) => node.findAllByType(Svg).map(svg => svg.props.testID);

describe('etched format plates', () => {
  let tree: Renderer.ReactTestRenderer;
  const badge = (label: string, size = 'sm') => tree.root.findByProps({testID: size})
    .findByProps({testID: 'format-' + label});
  beforeAll(async () => {
    await Renderer.act(async () => {
      tree = Renderer.create(<>
        <View testID="sm">{formats.map(label => <MediaFormatBadge key={label} label={label} size="sm"/>)}</View>
        <MicroPill label="S01" corner/>
        <View testID="xs">{resolutions.map(label => <MediaFormatBadge key={label} label={label} size="xs"/>)}</View>
      </>);
    });
  }, 20000);
  afterAll(async () => { await Renderer.act(async () => tree.unmount()); });

  test('compact single lines have a bright top rim and integer vector coordinates', () => {
    expect(tree.root.findAllByType(Image)).toHaveLength(0);
    for (const label of formats) {
      const plate = badge(label);
      expect(style(plate)).toMatchObject({height: 20, borderRadius: 4, borderWidth: 1,
        alignItems: 'center', backgroundColor: 'rgba(255, 255, 255, 0.04)'});
      expect(style(plate).borderTopColor).toMatch(/DA$/);
      expect(style(plate).borderColor).toMatch(/66$/);
      expect(plate.props.accessibilityLabel).toBe(label);
    }
    for (const t of tree.root.findAllByType(Text)) {
      expect(t.props.numberOfLines).toBe(1);
      expect(style(t)).toMatchObject({includeFontPadding: false, textAlignVertical: 'center'});
      expect(t.props.children).not.toMatch(/ultra|uhd/i);
    }
    for (const svg of tree.root.findAllByType(Svg)) {
      expect(svg.props.viewBox).toBe('0 0 ' + svg.props.width + ' ' + svg.props.height);
      expect(svg.findAllByType(Path)[0].props.d).not.toMatch(/\d\.\d/);
    }
  });

  test('four viewfinder corners frame 4K, broadcast tiers have contrasting split cells', () => {
    const cinema = badge('4K');
    expect(marks(cinema)).toEqual(['plate-viewfinder']);
    expect(cinema.findByType(Path).props.d.match(/M/g)).toHaveLength(4);
    expect(style(cinema).width).toBe(30);
    expect(style(cinema.findByType(Text)).color).toBe('#FDE68A');
    for (const [tier, notch] of [['1080p', 'FHD'], ['720p', 'HD'], ['540p', 'SD'], ['480p', 'SD']]) {
      expect(text(badge(tier))).toEqual([notch, tier]);
      const [left, right] = badge(tier).findAllByType(Text);
      expect(style(left).color).toBe('#0A0C12');
      expect(style(left).backgroundColor).toBeTruthy();
      expect(style(right).color).not.toBe('#0A0C12');
    }
  });

  test('Dolby marks share pearl ink and have a Vision rail, three Atmos arcs or a DD+ cell', () => {
    for (const label of ['Dolby Vision', 'Atmos', 'DD+']) {
      const logo = badge(label).findAllByType(Svg)[0];
      expect(logo.props.testID).toBe('plate-dolby');
      expect(logo.findByType(Path).props.fill).toBe('#F8FAFC');
      expect(logo.findByType(Path).props.d.match(/M/g)).toHaveLength(2);
    }
    expect(style(badge('Dolby Vision'))).toMatchObject({borderLeftWidth: 2, borderLeftColor: '#7DD3FC'});
    expect(marks(badge('Atmos'))).toEqual(['plate-dolby', 'plate-wave']);
    const wave = badge('Atmos').findAllByType(Path)[1];
    expect(wave.props.stroke).toBe('#7DD3FC');
    expect(wave.props.d.match(/Q/g)).toHaveLength(3);
    expect(text(badge('DD+'))).toEqual(['DD', '+']);
  });

  test('each HDR plate has a prism and only plus formats carry an inverted plus', () => {
    for (const label of ['HDR', 'HDR10', 'HDR10+']) {
      expect(marks(badge(label))).toEqual(['plate-prism']);
      expect(badge(label).findAllByType(Svg)[0].props.width).toBe(10);
    }
    expect(formats.filter(label => text(badge(label)).includes('+'))).toEqual(['DD+', 'HDR10+']);
    expect(text(badge('HDR10+'))).toEqual(['HDR10', '+']);
    for (const [label, backgroundColor] of [['DD+', '#DBEAFE'], ['HDR10+', '#FCD34D']]) {
      expect(style(badge(label).findAllByType(Text)[1])).toMatchObject({color: '#0A0C12', backgroundColor});
    }
  });

  test('poster corners keep one text node and a resolution-colored rail without SVG work', () => {
    expect(style(tree.root.findByType(MicroPill).findByType(View))).toMatchObject({height: 17, justifyContent: 'center'});
    const rails = ['#FDE68A', '#F8FAFC', '#CBD5E1', '#94A3B8', '#94A3B8'];
    resolutions.forEach((label, i) => {
      const corner = badge(label, 'xs');
      expect(style(corner)).toMatchObject({height: 17, borderRadius: 4, borderLeftWidth: 2,
        borderLeftColor: rails[i], backgroundColor: 'rgba(15, 18, 26, 0.90)'});
      expect(text(corner)).toEqual([label]);
      expect(style(corner.findByType(Text)).color).toBe(rails[i]);
      expect(marks(corner)).toEqual([]);
    });
  });
});

test('file, probe and track aliases produce one badge per format and only the best HDR label', () => {
  expect(mediaFormats('Film.1080p.[DV.HDR.HDR10.HDR10+].DDP5.1.Atmos.mkv', {
    resolution: '3840×2160', hasDV: true, hasHDR: true, hasAtmos: true,
    audioTracks: [{codec: 'E-AC-3'}, {summary: 'Dolby Digital Plus with Dolby Atmos'}],
  })).toEqual(['4K', 'Dolby Vision', 'HDR10+', 'Atmos', 'DD+']);
  expect(mediaFormats('Film.720p.HDR.mkv', {audioTracks: [{codec: 'AAC'}, {mimeType: 'audio/eac3-joc'}]}))
    .toEqual(['720p', 'HDR', 'Atmos', 'DD+']);
  expect(mediaFormats('Archive_Dolby_Vision_HDR10_540p_DD+.mkv')).toEqual(['540p', 'Dolby Vision', 'HDR10', 'DD+']);
  expect(mediaFormats('Film.DV.480p.AC3.mkv', {hasDV: false})).toEqual(['480p']);
  expect(mediaFormats('Film.mkv', {height: 1080, hasHDR10Plus: true})).toEqual(['1080p', 'HDR10+']);
});

test.each(['EAC3', 'E-AC-3', 'Dolby Digital+', 'DD+', 'DDP5.1'])('%s is Dolby Digital Plus', codec => {
  expect(mediaFormats('Film', {audioTracks: [{codec}]})).toEqual(['DD+']);
});
