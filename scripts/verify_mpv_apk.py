"""Reject a draft with missing or incorrectly aligned JNI binaries."""
import struct
import sys
import zipfile


def check_elf(data, name):
    wide = data[4] == 2
    offset = struct.unpack_from('<Q' if wide else '<I', data, 32 if wide else 28)[0]
    size, count = struct.unpack_from('<HH', data, 54 if wide else 42)
    loads = 0
    for index in range(count):
        header = offset + index * size
        if struct.unpack_from('<I', data, header)[0] == 1:
            align = struct.unpack_from('<Q' if wide else '<I', data, header + (48 if wide else 28))[0]
            if align < 16384:
                raise ValueError(f'{name} has a {align}-byte LOAD alignment')
            loads += 1
    if not loads:
        raise ValueError(f'{name} has no LOAD segments')
    print(f'{name} passed 16 KB ELF verification')


with zipfile.ZipFile(sys.argv[1]) as apk:
    for abi in ('arm64-v8a', 'armeabi-v7a'):
        for lib in ('mpv', 'onyxmpv'):
            path = f'lib/{abi}/lib{lib}.so'
            check_elf(apk.read(path), path)
