"""Regenerate the 60 fps mobile launch composition using only the standard library."""
import json
import math
from pathlib import Path

W, H, END = 1080, 420, 82
WHITE, RUBY, BEVEL, ROSE = "FFFFFF", "E50914", "8B0A1A", "FF6B7A"
# Straight-line contours from the bundled Plus Jakarta Sans Bold (1000 units/em).
# Positions correspond to the 216 x 84 dp LaunchLockup at five art units per dp.
LETTERS = {
    "N": (366, [(72,0),(72,745),(178,745),(533,267),(533,745),(669,745),(669,0),(562,0),(208,487),(208,0)]),
    "Y": (623, [(262,0),(262,330),(11,745),(166,745),(330,468),(494,745),(649,745),(399,331),(399,0)]),
    "X": (879, [(11,0),(255,375),(13,745),(169,745),(331,497),(492,745),(648,745),(407,375),(650,0),(494,0),(331,252),(167,0)]),
}


def fixed(value):
    return {"a": 0, "k": value}


def animated(*stops):
    keys = []
    for frame, value in stops:
        keys.append({"t": frame, "s": value if isinstance(value, list) else [value]})
    for key, following in zip(keys, keys[1:]):
        key.update(e=following["s"], o={"x": 0.22, "y": 0.75}, i={"x": 0.32, "y": 1})
    return {"a": 1, "k": keys}


def prop(value):
    return value if isinstance(value, dict) else fixed(value)


def transform(position=(0, 0), scale=(100, 100), rotation=0, opacity=100):
    return dict(a=fixed([0, 0]), p=prop(position), s=prop(scale), r=prop(rotation), o=prop(opacity))


def color(code):
    return fixed([round(int(code[i:i + 2], 16) / 255, 5) for i in (0, 2, 4)] + [1])


def path(vertices, closed=True):
    zeros = [[0, 0] for _ in vertices]
    return {"ty": "sh", "ks": fixed({"c": closed, "v": vertices, "i": zeros, "o": zeros})}


def hexagon(radius):
    h = radius / 2
    return [[radius, 0], [h, radius], [-h, radius], [-radius, 0], [-h, -radius], [h, -radius]]


def stroke(tint, width):
    return dict(ty="st", c=color(tint), w=prop(width), o=fixed(100), lc=2, lj=2)


def fill(tint):
    return dict(ty="fl", c=color(tint), o=fixed(100), r=1)


def group(name, *items, **motion):
    return dict(ty="gr", nm=name, it=[*items, dict(ty="tr", **transform(**motion))])


def trim(start, end):
    return dict(ty="tm", s=fixed(0), e=animated((start, 0), (end, 100)), o=fixed(-90), m=1)


def layer(name, shapes, first=0, last=END, **motion):
    return dict(ty=4, nm=name, ip=first, op=last, st=0, sr=1, ks=transform(**motion), shapes=shapes)


def indexed(layers):
    for i, item in enumerate(layers, 1):
        item["ind"] = i
    return layers


def zoom(*stops):
    return animated(*[(frame, [size, size]) for frame, size in stops])


def slide(offset):
    return animated((24, [540 + offset, 210]), (49, [180 + offset, 210]))


def ruby():
    outer, inner = hexagon(145), hexagon(100)
    facets = []
    for i, tint in enumerate(("A30A22", "C81332", "840C23", "FD4A64", "FF8490", "CB1839")):
        j = (i + 1) % 6
        facets.append(group("Bevel facet", path([outer[i], outer[j], inner[j], inner[i]]), fill(tint)))
    return layer("Faceted ruby O", [
        group("Crimson construction", path(outer), stroke(RUBY, 10), trim(0, 18)),
        group("Inner ruby bevel", path(inner), stroke(BEVEL, 12), trim(3, 22)),
        group("Cut faces", *facets, opacity=animated((9, 0), (22, 100))),
        group("Rose glint", path(outer[3:6], False), stroke(ROSE, 5), trim(10, 22)),
    ], position=slide(0), scale=zoom((0, 0), (14, 114), (18, 96), (22, 100)),
       rotation=animated((0, -24), (16, 3), (22, 0)))


