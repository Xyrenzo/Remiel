"""Contact sheet: python sheet.py out.jpg cols img1 img2 ... (thumbnails same size)."""
import sys
from PIL import Image, ImageDraw
out, cols = sys.argv[1], int(sys.argv[2])
ims = [Image.open(p).convert('RGB') for p in sys.argv[3:]]
w, h = ims[0].size
rows = (len(ims) + cols - 1) // cols
g = Image.new('RGB', (w * cols, h * rows), (0, 0, 0))
for i, im in enumerate(ims):
    g.paste(im, ((i % cols) * w, (i // cols) * h))
    ImageDraw.Draw(g).text(((i % cols) * w + 6, (i // cols) * h + 4), sys.argv[3 + i][-8:-4], fill=(255, 80, 80))
g.save(out, quality=85)
