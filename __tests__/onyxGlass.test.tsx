import React from 'react';
import Renderer from 'react-test-renderer';
import {AccessibilityInfo, Alert, Animated, DeviceEventEmitter, Dimensions, Modal, PanResponder, Platform, TurboModuleRegistry, StyleSheet, Text, View} from 'react-native';
import {SafeAreaInsetsContext} from 'react-native-safe-area-context';
import {SelectedVersionCard, VersionSheet} from '../src/components/VersionCard';
import {MediaSpecsCard} from '../src/components/MediaSpecs';
import {OnyxHeartButton} from '../src/components/OnyxHeartButton';
import {fitBadges, MetadataBadges} from '../src/components/MetadataBadges';
import {dockTransfer, LiquidBottomBar} from '../src/components/LiquidBottomBar';
import {onyxHaptics} from '../src/utils/onyxHaptics';
import {BlurView} from '@nguyenduy1412/react-native-blur';
import {StudioDiagnostics} from '../src/components/StudioDiagnostics';
import {HomeFilterSheet, defaultFilters} from '../src/components/HomeFilterSheet';
import {GlassSurface} from '../src/components/GlassSurface';
import {GlassPressable} from '../src/components/OnyxGlass';

jest.mock('../src/startupSound', () => ({}));
jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');

const Button = ({Component, children, ...props}: any) => <Component {...props}>{children}</Component>;
let tree: Renderer.ReactTestRenderer;
beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
});
afterEach(async () => {
  await Renderer.act(async () => tree?.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});
const tap = (fn: () => void) => Renderer.act(async () => { fn(); });

test.each([false, true])('the heart toggles once per tap without a long-press picker (reduce motion %s)', async reduced => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(reduced);
  const impact = jest.spyOn(onyxHaptics, 'impact');
  const tick = jest.spyOn(onyxHaptics, 'tick');
  const timing = jest.spyOn(Animated, 'timing');
  const toggle = jest.fn();
  function Details() {
    const [saved, setSaved] = React.useState(false);
    return <OnyxHeartButton buttonId="detail_fav_btn" Button={Button} saved={saved}
      onToggle={() => { toggle(); setSaved(value => !value); }}/>;
  }
  await Renderer.act(async () => { tree = Renderer.create(<Details/>); });
  const heart = () => tree.root.findByType(GlassPressable);
  await tap(heart().props.onPress);
  expect(heart().props.accessibilityState.selected).toBe(true);
  expect(impact).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByProps({testID: 'heart-burst'}).length > 0).toBe(!reduced);
  if (!reduced) {
    expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({toValue: 1.28, useNativeDriver: true}));
    expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({duration: 320, useNativeDriver: true}));
  }
  impact.mockClear();
  await tap(heart().props.onPress);
  expect(heart().props.accessibilityState.selected).toBe(false);
  expect(tick).toHaveBeenCalledTimes(1);
  expect(toggle).toHaveBeenCalledTimes(2);
  expect(heart().props.onLongPress).toBeUndefined();
  expect(heart().props.accessibilityActions).toBeUndefined();
  expect(tree.root.findAllByType(Modal)).toHaveLength(0);
  expect(tree.root.findAllByType(Text).map(label => label.props.children)).toEqual(['My List']);
}, 20000);

