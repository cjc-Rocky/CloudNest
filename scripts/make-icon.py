"""Generate the app icon and ICO used by the Windows build (requires Pillow)."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
import math

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "build"
OUT.mkdir(exist_ok=True)
S = 1024


def gradient(top: tuple, bottom: tuple) -> Image.Image:
    img = Image.new("RGBA", (S, S))
    pixels = img.load()
    for y in range(S):
        t = y / (S - 1)
        color = tuple(int(top[i] * (1 - t) + bottom[i] * t) for i in range(3))
        for x in range(S):
            pixels[x, y] = (*color, 255)
    return img


def rounded_mask(box, radius):
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius=radius, fill=255)
    return mask


canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))

# Background: deep green rounded tile with a soft glow in the upper-left.
bg_mask = rounded_mask((14, 14, S - 14, S - 14), 238)
bg = gradient((35, 85, 70), (12, 39, 31))
glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(glow).ellipse((-160, -220, 720, 640), fill=(116, 185, 151, 58))
glow = glow.filter(ImageFilter.GaussianBlur(110))
bg.alpha_composite(glow)
canvas.alpha_composite(Image.composite(bg, Image.new("RGBA", (S, S), (0, 0, 0, 0)), bg_mask))


def card_with_shadow(layer: Image.Image, blur=38, offset=(0, 24), opacity=82):
    alpha = layer.getchannel("A").filter(ImageFilter.GaussianBlur(blur))
    shadow = Image.new("RGBA", (S, S), (3, 24, 18, 0))
    shadow.putalpha(alpha.point(lambda value: int(value * opacity / 255)))
    canvas.alpha_composite(shadow, dest=offset)
    canvas.alpha_composite(layer)


# Back photo card, tilted left, in the product's persimmon accent.
back = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(back).rounded_rectangle((104, 194, 704, 826), radius=170, fill=(255, 145, 105, 255))
back = back.rotate(-9, resample=Image.Resampling.BICUBIC, center=(404, 510))
card_with_shadow(back)

# Front photo card: warm sky, sun, layered mountains drawn inside a rounded clip.
front_box = (322, 262, 918, 884)
front_radius = 168
front = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(front).rounded_rectangle(front_box, radius=front_radius, fill=(255, 247, 234, 255))

sky = gradient((248, 191, 131), (255, 239, 209))
sun = Image.new("RGBA", (S, S), (0, 0, 0, 0))
sd = ImageDraw.Draw(sun)
sd.ellipse((660, 368, 838, 546), fill=(255, 234, 175, 255))
sd.ellipse((681, 389, 817, 525), fill=(247, 195, 99, 255))
sky.alpha_composite(sun)
ImageDraw.Draw(sky).polygon(
    [(300, 750), (478, 555), (595, 646), (733, 510), (955, 732), (955, 900), (300, 900)],
    fill=(132, 174, 155, 255),
)
ImageDraw.Draw(sky).polygon(
    [(300, 792), (491, 668), (606, 742), (723, 633), (950, 820), (950, 910), (300, 910)],
    fill=(69, 128, 111, 255),
)
ImageDraw.Draw(sky).polygon(
    [(300, 858), (435, 751), (567, 821), (687, 737), (930, 864), (930, 930), (300, 930)],
    fill=(24, 70, 57, 255),
)

mask = rounded_mask(front_box, front_radius)
front.paste(sky, (0, 0), mask)
canvas.alpha_composite(front)

# A tiny highlight on the front card's top-left edge to make it feel like a print.
highlight = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(highlight).rounded_rectangle((338, 278, 902, 868), radius=155, outline=(255, 255, 255, 70), width=8)
canvas.alpha_composite(highlight)

canvas.save(OUT / "icon.png")
canvas.save(OUT / "icon-1024.png")
canvas.resize((512, 512), Image.Resampling.LANCZOS).save(OUT / "icon-512.png")
canvas.save(OUT / "icon.ico", format="ICO", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
print("icon written:", OUT / "icon.ico")
