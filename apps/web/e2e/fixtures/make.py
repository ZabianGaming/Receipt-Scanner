"""Makes the synthetic test files in this folder from the synthetic receipt images.
Needs: pip install pillow pillow-heif"""
import random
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

# A tilted grocery receipt with a large logo, on a speckled stone counter that is as bright as the paper.
random.seed(4)
counter = Image.new('RGB', (1500, 2000), (172, 158, 130))
draw = ImageDraw.Draw(counter)
for _ in range(26000):
    x, y, r = random.randrange(1500), random.randrange(2000), random.choice((2, 3, 4, 6, 9))
    shade = random.choice((-70, -45, -20, 20, 40, 60))
    draw.ellipse((x, y, x + r * 2, y + r * random.uniform(1, 2)), fill=(172 + shade, 158 + shade, 126 + shade))
rows = ['1200 TEST PKWY SAMPLE CITY,', 'STORE #512 555-010-0100', 'CASHIER: SELF-CHECK #4', 'Grocery', '    CRACKERS            6.49 B', '    ICE CREAM           4.79 B', '    TAX                 0.34',
        '**** BALANCE           11.62', '', 'VISA CARD', 'ACCT # ************0000', 'AMT: $11.62', '', '    CHANGE              0.00', 'YEAR TO DATE SAVINGS: $98.10', 'TOTAL SAVINGS          $1.25', '12/26/26 18:05  512  4']
paper = Image.new('RGBA', (640, 1250), (188, 188, 190, 255))
draw = ImageDraw.Draw(paper)
draw.text((320, 90), 'fernwood', font=ImageFont.truetype('ariblk.ttf', 104), fill=(20, 20, 20), anchor='mm')
for i, row in enumerate(rows):
    draw.text((50, 230 + 52 * i), row, font=ImageFont.truetype('cour.ttf', 30), fill=(35, 35, 35), stroke_width=1)
paper = paper.rotate(-7, resample=Image.BICUBIC, expand=True)
counter.paste(paper, (400, 300), paper)
counter.save(here / 'counter.jpg', quality=85)

# The total and date are white on black boxes that the digits cut through.
boxed = Image.new('RGB', (640, 1000), (214, 214, 212))
draw = ImageDraw.Draw(boxed)
mono = ImageFont.truetype('courbd.ttf', 26)
draw.text((320, 90), 'FERNWOOD', font=ImageFont.truetype('ariblk.ttf', 80), fill=(20, 20, 20), anchor='mm')
for i, row in enumerate(['1200 Test Drive', 'Sample City, GA 30000', '', '718 STORAGE BOX          7.99 A', '718 STORAGE BOX          7.99 A', '', '**** TOTAL', '', 'THANK YOU']):
    draw.text((60, 200 + 60 * i), row, font=mono, fill=(35, 35, 35))
for box, text in (((380, 560, 580, 583), '15.98'), ((60, 800, 224, 823), '12/27/2026')):
    draw.rectangle(box, fill=(20, 20, 20))
    draw.text((box[2] - 4, box[3] - 1), text, font=mono, fill=(225, 225, 225), anchor='rs')
draw.text((240, 822), '15:41 187 204', font=mono, fill=(35, 35, 35), anchor='ls')
boxed.save(here / 'boxed.jpg', quality=85)

# The same receipt with a red pen line across its items, as some stores draw at the exit.
marked = boxed.copy()
draw = ImageDraw.Draw(marked)
draw.line([(290, 330), (246, 390), (238, 460), (300, 540), (330, 620)], fill=(150, 25, 35), width=6, joint='curve')
marked.save(here / 'marked.jpg', quality=85)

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