test('the anchored bar names all four tabs but labels only the active one, and clears the inset', async () => {
  jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
  const spring = jest.spyOn(Animated, 'spring');
  const impact = jest.spyOn(onyxHaptics, 'impact');
  const tick = jest.spyOn(onyxHaptics, 'tick');
  const openFilters = jest.fn();
  function Home() {
    const [category, select] = React.useState('all');
    return <LiquidBottomBar Button={Button} insets={{bottom: 22, left: 0, right: 18}} filtered
      openFilters={openFilters} category={category} select={select}/>;
  }
  await Renderer.act(async () => { tree = Renderer.create(<Home/>); });
  const get = (id: string) => tree.root.findByProps({testID: id});
  const style = (id: string) => StyleSheet.flatten(get(id).props.style);
  const press = (id: string) => tap(tree.root.findByProps({focusId: 'dock_' + id}).props.onPress);
  const measure = (width: number) => tap(() => get('dock-tabs').props.onLayout({nativeEvent: {layout: {width}}}));
  expect(style('home-navigation')).toMatchObject({bottom: 0, left: 0, right: 0});
  expect(style('liquid-bottom-bar')).toMatchObject({paddingBottom: 22, paddingRight: 18});
  expect(style('dock-orb-row')).toMatchObject({paddingRight: 34, marginBottom: 12});
  expect(get('dock-scrim').props.pointerEvents).toBe('none');
  expect(style('dock-scrim')).toMatchObject({left: 0, right: 0, bottom: 0});
  expect(get('dock-orb-row').findByProps({focusId: 'dock_filter'})).toBeTruthy();
  expect(get('filter-active-dot')).toBeTruthy();
  expect(tree.root.findAllByProps({testID: 'dock-spotlight'})).toHaveLength(0);
  await measure(320);
  await press('all');
  expect(impact).not.toHaveBeenCalled();
  const ids = ['all', 'movies', 'series', 'watchlist'];
  const labels = ['Home', 'Movies', 'Series', 'My List'];
  for (const [i, id] of ids.entries()) {
    await press(id);
    expect(get('liquid-bottom-bar').findAllByType(Text).map(n => n.props.children)).toEqual([labels[i]]);
    const buttons = get('liquid-bottom-bar').findAllByType(Button);
    expect(buttons.map(n => n.props.accessibilityLabel)).toEqual(labels);
    expect(buttons.filter(n => n.props.accessibilityState.selected).map(n => n.props.focusId)).toEqual(['dock_' + id]);
    expect(style('dock-spotlight').transform[0].translateX.__getValue()).toBe(i * 80);
  }
  await measure(600);
  expect(style('dock-spotlight').transform[0].translateX.__getValue()).toBe(470);
  expect(spring).not.toHaveBeenCalled();
  expect(impact).not.toHaveBeenCalled();
  await press('filter');
  expect(openFilters).toHaveBeenCalledTimes(1);
  expect(tick).not.toHaveBeenCalled();
});

test('the spotlight glides to a new tab on the native driver and realigns immediately after rotation', async () => {
  let setMotion!: (reduced: boolean) => void;
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockImplementationOnce(() => new Promise(resolve => { setMotion = resolve; }));
  jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
  const spring = jest.spyOn(Animated, 'spring');
  const props = {Button, insets: {bottom: 0, left: 0, right: 0}, filtered: false, select: jest.fn(), openFilters: jest.fn()};
  await Renderer.act(async () => { tree = Renderer.create(<LiquidBottomBar {...props} category="all"/>); });
  const layout = (width: number) => tap(() => tree.root.findByProps({testID: 'dock-tabs'}).props.onLayout({nativeEvent: {layout: {width}}}));
  await layout(320);
  expect(spring).not.toHaveBeenCalled();
  await tap(() => setMotion(false));
  expect(spring).not.toHaveBeenCalled();
  const measured = tree.root.findByProps({testID: 'dock-spotlight'});
  await layout(0);
  expect(tree.root.findByProps({testID: 'dock-spotlight'})).toBe(measured);
  await layout(320);
  expect(spring).not.toHaveBeenCalled();
  await tap(() => tree.update(<LiquidBottomBar {...props} category="series"/>));
  expect(spring).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({toValue: 160, useNativeDriver: true}));
  spring.mockClear();
  await layout(600);
  const spotlight = StyleSheet.flatten(tree.root.findByProps({testID: 'dock-spotlight'}).props.style);
  expect(spotlight.transform[0].translateX.__getValue()).toBe(320);
  expect(spring).not.toHaveBeenCalled();
});

