# Erzeugt App-Icons, Favicon und OG-Bild in public/. Quellen: icon-512.png von nft.quokka-hub.com, Schrift Outfit (Google Fonts).
# python3 icons.py public  (im Ordner mit icon-512.png und Outfit.ttf)
import sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter
OUT = sys.argv[1]
INK = (10, 8, 7); ORANGE = (255, 106, 0); SNOW = (243, 244, 248); FOG = (180, 188, 203)
head = Image.open('icon-512.png').convert('RGBA')
def font(size, w):
    f = ImageFont.truetype('Outfit.ttf', size); f.set_variation_by_name(w); return f
def glow(img, cx, cy, r, color, alpha):
    g = Image.new('RGBA', img.size, (0, 0, 0, 0)); d = ImageDraw.Draw(g)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=color + (alpha,))
    img.alpha_composite(g.filter(ImageFilter.GaussianBlur(r * 0.45)))

def icon(n):
    im = Image.new('RGBA', (n, n), INK + (255,))
    glow(im, n // 2, int(n * .40), int(n * .42), ORANGE, 70)
    h = head.resize((int(n * .66),) * 2, Image.LANCZOS)
    im.alpha_composite(h, ((n - h.width) // 2, int(n * .07)))
    d = ImageDraw.Draw(im); f = font(int(n * .19), 'Bold')
    d.text((n / 2, n * .86), 'Scout', font=f, fill=ORANGE, anchor='ms')
    return im.convert('RGB')

for n, name in [(512, 'icon-512.png'), (192, 'icon-192.png'), (180, 'apple-touch-icon.png')]:
    icon(n).save(f'{OUT}/{name}', optimize=True)
# Favicon: nur der Kopf, Schrift wäre bei 32 px nicht lesbar.
head.resize((64, 64), Image.LANCZOS).save(f'{OUT}/favicon.png', optimize=True)

W, H = 1200, 630
im = Image.new('RGBA', (W, H), INK + (255,))
glow(im, 300, 315, 300, ORANGE, 60)
glow(im, 1050, 80, 200, ORANGE, 25)
h = head.resize((400, 400), Image.LANCZOS)
im.alpha_composite(h, (100, 115))
d = ImageDraw.Draw(im)
d.text((560, 250), 'Quokka', font=font(96, 'ExtraBold'), fill=SNOW, anchor='ls')
d.text((560, 350), 'Scout', font=font(96, 'ExtraBold'), fill=ORANGE, anchor='ls')
d.text((562, 410), 'Every ICP NFT, wallet and transaction', font=font(32, 'Medium'), fill=FOG, anchor='ls')
d.text((562, 452), 'Live index · Push alerts on Telegram', font=font(28, 'Regular'), fill=FOG, anchor='ls')
d.rounded_rectangle([560, 500, 560 + 330, 548], radius=24, outline=ORANGE, width=2)
d.text((560 + 165, 533), 'scout.quokka-hub.com', font=font(24, 'SemiBold'), fill=ORANGE, anchor='ms')
im.convert('RGB').save(f'{OUT}/og.png', optimize=True)
