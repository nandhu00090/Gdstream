import React from 'react';
import Renderer, {act} from 'react-test-renderer';
import {Pressable, ScrollView} from 'react-native';
import {HeroCarousel} from '../src/components/StudioRails';

jest.mock('react-native-vector-icons/MaterialIcons', () => 'Icon');

test('hero paging pauses during touch and while Home is covered', async () => {
  jest.useFakeTimers();
  const cards = ['Aster', 'Orbit'].map(title => ({key: title, title, tags: [], play: jest.fn()}));
  const Button = (props: React.ComponentProps<typeof Pressable> & {focusId?: string}) => <Pressable {...props} />;
  const render = (active: boolean) => <HeroCarousel active={active} cards={cards} Button={Button}
    focused={jest.fn()} restoreFocus={jest.fn()} />;
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(render(true)); });
    const current = () => tree.root.findAllByType(Button).find(b => b.props.focusId === 'featured_play')!.props.accessibilityLabel;
    const scroll = tree.root.findByType(ScrollView);
    await act(async () => scroll.props.onTouchStart!({} as any));
    await act(async () => { jest.advanceTimersByTime(7000); });
    expect(current()).toBe('Play Aster');
    await act(async () => scroll.props.onTouchEnd!({} as any));
    await act(async () => { jest.advanceTimersByTime(5500); });
    expect(current()).toBe('Play Orbit');
    await act(async () => tree.update(render(false)));
    await act(async () => { jest.advanceTimersByTime(7000); });
    expect(current()).toBe('Play Orbit');
  } finally {
    await act(async () => tree?.unmount());
    jest.useRealTimers();
  }
});