test('Fire TV confirmations and filters keep focusable controls without a drag surface', async () => {
  jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
  const control = {visible: true, closing: false, show: jest.fn(), close: jest.fn(), onClosed: jest.fn()};
  await tap(() => { tree = Renderer.create(<StudioDiagnostics page="logout" control={control}
    confirm={jest.fn()} caps={null} version="test" instant/>); });
  expect(tree.root.findByType(GlassSurface)).toBeTruthy();
  expect(tree.root.findAllByProps({testID: 'swipe-sheet'})).toHaveLength(0);
  const cancel = tree.root.findByProps({nativeID: 'studio_cancel'});
  expect(cancel.props).toMatchObject({focusable: true, hasTVPreferredFocus: true});
  await tap(cancel.props.onPress);
  await tap(() => tree.unmount());
  expect(control.close).toHaveBeenCalledTimes(1);
  await tap(() => { tree = Renderer.create(<HomeFilterSheet control={control} Button={View} change={jest.fn()}
    value={defaultFilters} inset={0} instant/>); });
  expect(tree.root.findByType(GlassSurface)).toBeTruthy();
  expect(tree.root.findAllByProps({testID: 'swipe-sheet'})).toHaveLength(0);
  await tap(tree.root.findByProps({focusId: 'filter_close'}).props.onPress);
  expect(control.close).toHaveBeenCalledTimes(2);
});

test('Fire TV Select holds never open a reaction picker and a normal click toggles once', async () => {
  const tv = jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(true);
  const onToggle = jest.fn();
  try {
    await Renderer.act(async () => {
      tree = Renderer.create(<OnyxHeartButton buttonId="fav" Button={Button} saved={false} onToggle={onToggle}/>);
    });
    const heart = () => tree.root.findByType(GlassPressable);
    const key = (eventKeyAction: number) => DeviceEventEmitter.emit('onHWKeyEvent', {eventType: 'select', eventKeyAction});
    await tap(() => { key(0); jest.advanceTimersByTime(200); key(1); jest.advanceTimersByTime(500); });
    expect(tree.root.findAllByType(Modal)).toHaveLength(0);
    await tap(() => { key(0); jest.advanceTimersByTime(510); key(1); });
    expect(tree.root.findAllByType(Modal)).toHaveLength(0);
    expect(onToggle).not.toHaveBeenCalled();
    await tap(heart().props.onPress);
    expect(onToggle).toHaveBeenCalledTimes(1);
  } finally { tv.mockRestore(); }
});


