import {TMDB_IMAGES} from '../tmdbEndpoints';
import {displayArtwork, largeArtworkScreen} from '../src/components/imageSizing';

const cdn = TMDB_IMAGES + '/';
test.each([
  ['poster', 'w342'], ['avatar', 'w185'], ['thumbnail', 'w500'], ['hero', 'w780'],
] as const)('%s uses %s for cached, original and relative TMDB artwork', (role, size) => {
  for (const path of ['original', 'w1280', 'w500']) {
    expect(displayArtwork('https://image.tmdb.org/t/p/' + path + '/title.jpg?v=2', role)).toBe(cdn + size + '/title.jpg?v=2');
    expect(displayArtwork(cdn + path + '/title.jpg?v=2', role)).toBe(cdn + size + '/title.jpg?v=2');
  }
  expect(displayArtwork('/title.jpg', role)).toBe(cdn + size + '/title.jpg');
  expect(displayArtwork('https://another.example/original/title.jpg', role)).toBe('https://another.example/original/title.jpg');
  expect(displayArtwork('file:///data/photo.jpg', role)).toBe('file:///data/photo.jpg');
  const external = 'https://covers.example/t/p/original/title.jpg';
  expect(displayArtwork(external, role)).toBe(external);
  expect(displayArtwork(' ', role)).toBeUndefined();
});

test('landscape phones keep the phone backdrop while tablets and TV use w1280', () => {
  const size = (width: number, height: number, tv: boolean) =>
    displayArtwork('/scene.jpg', 'hero', largeArtworkScreen(width, height, tv));
  expect(size(844, 390, false)).toBe(cdn + 'w780/scene.jpg');
  expect(size(800, 1280, false)).toBe(cdn + 'w1280/scene.jpg');
  expect(size(960, 540, true)).toBe(cdn + 'w1280/scene.jpg');
});
