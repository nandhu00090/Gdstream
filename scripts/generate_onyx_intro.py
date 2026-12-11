"""Regenerate the 60 fps mobile launch composition using only the standard library."""
import json
import math
from pathlib import Path

END = 34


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


def stroke(tint, width):
    return dict(ty="st", c=color(tint), w=prop(width), o=fixed(100), lc=2, lj=2)


def fill(tint):
    return dict(ty="fl", c=color(tint), o=fixed(100), r=1)


def layer(name, shapes, first=0, last=END, **motion):
    return dict(ty=4, nm=name, ip=first, op=last, st=0, sr=1, ks=transform(**motion), shapes=shapes)


def indexed(layers):
    for i, item in enumerate(layers, 1):
        item["ind"] = i
    return layers


def zoom(*stops):
    return animated(*[(frame, [size, size]) for frame, size in stops])


def composition():
    center = [270, 270]
    def circle(diameter):
        return dict(ty="el", p=fixed([0, 0]), s=fixed([diameter, diameter]), d=1)

    layers = []
    for i, (frame, tint) in enumerate([(7, "E50914"), (10, "FF4D6D")]):
        end = frame + 20
        layers.append(layer(f"Shockwave {i + 1}", [
            circle(204), stroke(tint, animated((frame, 22), (frame + 9, 12), (end, 0)))
        ], frame, end + 1, position=center, scale=zoom((frame, 65), (end, 235)),
            opacity=animated((frame, 100), (frame + 10, 90), (end, 0))))

    for i in range(10):
        angle = (i + .35) * math.tau / 10
        start = 8 + i % 3
        def radial(radius):
            return [round(270 + math.cos(angle) * radius, 2), round(270 + math.sin(angle) * radius, 2)]
        layers.append(layer(f"Spark {i + 1}", [
            path([[-34, 0], [9, -5], [34, 0], [9, 5]]), fill("FFFFFF" if i % 2 else "E50914")
        ], start, 32, position=animated((start, radial(82)), (31, radial(245))),
            rotation=round(math.degrees(angle), 2), scale=zoom((start, 68), (start + 5, 118), (31, 30)),
            opacity=animated((start, 100), (22, 98), (31, 0))))

    glow = dict(ty="gf", t=2, r=1, s=fixed([0, 0]), e=fixed([160, 0]), o=fixed(100),
                g=dict(p=2, k=fixed([0, 1, .11, .24, 1, .86, .03, .12, 0, .95, .45, .6, 1, 0])))
    layers.append(layer("Core flare", [circle(320), glow], 7, 26, position=center,
                        opacity=animated((7, 0), (9, 100), (25, 0))))
    return dict(v="5.12.2", fr=60, ip=0, op=END, w=540, h=540,
                nm="Ruby impact", ddd=0, assets=[], layers=indexed(layers))


if __name__ == "__main__":
    target = Path(__file__).resolve().parents[1] / "assets" / "onyx_burst_fx.json"
    target.write_text(json.dumps(composition(), separators=(",", ":"), allow_nan=False) + "\n")