test.each([false, true])('all four mobile tab centers stay fixed and the pill tracks one slot (Filter visible %s)', async filtered => {
  const ids = ['all', 'movies', 'series', 'watchlist'];
  const labels = ['Home', 'Movies', 'Series', 'My List'];
  const dock = (category: string) => <LiquidBottomBar category={category} filtered={filtered} Button={Button}
    select={jest.fn()} openFilters={jest.fn()} insets={{left: 0, right: 0, bottom: 0}}/>;
  await tap(() => { tree = Renderer.create(dock('all')); });
  const get = (testID: string) => tree.root.findByProps({testID});
  const style = (id: string) => StyleSheet.flatten(get(id).props.style);
  for (const width of [327, 512]) {
    await tap(() => get('dock-tabs').props.onLayout({nativeEvent: {layout: {width}}}));
    const inner = width - (filtered ? width / 5 : 0);
    const slotWidth = inner / 4;
    for (const index of [0, 1, 2, 3, 1, 0]) {
      await tap(() => tree.update(dock(ids[index])));
      ids.forEach((id, i) => {
        const slot = style('dock-slot-' + id);
        expect(slot).toMatchObject({flex: 1, flexBasis: 0, minWidth: 0, alignItems: 'center', justifyContent: 'center'});
        expect(slot.transform[0].translateX.__getValue()).toBe(0);
        const button = get('dock-slot-' + id).findByType(Button);
        expect(button.props.accessibilityLabel).toBe(labels[i]);
        expect(StyleSheet.flatten(button.props.style)).toMatchObject({flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center'});
        if (i === index) {
          const caption = button.findByType(Text);
          expect(caption.props.numberOfLines).toBe(1);
          expect(StyleSheet.flatten(caption.parent!.props.style)).toMatchObject({position: 'absolute', left: 0, right: 0});
        }
      });
      const pill = style('dock-pill');
      const x = pill.transform[0].translateX.__getValue();
      expect(pill.width).toBeCloseTo(slotWidth);
      expect(x).toBeCloseTo(index * slotWidth);
      const glass = style('dock-pill-glass');
      expect(x + glass.left + glass.width / 2 + glass.transform[0].translateX.__getValue())
        .toBeCloseTo(inner * [.125, .375, .625, .875][index]);
    }
  }
});

test('the mobile dock slides the slate-blue pill and reveals Filter as a matching fifth slot', async () => {
  const detect = jest.spyOn(PanResponder, 'create');
  const native = {tick: jest.fn(), impact: jest.fn(), getConstants: () => ({})};
  const getModule = TurboModuleRegistry.get;
  jest.spyOn(TurboModuleRegistry, 'get').mockImplementation(name =>
    name === 'OnyxHaptics' ? native : getModule(name));
  const openFilters = jest.fn();
  const props = {Button, insets: {bottom: 16, left: 0, right: 0}, openFilters};
  function Home({filtered, sheetVisible}: {filtered: boolean; sheetVisible: boolean}) {
    const [category, select] = React.useState('all');
    return <LiquidBottomBar {...props} {...{category, select, filtered, sheetVisible}}/>;
  }
  const update = (filtered: boolean, sheetVisible: boolean) => tap(() => tree.update(<Home {...{filtered, sheetVisible}}/>));
  await tap(() => { tree = Renderer.create(<Home filtered={false} sheetVisible={false}/>); });
  const get = (testID: string) => tree.root.findByProps({testID});
  const style = (testID: string) => StyleSheet.flatten(get(testID).props.style);
  const delay = (ms: number) => tap(() => jest.advanceTimersByTime(ms));
  const gesture = detect.mock.calls[0][0];
  async function swipe(dx: number, dy = 0, start = 100) {
    const drag = {dx, dy, moveX: start + dx, numberActiveTouches: 1} as any;
    const claimed = gesture.onMoveShouldSetPanResponderCapture!({} as any, drag);
    if (claimed) await tap(() => gesture.onPanResponderGrant!({} as any, drag));
    return claimed;
  }
  const check = (visible: boolean) => {
    expect(get('dock-filter-slot').props.pointerEvents).toBe(visible ? 'auto' : 'none');
    expect(style('dock-filter-slot').opacity.__getValue()).toBe(visible ? 1 : 0);
    expect(style('dock-tabs').paddingRight).toBe(visible ? 72 : 0);
  };
  expect(style('home-navigation')).toMatchObject({left: 12, right: 12, bottom: 24});
  expect(tree.root.findAllByProps({testID: 'dock-orb-row'})).toHaveLength(0);
  await tap(() => get('dock-tabs').props.onLayout({nativeEvent: {layout: {width: 360}}}));
  const glassPill = {backgroundColor: 'rgba(96, 145, 220, 0.22)', borderColor: 'rgba(165, 200, 255, 0.24)',
    borderTopColor: 'rgba(189, 218, 255, 0.40)', borderWidth: 1, borderRadius: 24, top: 5, bottom: 5};
  expect(style('liquid-bottom-bar')).toMatchObject({borderRadius: 30, overflow: 'hidden'});
  expect(style('dock-pill-glass')).toMatchObject(glassPill);
  check(false);
  expect(await swipe(8)).toBe(false);
  expect(await swipe(32, 40)).toBe(false);
  expect(await swipe(40, 0, 5)).toBe(false);
  for (const [i, label] of ['Home','Movies','Series','My List'].entries()) {
    const button = tree.root.findByProps({accessibilityLabel: label});
    await tap(button.props.onPress);
    expect(button.findByType(Text).props.children).toBe(label);
    expect(style('dock-pill').transform[0].translateX.__getValue()).toBe(i * 90);
  }
  expect(native.tick).toHaveBeenCalledTimes(3);
  expect(await swipe(32)).toBe(true);
  expect(native.impact).toHaveBeenCalledTimes(1);
  check(true);
  const filter = () => tree.root.findByProps({focusId: 'dock_filter'});
  expect(style('dock-pill').transform[0].translateX.__getValue()).toBe(3 * 72);
  expect(style('dock-filter-slot').width).toBe(72);
  expect(style('dock-filter-divider')).toMatchObject({width: 1, height: 24, backgroundColor: 'rgba(148, 184, 255, 0.16)'});
  expect(filter().findByType(Text).props.children).toBe('Filter');
  expect(style('dock-filter-content')).toMatchObject({flexDirection: 'column', gap: 2, alignItems: 'center'});
  expect(filter().findByType(Text).parent?.props.testID).toBe('dock-filter-content');
  expect(StyleSheet.flatten(filter().findByType(Text).props.style)).toMatchObject({color: '#8A94A6'});
  expect(StyleSheet.flatten(filter().props.style).backgroundColor).toBeUndefined();
  expect(StyleSheet.flatten(filter().props.style).borderWidth).toBeUndefined();
  expect(tree.root.findAllByProps({testID: 'dock-filter-pill'})).toHaveLength(0);
  expect(tree.root.findAllByProps({testID: 'filter-active-dot'})).toHaveLength(0);
  await delay(3499);
  check(true);
  await delay(1);
  check(false);
  await swipe(32);
  await tap(tree.root.findByProps({focusId: 'dock_filter'}).props.onPress);
  expect(native.impact).toHaveBeenCalledTimes(3);
  expect(openFilters).toHaveBeenCalledTimes(1);
  await update(false, true);
  await delay(5000);
  check(true);
  await update(false, false);
  await delay(3500);
  check(false);
  await update(true, false);
  expect(style('dock-filter-pill')).toMatchObject({...glassPill, width: style('dock-pill-glass').width});
  expect(style('dock-filter-pill').transform[0].scaleX).toBe(style('dock-pill-glass').transform[1].scaleX);
  expect(style('filter-active-dot').backgroundColor).toBe('#A9E9FF');
  expect(StyleSheet.flatten(filter().findByType(Text).props.style).color).toBe('#FFFFFF');
  expect(await swipe(-40)).toBe(false);
  await delay(5000);
  check(true);
  await update(true, true);
  await update(false, true);
  await delay(5000);
  check(true);
  await update(false, false);
  await delay(2499);
  check(true);
  await delay(1);
  check(false);
  await swipe(40);
  await swipe(-40);
  check(false);
});

test.each([
  [31, false, false, false, true], [36, true, false, false, false],
  [30, false, false, false, false], [34, false, true, false, false], [35, false, false, true, false],
] as const)('glass on API %i, TV %s, reduced transparency %s, high contrast %s', async (api, tv, reduced, contrast, native) => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(api);
  jest.spyOn(Platform, 'isTV', 'get').mockReturnValue(tv);
  jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(reduced);
  jest.spyOn(AccessibilityInfo, 'isHighTextContrastEnabled').mockResolvedValue(contrast);
  await tap(() => { tree = Renderer.create(<GlassSurface radius={30}/>); });
  const blur = tree.root.findAllByType(BlurView);
  expect(blur).toHaveLength(native ? 1 : 0);
  if (native) expect(blur[0].props).toMatchObject({mode: 'backdrop', blurRadius: 16, syncVideo: false});
  expect(tree.root.findAllByType(View).some(v =>
    StyleSheet.flatten(v.props.style)?.backgroundColor === 'rgba(10, 12, 18, 0.64)')).toBe(true);
});

test('selecting a mobile dock tab springs to its slot and ticks once', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  const spring = jest.spyOn(Animated, 'spring');
  const tick = jest.spyOn(onyxHaptics, 'tick');
  function Dock() {
    const [category, select] = React.useState('all');
    return <LiquidBottomBar Button={Button} category={category} select={select}
      insets={{left: 0, bottom: 0, right: 0}} filtered={false} openFilters={jest.fn()}/>;
  }
  await tap(() => { tree = Renderer.create(<Dock/>); });
  spring.mockClear();
  await tap(tree.root.findByProps({focusId: 'dock_series'}).props.onPress);
  expect(spring).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({toValue: 2, useNativeDriver: true}));
  expect(tick).toHaveBeenCalledTimes(1);
});

