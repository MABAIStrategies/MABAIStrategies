"""Surface detail for the cube: tileable 512 px greyscale maps, mid grey = no change.

Usage: python skins.py <cache dir> <out dir>
The maple comes from a CC0 poly haven scan; the rest is generated.
"""
import json, os, sys, urllib.request
import numpy as np
from PIL import Image

N = 512
rng = np.random.default_rng(7)
cache, out = sys.argv[1:3]
os.makedirs(out, exist_ok=True)


def noise(power, seed, stretch=(1, 1)):
    """Tileable fractal noise in -1..1."""
    r = np.random.default_rng(seed)
    f = np.fft.fft2(r.normal(size=(N, N)))
    y, x = np.meshgrid(np.fft.fftfreq(N) * N * stretch[1], np.fft.fftfreq(N) * N * stretch[0], indexing='ij')
    k = np.sqrt(x * x + y * y); k[0, 0] = 1
    a = np.real(np.fft.ifft2(f / k ** power)); a -= a.mean()
    return a / np.abs(a).max()


def save(name, a, amount):
    a = a - a.mean(); a = a / (np.abs(a).max() + 1e-9)
    Image.fromarray(np.uint8(np.clip(128 + a * 127 * amount, 0, 255))).save(f'{out}/{name}.webp', quality=82)


def maple():
    path = f'{cache}/white_maple_veneer.jpg'
    if not os.path.exists(path):
        ua = {'User-Agent': 'asset-fetch/1.0'}
        get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers=ua)).read()
        url = json.loads(get('https://api.polyhaven.com/files/white_maple_veneer'))['Diffuse']['1k']['jpg']['url']
        open(path, 'wb').write(get(url))
    a = np.asarray(Image.open(path).convert('L').resize((N, N), Image.LANCZOS), float)
    save('maple', a, .55)


def porcelain():
    speck = np.clip(noise(.3, 2) - .42, 0, 1) * 3
    save('porcelain', noise(1.8, 1) * .25 - speck, .3)


def seaglass():
    save('seaglass', noise(1.7, 3) + .35 * noise(.6, 4), .5)


def steel():
    save('steel', noise(.55, 5, (14, .6)) + .3 * noise(1.6, 6), .32)


def marble():
    w = noise(1.9, 8)
    veins = np.exp(-np.abs(noise(1.75, 9) + .12 * w) * 38) + .6 * np.exp(-np.abs(noise(1.6, 10)) * 60)
    save('marble', .5 * w - 1.6 * veins, .8)


def meteorite():
    """Widmanstatten figures: interlocking nickel-iron lamellae along a few fixed directions."""
    y, x = np.mgrid[0:N, 0:N] / N
    a, top = np.zeros((N, N)), np.full((N, N), -9.0)
    for i, (u, v) in enumerate([(9, 5), (5, -9), (11, -2), (2, 11)]):
        phase = (u * x + v * y) * 1.0 + .35 * noise(1.8, 20 + i)
        band = np.abs((phase % 1) - .5) * 2
        region = noise(1.5, 30 + i) + .25 * noise(.9, 40 + i)
        pick = region > top
        a = np.where(pick, np.where(band > .82, -.9, .25 + .5 * band + .12 * i), a); top = np.maximum(top, region)
    save('meteorite', a + .25 * noise(.8, 50), .75)


for f in (maple, porcelain, seaglass, steel, marble, meteorite): f()
