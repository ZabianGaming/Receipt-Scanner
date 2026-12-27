"""Makes the synthetic test files in this folder from the synthetic receipt images.
Needs: pip install pillow pillow-heif"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
import pillow_heif

here = Path(__file__).parent
images = here / '../../../../packages/fixtures/synthetic/images'
depot, publix, lowes = (Image.open(images / f'{n}.png').convert('RGB') for n in ('home-depot-basic', 'publix-long-grocery', 'lowes-basic'))

# Two receipts on a dark flatbed scan.
height = max(depot.height, lowes.height) + 160
scan = Image.new('RGB', (depot.width + lowes.width + 300, height), (38, 38, 42))
scan.paste(depot, (100, 80)); scan.paste(lowes, (depot.width + 200, 80))
scan.save(here / 'two-receipts.jpg', quality=88)

# One photo lying on its side.
photo = Image.new('RGB', (depot.width + 240, depot.height + 240), (52, 44, 40))
photo.paste(depot, (120, 120))
photo.rotate(90, expand=True).save(here / 'sideways.jpg', quality=88)
pillow_heif.register_heif_opener()
photo.save(here / 'photo.heic', quality=80)

# A very long receipt in one tall picture: the item lines are repeated.
w, h = publix.size
top, middle, bottom = (publix.crop((0, int(h * a), w, int(h * b))) for a, b in ((0, 0.25), (0.25, 0.7), (0.7, 1)))
long = Image.new('RGB', (w, top.height + middle.height * 3 + bottom.height))
y = 0
for part in (top, middle, middle, middle, bottom):
    long.paste(part, (0, y)); y += part.height
long.resize((long.width * 2, long.height * 2), Image.LANCZOS).convert('L').save(here / 'long.jpg', quality=55)

# A gas station receipt with a drink on it. The font is Courier New, from Windows.
rows = ['RaceWay 0947', '100 Test Rd', 'Atlanta, GA 30303', '', 'Date:        12/22/26', 'Time:        20:24:46', '', 'Pump  Gallons   Price', '8     14.459   $ 2.699',
        'Product        Amount', 'Fuel Regul    $ 39.02', 'Cola          $  2.19', '', 'TOTAL SALE    $ 41.21']
fuel = Image.new('RGB', (760, 60 + 44 * len(rows)), (250, 250, 248))
draw = ImageDraw.Draw(fuel)
for i, row in enumerate(rows):
    draw.text((40, 30 + 44 * i), row, font=ImageFont.truetype('cour.ttf', 32), fill=(20, 20, 20), stroke_width=1)
fuel.save(here / 'fuel.png')

# A scanner's PDF: two pages of pictures without text.
depot.save(here / 'scanned.pdf', save_all=True, append_images=[lowes], resolution=200)

# A shop's own PDF, with real text.
lines = ['BEST BUY', '100 MARKET ST', 'ORDER 12/20/2026 10:15 AM', 'USB CABLE 12.99', 'WALL CHARGER 25.00', 'SUBTOTAL 37.99', 'TAX 2.66', 'TOTAL $40.65']
content = 'BT /F1 14 Tf ' + ' '.join(f'1 0 0 1 60 {720 - 24 * i} Tm ({line}) Tj' for i, line in enumerate(lines)) + ' ET'
objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
           '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 780] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
           f'<< /Length {len(content)} >>\nstream\n{content}\nendstream', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
out, offsets = '%PDF-1.4\n', []
for i, body in enumerate(objects, 1):
    offsets.append(len(out)); out += f'{i} 0 obj\n{body}\nendobj\n'
start = len(out)
out += f'xref\n0 {len(objects) + 1}\n0000000000 65535 f \n' + ''.join(f'{o:010} 00000 n \n' for o in offsets)
out += f'trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n'
(here / 'digital.pdf').write_bytes(out.encode('latin-1'))