test('a narrow quality card keeps its two plate rows and a single accessible release selector', async () => {
  jest.spyOn(Dimensions, 'get').mockReturnValue({width: 320, height: 720, scale: 3, fontScale: 1});
  const formats = ['1080p', 'Dolby Vision', 'HDR10+', 'Atmos', 'DD+'];
  const options = ['WEB-DL', 'REMUX'].map(title => ({key: title, title, tier: '1080p', formats, detail: 'HEVC'}));
  const show = jest.fn();
  const card = (playingIndex?: number) => <SelectedVersionCard Button={View} selectedIndex={0} options={options}
    open={false} show={show} instant playingIndex={playingIndex}/>;
  await tap(() => { tree = Renderer.create(card()); });
  for (const playing of [false, true]) {
    if (playing) await tap(() => tree.update(card(0)));
    const trigger = tree.root.findByProps({focusId: 'detail_quality_btn'});
    const badges = trigger.findAllByType(View).filter(node => node.props.testID?.startsWith('format-'));
    expect(badges.map(b => b.props.accessibilityLabel)).toEqual(formats);
    expect(badges.map(b => StyleSheet.flatten(b.props.style).height)).toEqual([20, 20, 20, 20, 20]);
    expect(new Set(badges.map(b => b.parent?.parent)).size).toBe(2);
    expect(trigger.props.accessibilityLabel).toContain('Dolby Vision');
    expect(trigger.findAllByType(Text).map(t => t.props.children)).toEqual(
      expect.arrayContaining(['FHD', '1080p', 'DV', 'HDR10', 'Atmos', 'DD', playing ? 'Playing' : '+1 more']));
    await tap(trigger.props.onPress);
  }
  expect(show).toHaveBeenCalledTimes(2);
});