def impact():
    layers = []
    for i, start in enumerate((14, 19)):
        width = animated((start, 5 - i), (start + 20, 0))
        layers.append(layer(f"Shockwave {i + 1}", [group("Ripple", path(hexagon(150)), stroke(ROSE, width))],
                            start, start + 21, position=[540, 210],
                            scale=zoom((start, 82), (start + 20, 141)),
                            opacity=animated((start, 80), (start + 20, 0))))
    for i in range(8):
        angle = (i + 0.5) * math.pi / 4
        def radial(radius):
            return [round(540 + math.cos(angle) * radius, 2), round(210 + math.sin(angle) * radius, 2)]
        start = 14 + i % 3
        layers.append(layer(f"Spark {i + 1}", [group("Diamond", path([[-13, 0], [0, -4], [13, 0], [0, 4]]),
                                                    fill(WHITE if i % 3 == 0 else ROSE))],
                            start, 40, position=animated((start, radial(130)), (39, radial(195 + i % 3 * 11))),
                            rotation=round(math.degrees(angle), 2), scale=zoom((start, 112), (39, 12)),
                            opacity=animated((start, 100), (28, 90), (40, 0))))
    return layers


def letter_shape(ch):
    # With Android font padding off, cap height is .745em and baseline is .372em below center.
    return path([[round(x * .26, 2), round((372 - y) * .26, 2)] for x, y in LETTERS[ch][1]])


def composition():
    glyphs = []
    silhouette = [group("Gem rim", path(hexagon(123)), stroke(WHITE, 48), position=[180, 210])]
    for i, (ch, (x, _)) in enumerate(LETTERS.items()):
        start = 24 + i * 4
        glyphs.append(layer(ch, [group(ch, letter_shape(ch), fill(WHITE))],
                            position=animated((start, [x - 105, 210]), (start + 13, [x + 4, 210]), (start + 22, [x, 210])),
                            scale=zoom((start, 72), (start + 13, 106), (start + 22, 100)),
                            opacity=animated((start, 0), (start + 8, 100))))
        silhouette.append(group(ch, letter_shape(ch), fill(WHITE), position=[x, 210]))

    # Android alpha mattes consume the immediately preceding layer. The reveal
    # boundary follows the moving right edge of the gem, even midway through its slide.
    mask = layer("Letter reveal aperture", [path([[0,-210],[W,-210],[W,210],[0,210]]), fill(WHITE)],
                 position=slide(155))
    letters = dict(ty=0, nm="Masked NYX", refId="letters", w=W, h=H, ks=transform(), tt=1, ip=0, op=END, st=0, sr=1)
    sweep = layer("Diagonal specular sweep", [
        group("Rose reflection", path([[-86,-210],[-26,-210],[91,210],[30,210]]), fill("FFB5C3")),
        group("Silver edge", path([[-24,-210],[-17,-210],[100,210],[93,210]]), fill(WHITE)),
    ], 54, 75, position=animated((54, [-105, 210]), (74, [W + 105, 210])),
       opacity=animated((54, 0), (57, 64), (70, 48), (74, 0)))
    sweep["tt"] = 1
    return dict(v="5.12.2", fr=60, ip=0, op=END, w=W, h=H, nm="Onyx premiere", ddd=0,
                assets=[dict(id="letters", layers=indexed(glyphs))],
                layers=indexed([layer("Final lockup matte", silhouette, 54, 75), sweep,
                                *impact(), mask, letters, ruby()]))


if __name__ == "__main__":
    target = Path(__file__).resolve().parents[1] / "assets" / "onyx_intro.json"
    target.write_text(json.dumps(composition(), separators=(",", ":"), allow_nan=False) + "\n")
