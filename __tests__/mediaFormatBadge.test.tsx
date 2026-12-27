import React from 'react';
import Renderer from 'react-test-renderer';
import {Image, StyleSheet, Text, View} from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import {MediaFormatBadge} from '../src/components/MediaFormatBadge';
import {mediaFormats} from '../src/components/mediaFormats';

test('the inline badges use a single line, small vector marks and fixed heights', async () => {
  const formats = ['Dolby Vision', 'Atmos', 'DD+', 'HDR', 'HDR10', 'HDR10+', '4K', '1080p', '720p', '540p', '480p'];
  let tree!: Renderer.ReactTestRenderer;
  await Renderer.act(async () => {
    tree = Renderer.create(<View>
      {formats.map(label => <MediaFormatBadge key={label} label={label} size="sm"/>)}
      <MediaFormatBadge label="4K" size="xs"/>
    </View>);
  });
  try {
    const badges = tree.root.findAllByType(View).filter(node => node.props.testID?.startsWith('format-'));
    expect(badges.map(node => StyleSheet.flatten(node.props.style).height)).toEqual([...formats.map(() => 20), 15]);
    expect(tree.root.findAllByType(Text).map(node => node.props.children)).toEqual([...formats, '4K']);
    expect(tree.root.findAllByType(Text).every(node => node.props.numberOfLines === 1)).toBe(true);
    expect(tree.root.findAllByType(Image)).toHaveLength(0);
    const marks = tree.root.findAllByType(MaterialCommunityIcons);
    expect(marks.map(node => node.props.name)).toEqual(['dolby', 'dolby', 'dolby']);
    expect(marks.map(node => node.props.color)).toEqual(['#38BDF8', '#E2E8F0', '#CBD5E1']);
  } finally { await Renderer.act(async () => tree.unmount()); }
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