test.each(['quality', 'media', 'logs', 'specs', 'logout', 'filter'] as const)(
  '%s keeps its last action clear as navigation changes from gestures to three buttons',
  async page => {
    const control = {visible: true, closing: false, show: jest.fn(), close: jest.fn(), onClosed: jest.fn()};
    const content = page === 'quality'
      ? <VersionSheet Button={View} control={control} selectedIndex={0} choose={jest.fn()} instant
          options={[{key: 'last', title: 'REMUX', formats: ['1080p'], tier: '1080p', detail: 'AVC'}]}/>
      : page === 'media'
        ? <MediaSpecsCard instant control={control} closeButton={<View/>} title="Full Specs" status="ready"
            filename="film.mkv">{() => <View/>}</MediaSpecsCard>
        : page === 'filter'
          ? <HomeFilterSheet Button={View} control={control} change={jest.fn()} value={defaultFilters} inset={0} instant/>
          : <StudioDiagnostics page={page} control={control} confirm={jest.fn()} caps={null} version="test" instant/>;
    const render = (bottom: number) => <SafeAreaInsetsContext.Provider value={{top: 32, left: 0, right: 0, bottom}}>
      {content}
    </SafeAreaInsetsContext.Provider>;
    await tap(() => { tree = Renderer.create(render(16)); });
    const modal = tree.root.findByType(Modal);
    expect(modal.props).toMatchObject({statusBarTranslucent: true, navigationBarTranslucent: true});
    const sheet = tree.root.findByProps({testID: 'swipe-sheet'});
    for (const bottom of [16, 48]) {
      await tap(() => tree.update(render(bottom)));
      const style = StyleSheet.flatten(sheet.props.style);
      if (page === 'filter') expect(style.marginBottom).toBe(bottom + 68);
      else if (page === 'media') expect(style.paddingBottom).toBe(Math.max(18, bottom));
      else expect(style.paddingBottom).toBe(bottom + 12);
      expect(sheet.findByProps({testID: 'sheet-drag-header'})).toBeTruthy();
    }
  },
);

