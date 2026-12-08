#!/usr/bin/env python3
"""Render the original Onyx launch cue. Uses only the Python standard library."""

import argparse
import math
import struct
import wave
from pathlib import Path

RATE = 48_000
DURATION = 2.35
FRAMES = round(RATE * DURATION)
IMPACT = 0.270
TAU = math.tau
OUTPUT = Path(__file__).resolve().parents[1] / "android/app/src/main/res/raw/onyx_intro.wav"


def glide_phase(t, start, end, duration):
    """Integral of a quadratic pitch drop which lands exactly on the final note."""
    remaining = max(0.0, 1.0 - t / duration)
    return TAU * (end * t + (start - end) * duration * (1.0 - remaining ** 3) / 3.0)


def ramp(t, duration):
    x = min(1.0, max(0.0, t / duration))
    return x * x * (3.0 - 2.0 * x)


def percussion(t):
    pickup = math.sin(glide_phase(t, 155.0, 64.0, 0.070)) * math.exp(-23.0 * t)
    glass = 0.0
    if t < 0.045:
        # Damped inharmonic modes give the strike a glass edge without broadband hiss.
        for hz, weight, decay in [(1349, .28, 79), (2437, .22, 104), (3817, .14, 131), (5101, .07, 165)]:
            glass += weight * math.sin(TAU * hz * t) * math.exp(-decay * t)
        glass *= ramp(0.045 - t, 0.008)
    hit = 0.62 * ramp(t, 0.002) * (pickup + glass)
    age = t - IMPACT
    if age >= 0:
        phase = glide_phase(age, 115.0, 36.708, 0.095)
        # Keep the fundamental centered; the octave and saturation carry it on small speakers.
        sub = math.sin(phase) + 0.24 * math.sin(2 * phase)
        hit += 0.94 * math.tanh(1.65 * sub) * ramp(age, 0.004) * math.exp(-4.8 * age)
    return hit


def strings_and_halo(side):
    notes = (73.416, 110.0, 146.832, 164.814, 174.614, 220.0)
    weights = (.24, .21, .19, .11, .16, .12)
    # Opposite detuning and staggered bow attacks separate the chord without widening the sub.
    voices = [(TAU * hz * 2 ** (side * 4 / 1200), weight, i * .006)
              for i, (hz, weight) in enumerate(zip(notes, weights))]
    dry = [0.0] * FRAMES
    low = 0.0
    for i in range(FRAMES):
        age = i / RATE - IMPACT
        if age < 0:
            continue
        chord = 0.0
        for hz, weight, delay in voices:
            bow = age - delay
            if bow <= 0:
                continue
            phase = hz * bow
            chord += weight * ramp(bow, .135) * (
                math.sin(phase) + .35 * math.sin(2 * phase) + .23 * math.sin(3 * phase)
                + .12 * math.sin(4 * phase) + .09 * math.sin(5 * phase))
        cutoff = 340 + 2030 * ramp(age, .21) * math.exp(-2.1 * age)
        low += (1 - math.exp(-TAU * cutoff / RATE)) * (chord - low)
        bloom = .60 * low * math.exp(-2.45 * age)
        glint = age - (.350 - IMPACT)
        if glint > 0:
            halo = sum(weight * math.sin(TAU * hz * glint + side * phase)
                       for hz, weight, phase in [(587.33, .55, .32), (880., .31, .55), (1318.51, .23, .72)])
            bloom += .077 * halo * ramp(glint, .16) * math.exp(-2.55 * glint)
        dry[i] = bloom
    return dry


def hall(source, delays, diffusion):
    """Parallel damped feedback combs followed by two all-pass diffusers."""
    wet = [0.0] * FRAMES
    for delay in delays:
        ring = [0.0] * delay
        low = 0.0
        feedback = 10 ** (-3 * delay / (RATE * 1.12))  # 1.12 s RT60
        for i, sample in enumerate(source):
            j = i % delay
            tap = ring[j]
            low += .44 * (tap - low)
            ring[j] = sample + feedback * low
            wet[i] += tap / len(delays)
    for delay in diffusion:
        ring = [0.0] * delay
        for i, sample in enumerate(wet):
            j = i % delay
            delayed = ring[j]
            wet[i] = delayed - .54 * sample
            ring[j] = sample + .54 * wet[i]
    return wet


def render(path):
    strike = [percussion(i / RATE) for i in range(FRAMES)]
    channels = []
    for side, delays, diffusion in [(-1, (1423, 1859, 2311, 2671), (277, 401)),
                                    (1, (1559, 1993, 2141, 2789), (313, 443))]:
        dry = [hit + bloom for hit, bloom in zip(strike, strings_and_halo(side))]
        room = hall(dry, delays, diffusion)
        channels.append([a + .24 * b for a, b in zip(dry, room)])

    window = [ramp(i / RATE, .001) * ramp((FRAMES - 1 - i) / RATE, .185) for i in range(FRAMES)]
    for channel in channels:
        dc = sum(x * w for x, w in zip(channel, window)) / sum(window)
        for i, w in enumerate(window):
            channel[i] = (channel[i] - dc) * w
    peak = max(max(abs(x) for x in ch) for ch in channels)
    gain = 32767 * 10 ** (-1 / 20) / peak
    pcm = bytearray(FRAMES * 4)
    for i, (left, right) in enumerate(zip(*channels)):
        struct.pack_into('<hh', pcm, i * 4, round(left * gain), round(right * gain))
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), 'wb') as wav:
        wav.setparams((2, 2, RATE, FRAMES, 'NONE', 'not compressed'))
        wav.writeframes(pcm)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', nargs='?', type=Path, default=OUTPUT)
    render(parser.parse_args().output)