test('222dp badges reserve a full overflow target and right gutter as fonts grow', () => {
  const widths = [34, 42, 28, 48, 75];
  expect(fitBadges(widths, 222, 5, 34)).toBe(4);
  expect(fitBadges(widths.map(w => w * 1.3), 222, 5, 42)).toBe(3);
  expect(fitBadges(widths, 259, 5, 34)).toBe(5);
  expect(fitBadges(widths, 52, 5, 34)).toBe(0);
});

test.each([[0, 1], [3, 0]])('dock labels and icon follow the pill from %i to %i', (from, to) => {
  const selection = new Animated.Value(from);
  const transfer = dockTransfer(selection, from, to)!;
  const values = () => [transfer.out, transfer.incoming, transfer.emphasis].map(v => (v as any).__getValue());
  expect(values()).toEqual([1, 0, 1]);
  selection.setValue(from + (to - from) * .76);
  expect(values()[0]).toBe(0);
  expect(values()[1]).toBeGreaterThan(0);
  expect(values()[2]).toBeCloseTo(1.06);
  selection.setValue(to);
  expect(values()).toEqual([0, 1, 1]);
});

test('measured attributes expose a focusable +N and restore complete badges when space grows', async () => {
  const labels = ['2026', '★ 7.1', '4K', 'HDR10', 'Multi Audio'];
  await tap(() => { tree = Renderer.create(<MetadataBadges id="attributes" Button={View} style={{}} gap={5}
    labels={labels} render={label => <Text>{label}</Text>}/>); });
  const row = () => tree.root.findByProps({testID: 'attributes'});
  const layout = (width: number) => ({nativeEvent: {layout: {width}}});
  const cells = row().findAllByType(View).filter(v => v.props.onLayout && v.findAllByType(Text).length === 1);
  expect(cells).toHaveLength(6);
  await tap(() => {
    row().props.onLayout(layout(222));
    cells.forEach((v, i) => v.props.onLayout!(layout([34, 42, 28, 48, 75, 34][i]) as any));
  });
  const more = row().findByProps({focusId: 'attributes_more'});
  expect(more.props.accessibilityLabel).toBe('Show all attributes, 1 more');
  expect(row().findAllByProps({children: 'Multi Audio'})).toHaveLength(0);
  const display = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await tap(more.props.onPress);
  expect(display).not.toHaveBeenCalled();
  expect(tree.root.findByType(Modal).findAllByType(Text).map(t => t.props.children)).toEqual(['All attributes', '✕', ...labels]);
  await tap(tree.root.findByType(Modal).props.onRequestClose);
  display.mockRestore();
  await tap(() => row().props.onLayout(layout(300)));
  expect(row().findAllByProps({focusId: 'attributes_more'})).toHaveLength(0);
  expect(row().findAllByType(Text).map(t => t.props.children)).toEqual(labels);
});
